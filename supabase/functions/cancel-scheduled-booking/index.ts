// El pasajero cancela su propia reserva en un viaje programado — antes
// esto lo hacía el propio móvil directamente contra la tabla (un simple
// .update() bajo RLS), y el conductor no se enteraba de ningún modo: ni
// siquiera cuando la plaza ya estaba aceptada y con la fianza cobrada
// (status 'waiting_pickup'), podía quedarse esperando a alguien que ya
// había cancelado. Ahora, además de marcar la fila, avisa al conductor
// por push.
//
// La fianza ya cobrada NO se devuelve aquí (se pierde si el pasajero
// cancela, ver stripe-charge-deposit) — esto solo marca la reserva y
// avisa, nada de Stripe.
//
// Recibe: { tripPassengerId }. Devuelve: { ok: true }.

import { createClient } from "npm:@supabase/supabase-js@2";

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

  const { tripPassengerId } = (await req.json().catch(() => ({}))) as { tripPassengerId?: string };
  if (!tripPassengerId) return json({ error: "falta tripPassengerId" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const { data: row } = await admin
    .from("trip_passengers")
    .select("id, passenger_id, status, trip_id, destination_name, trips!inner(driver_id)")
    .eq("id", tripPassengerId)
    .maybeSingle();

  if (!row || row.passenger_id !== user.id) return json({ error: "no autorizado para esta reserva" }, 403);
  if (!["requested", "waiting_pickup"].includes(row.status)) {
    return json({ error: "esta reserva ya no se puede cancelar" }, 409);
  }

  const hadDeposit = row.status === "waiting_pickup";
  const driverId = (row as unknown as { trips: { driver_id: string } }).trips.driver_id;

  const { error: updateErr } = await admin
    .from("trip_passengers")
    .update({ status: "cancelled" })
    .eq("id", tripPassengerId);
  if (updateErr) return json({ error: updateErr.message || "no se pudo cancelar" }, 500);

  if (driverId) {
    fetch(`${url}/functions/v1/send-push-notification`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        apikey: Deno.env.get("SUPABASE_ANON_KEY")!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tripId: row.trip_id,
        targetUserId: driverId,
        title: "Un pasajero ha cancelado",
        body: hadDeposit
          ? `Ya tenía plaza confirmada para ${row.destination_name ?? "tu viaje"} y ha cancelado — la fianza no se devuelve.`
          : `Ha retirado su solicitud para ${row.destination_name ?? "tu viaje"}.`,
        tag: "scheduled-booking-cancelled",
      }),
    }).catch(() => {});
  }

  return json({ ok: true });
});
