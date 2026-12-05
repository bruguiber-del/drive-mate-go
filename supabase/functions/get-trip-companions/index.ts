// Con quién compartiste un viaje PASADO, para poder denunciar a alguien
// desde el historial — profiles/trip_passengers ya no se pueden leer en
// directo desde el cliente para otra persona que no seas tú (mismo candado
// de seguridad que get-driver-profile), así que esto hace la misma
// comprobación de autorización y devuelve solo los nombres, nada más.
//
// Recibe: { tripId }. Devuelve: { driver?: {id, name}, passengers: {id, name}[] }.
// Si quien pregunta es el conductor, "driver" no viene (eres tú mismo) y
// "passengers" son los suyos; si es un pasajero, "driver" es quien le
// recogió y "passengers" son los demás pasajeros reales de ese viaje
// (price > 0), sin contarse a sí mismo.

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

  const authHeader = req.headers.get("Authorization") ?? "";
  const { tripId } = (await req.json().catch(() => ({}))) as { tripId?: string };
  if (!tripId) return json({ error: "falta tripId" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const { data: trip } = await admin.from("trips").select("driver_id").eq("id", tripId).maybeSingle();
  if (!trip) return json({ error: "viaje no encontrado" }, 404);

  const isDriver = trip.driver_id === user.id;
  if (!isDriver) {
    const { data: ownRow } = await admin
      .from("trip_passengers")
      .select("id")
      .eq("trip_id", tripId)
      .eq("passenger_id", user.id)
      .maybeSingle();
    if (!ownRow) return json({ error: "no autorizado para este viaje" }, 403);
  }

  const { data: passengerRows } = await admin
    .from("trip_passengers")
    .select("passenger_id, passenger_name")
    .eq("trip_id", tripId)
    .gt("price", 0);

  const passengers = (passengerRows ?? [])
    .filter((p) => p.passenger_id && p.passenger_id !== user.id)
    .map((p) => ({ id: p.passenger_id as string, name: p.passenger_name ?? "Pasajero" }));

  if (isDriver) {
    return json({ passengers });
  }

  const { data: driverProfile } = await admin.from("profiles").select("full_name").eq("id", trip.driver_id).maybeSingle();
  return json({
    driver: { id: trip.driver_id, name: driverProfile?.full_name || "Conductor" },
    passengers,
  });
});
