// El conductor cancela un viaje programado (puntual o una ocurrencia ya
// materializada de un habitual) que ya tiene alguna plaza pedida/aceptada.
// No existía ninguna forma de hacer esto antes — solo se podía activar o
// borrar la PLANTILLA semanal entera, nunca cancelar una fecha concreta ya
// con pasajeros.
//
// A cada pasajero afectado se le devuelve la fianza ENTERA (incluida la
// parte que ya se había quedado VIMATCH) — es el conductor quien cancela,
// no una penalización suya.
//
// Recibe: { tripId }. Devuelve: { cancelledPassengers, refunded }.

import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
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
  for (const p of passengerRows ?? []) {
    if (p.deposit_payment_intent_id && stripe) {
      try {
        await stripe.refunds.create({
          payment_intent: p.deposit_payment_intent_id,
          refund_application_fee: true,
          reverse_transfer: true,
        });
        refunded++;
      } catch {
        // Si Stripe falla devolviendo una fianza concreta, se sigue con
        // las demás en vez de dejar el viaje a medio cancelar — el
        // reembolso se puede reintentar luego a mano si hace falta.
      }
    }
  }

  await admin
    .from("trip_passengers")
    .update({ status: "cancelled" })
    .eq("trip_id", tripId)
    .in("status", ["requested", "waiting_pickup"]);

  await admin.from("trips").update({ status: "cancelled" }).eq("id", tripId);

  for (const p of passengerRows ?? []) {
    if (!p.passenger_id) continue;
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
        body: "El conductor ha cancelado este viaje. Se te ha devuelto la fianza.",
        tag: "scheduled-trip-cancelled",
      }),
    }).catch(() => {});
  }

  return json({ cancelledPassengers: (passengerRows ?? []).length, refunded });
});
