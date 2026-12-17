// Borra la cuenta del usuario que llama y todos sus datos personales —
// RGPD exige poder ejercer el derecho al olvido desde la propia app, no
// solo pidiéndolo por correo.
//
// Recibe: nada (usa el token de quien llama). Devuelve: { ok: true }.
//
// Sin claves foráneas reales hacia auth.users (la plataforma no las
// permite), borrar la cuenta de auth no arrastra nada solo — hay que
// borrar cada tabla a mano antes de borrar la cuenta en sí.
//
// Si tenías alguna reserva programada con la fianza ya cobrada (de
// cualquiera de los dos lados: tuya como pasajero, o de otros en un viaje
// tuyo como conductor), antes de borrar nada se devuelve esa fianza y se
// avisa a la otra parte — si no, borrarte la cuenta hacía desaparecer el
// viaje sin más, dejando a alguien sin su dinero y sin saber qué ha pasado.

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

  const authHeader = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);
  const userId = user.id;

  const stripeKey = Deno.env.get("STRIPE_TEST_API_KEY");
  const stripe = stripeKey ? new Stripe(stripeKey) : null;

  async function refundDeposit(paymentIntentId: string) {
    if (!stripe) return false;
    try {
      await stripe.refunds.create({ payment_intent: paymentIntentId, refund_application_fee: true, reverse_transfer: true });
      return true;
    } catch (e) {
      console.warn(`[borrar-cuenta] no se pudo devolver la fianza de ${paymentIntentId}:`, e instanceof Error ? e.message : e);
      return false;
    }
  }

  function notify(targetUserId: string, tripId: string, title: string, body: string) {
    fetch(`${url}/functions/v1/send-push-notification`, {
      method: "POST",
      headers: { Authorization: authHeader, apikey: Deno.env.get("SUPABASE_ANON_KEY")!, "Content-Type": "application/json" },
      body: JSON.stringify({ tripId, targetUserId, title, body, tag: "account-deleted" }),
    }).catch(() => {});
  }

  // 1. Tus propias reservas como pasajero en viajes de OTROS conductores,
  // con fianza ya cobrada: se devuelve y se avisa al conductor.
  const { data: ownBookings } = await admin
    .from("trip_passengers")
    .select("id, trip_id, destination_name, deposit_payment_intent_id, trips!inner(driver_id)")
    .eq("passenger_id", userId)
    .in("status", ["requested", "waiting_pickup"])
    .not("deposit_payment_intent_id", "is", null);
  for (const b of ownBookings ?? []) {
    const driverId = (b as unknown as { trips: { driver_id: string } }).trips.driver_id;
    const refunded = await refundDeposit(b.deposit_payment_intent_id as string);
    if (driverId) {
      notify(
        driverId,
        b.trip_id,
        "Un pasajero ha borrado su cuenta",
        refunded
          ? `Tenía plaza para ${b.destination_name ?? "tu viaje"} — se le ha devuelto la fianza y ya no va.`
          : `Tenía plaza para ${b.destination_name ?? "tu viaje"} y ya no va — hubo un problema devolviéndole la fianza, soporte lo revisará.`,
      );
    }
  }

  // 2. Reservas de OTROS en TUS PROPIOS viajes como conductor, con fianza
  // ya cobrada: se devuelve y se avisa a cada pasajero afectado.
  const { data: ownTrips } = await admin.from("trips").select("id, destination_name").eq("driver_id", userId);
  const ownTripIds = (ownTrips ?? []).map((t) => t.id);
  if (ownTripIds.length > 0) {
    const { data: incomingBookings } = await admin
      .from("trip_passengers")
      .select("id, trip_id, passenger_id, deposit_payment_intent_id")
      .in("trip_id", ownTripIds)
      .in("status", ["requested", "waiting_pickup"])
      .not("deposit_payment_intent_id", "is", null);
    const tripById = new Map((ownTrips ?? []).map((t) => [t.id, t]));
    for (const b of incomingBookings ?? []) {
      const refunded = await refundDeposit(b.deposit_payment_intent_id as string);
      if (b.passenger_id) {
        notify(
          b.passenger_id,
          b.trip_id,
          "Viaje cancelado",
          refunded
            ? `El conductor ha borrado su cuenta y el viaje a ${tripById.get(b.trip_id)?.destination_name ?? "tu destino"} ya no existe. Se te ha devuelto la fianza.`
            : `El conductor ha borrado su cuenta y el viaje a ${tripById.get(b.trip_id)?.destination_name ?? "tu destino"} ya no existe. Hubo un problema devolviéndote la fianza, soporte lo revisará.`,
        );
      }
    }
  }

  // Fotos de carnet/matrícula subidas para verificación — datos sensibles,
  // se borran antes que la fila que las referencia.
  const { data: files } = await admin.storage.from("verification-docs").list(userId);
  if (files && files.length > 0) {
    await admin.storage.from("verification-docs").remove(files.map((f) => `${userId}/${f.name}`));
  }

  // Lo que es solo tuyo: se borra sin más.
  await Promise.all([
    admin.from("vehicles").delete().eq("user_id", userId),
    admin.from("driver_locations").delete().eq("driver_id", userId),
    admin.from("push_subscriptions").delete().eq("user_id", userId),
    admin.from("verification_requests").delete().eq("user_id", userId),
    admin.from("recurring_trips").delete().eq("user_id", userId),
    admin.from("saved_places").delete().eq("user_id", userId),
    admin.from("app_ratings").delete().eq("user_id", userId),
  ]);

  // Valoraciones donde apareces, como quien valora o como valorado.
  await admin.from("ratings").delete().or(`rater_id.eq.${userId},rated_user_id.eq.${userId}`);

  // Tus peticiones como pasajero en viajes de otros conductores.
  await admin.from("trip_passengers").delete().eq("passenger_id", userId);

  // Tus propios viajes como conductor — arrastra en cascada sus filas de
  // trip_passengers (pasajeros que iban contigo), así que sus peticiones
  // en ESE viaje concreto desaparecen con él.
  await admin.from("trips").delete().eq("driver_id", userId);

  await admin.from("profiles").delete().eq("id", userId);

  const { error: authError } = await admin.auth.admin.deleteUser(userId);
  if (authError) return json({ error: authError.message }, 500);

  return json({ ok: true });
});
