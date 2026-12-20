// El conductor cancela un viaje programado (puntual o una ocurrencia ya
// materializada de un habitual) que ya tiene alguna plaza pedida/aceptada.
// No existía ninguna forma de hacer esto antes — solo se podía activar o
// borrar la PLANTILLA semanal entera, nunca cancelar una fecha concreta ya
// con pasajeros.
//
// A cada pasajero afectado se le devuelve la fianza ENTERA (incluida la
// parte que ya se había quedado VIMATCH) — es el conductor quien cancela,
// no una penalización suya. Se reintenta unas pocas veces por si Stripe
// falla puntualmente; si aun así no se consigue devolver alguna, antes se
// perdía sin dejar rastro (solo un comentario en el código, "se puede
// reintentar luego a mano") — ahora queda registrada como mensaje de
// soporte y se avisa a los administradores, igual que un fallo real
// reportado desde la propia app.
//
// Recibe: { tripId }. Devuelve: { cancelledPassengers, refunded, failedRefunds }.

import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17";
import webpush from "npm:web-push@3";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const REFUND_ATTEMPTS = 3;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function base64Url(value: string | undefined) {
  if (!value) return undefined;
  const clean = value.replace(/\s+/g, "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return clean || undefined;
}

async function refundWithRetries(stripe: Stripe, paymentIntentId: string): Promise<boolean> {
  for (let attempt = 0; attempt < REFUND_ATTEMPTS; attempt++) {
    try {
      await stripe.refunds.create({
        payment_intent: paymentIntentId,
        refund_application_fee: true,
        reverse_transfer: true,
      });
      return true;
    } catch (e) {
      console.warn(`[reembolso] intento ${attempt + 1} de ${paymentIntentId} falló:`, e instanceof Error ? e.message : e);
      if (attempt < REFUND_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  return false;
}

// Mismo mecanismo que contact-support: un mensaje guardado + aviso a los
// administradores por push y email, para que un fallo de dinero real no
// dependa de que alguien lo note por su cuenta.
async function alertAdmins(admin: ReturnType<typeof createClient>, message: string) {
  await admin.from("support_messages").insert({ user_id: null, message, context: "cancel-scheduled-trip" });

  const { data: admins } = await admin.from("profiles").select("id").eq("is_admin", true);
  if (!admins?.length) return;

  const title = "⚠️ Fianza sin devolver (VIMATCH)";
  const vapidPublicKey = base64Url(Deno.env.get("VAPID_PUBLIC_KEY"));
  const vapidPrivateKey = base64Url(Deno.env.get("VAPID_PRIVATE_KEY"));
  if (vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails("mailto:soporte@vimatch.app", vapidPublicKey, vapidPrivateKey);
    for (const a of admins) {
      const { data: subs } = await admin.from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", a.id);
      for (const sub of subs ?? []) {
        await webpush
          .sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify({ title, body: message, tag: "refund-failed" }))
          .catch(() => {});
      }
    }
  }

  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  if (resendApiKey) {
    for (const a of admins) {
      const { data: authUser } = await admin.auth.admin.getUserById(a.id);
      const email = authUser?.user?.email;
      if (!email) continue;
      await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: "VIMATCH <onboarding@resend.dev>", to: [email], subject: title, text: message }),
      }).catch(() => {});
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const { tripId } = (await req.json().catch(() => ({}))) as { tripId?: string };
  if (!tripId) return json({ error: "falta tripId" }, 400);

  const authHeader = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const { data: trip } = await admin.from("trips").select("id, driver_id, status").eq("id", tripId).maybeSingle();
  if (!trip || trip.driver_id !== user.id) return json({ error: "no autorizado para este viaje" }, 403);
  if (trip.status !== "scheduled") return json({ error: "este viaje ya no está programado" }, 409);

  const { data: passengerRows } = await admin
    .from("trip_passengers")
    .select("id, passenger_id, deposit_payment_intent_id")
    .eq("trip_id", tripId)
    .in("status", ["requested", "waiting_pickup"]);

  const stripeKey = Deno.env.get("STRIPE_TEST_API_KEY");
  const stripe = stripeKey ? new Stripe(stripeKey) : null;

  let refunded = 0;
  const failedRefunds: { tripPassengerId: string; paymentIntentId: string }[] = [];
  for (const p of passengerRows ?? []) {
    if (p.deposit_payment_intent_id && stripe) {
      const ok = await refundWithRetries(stripe, p.deposit_payment_intent_id);
      if (ok) {
        refunded++;
      } else {
        // Se sigue con las demás fianzas en vez de dejar el viaje a medio
        // cancelar — esta se deja registrada para que soporte la revise.
        failedRefunds.push({ tripPassengerId: p.id, paymentIntentId: p.deposit_payment_intent_id });
      }
    }
  }

  if (failedRefunds.length > 0) {
    await alertAdmins(
      admin,
      `No se pudo devolver la fianza de ${failedRefunds.length} pasajero(s) al cancelar el viaje ${tripId}: ` +
        failedRefunds.map((f) => `${f.tripPassengerId} (${f.paymentIntentId})`).join(", "),
    );
  }
  const failedIds = new Set(failedRefunds.map((f) => f.tripPassengerId));

  await admin
    .from("trip_passengers")
    .update({ status: "cancelled" })
    .eq("trip_id", tripId)
    .in("status", ["requested", "waiting_pickup"]);

  await admin.from("trips").update({ status: "cancelled" }).eq("id", tripId);

  for (const p of passengerRows ?? []) {
    if (!p.passenger_id) continue;
    const refundFailed = failedIds.has(p.id);
    fetch(`${url}/functions/v1/send-push-notification`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        apikey: Deno.env.get("SUPABASE_ANON_KEY")!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tripId,
        targetUserId: p.passenger_id,
        title: "Viaje cancelado",
        body: refundFailed
          ? "El conductor ha cancelado este viaje. Ha habido un problema devolviendo tu fianza — soporte ya lo está revisando."
          : "El conductor ha cancelado este viaje. Se te ha devuelto la fianza.",
        tag: "scheduled-trip-cancelled",
      }),
    }).catch(() => {});
  }

  return json({ cancelledPassengers: (passengerRows ?? []).length, refunded, failedRefunds: failedRefunds.length });
});
