// Un amigo se une directamente al viaje de un conductor con su código de
// invitación — sin pasar por la búsqueda de conductor cercano. Crea la
// misma fila de siempre en trip_passengers (status='requested'), que el
// conductor recoge en tiempo real con el popup de aceptar de siempre, solo
// que esta llega marcada is_friend=true para poder ponerle un precio
// amistoso en vez del calculado.
//
// Recibe: { code, originLat, originLng, originName, destinationLat?,
// destinationLng?, destinationName? } — si no se manda destino, se usa el
// mismo destino del conductor. Devuelve: { tripPassengerId, tripId,
// driverName, destinationName }.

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
  const body = (await req.json().catch(() => ({}))) as {
    code?: string;
    originLat?: number;
    originLng?: number;
    originName?: string;
    destinationLat?: number;
    destinationLng?: number;
    destinationName?: string;
  };
  const { code, originLat, originLng, originName } = body;
  if (!code || originLat == null || originLng == null || !originName) {
    return json({ error: "faltan datos (code, originLat, originLng, originName)" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const { data: trip } = await admin
    .from("trips")
    .select("id, driver_id, status, free_seats, destination_lat, destination_lng, destination_name")
    .eq("invite_code", code.toUpperCase())
    .maybeSingle();
  if (!trip || trip.status !== "active") {
    return json({ error: "código no encontrado o el viaje ya ha terminado" }, 404);
  }
  if (trip.driver_id === user.id) {
    return json({ error: "no puedes unirte a tu propio viaje" }, 400);
  }
  if (trip.free_seats != null && trip.free_seats <= 0) {
    return json({ error: "ese coche ya no tiene plazas libres" }, 409);
  }

  // Esta inserción usa el cliente de servicio (hace falta para leer el
  // código), así que NO pasa por la política de trip_passengers que impide
  // tener dos peticiones activas a la vez — se repite esa misma
  // comprobación aquí a mano para no abrir un atajo que la búsqueda normal
  // no tiene.
  const { data: existingRequest } = await admin
    .from("trip_passengers")
    .select("id")
    .eq("passenger_id", user.id)
    .in("status", ["requested", "waiting_pickup"])
    .limit(1)
    .maybeSingle();
  if (existingRequest) {
    return json({ error: "ya tienes una petición de viaje activa" }, 409);
  }

  const [{ data: passengerProfile }, { data: driverProfile }] = await Promise.all([
    admin.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    admin.from("profiles").select("full_name").eq("id", trip.driver_id).maybeSingle(),
  ]);

  const { data: row, error } = await admin
    .from("trip_passengers")
    .insert({
      trip_id: trip.id,
      passenger_id: user.id,
      passenger_name: passengerProfile?.full_name || "Pasajero",
      origin_lat: originLat,
      origin_lng: originLng,
      origin_name: originName,
      destination_lat: body.destinationLat ?? trip.destination_lat,
      destination_lng: body.destinationLng ?? trip.destination_lng,
      destination_name: body.destinationName ?? trip.destination_name,
      status: "requested",
      is_friend: true,
    })
    .select("id")
    .single();
  if (error || !row) return json({ error: error?.message ?? "no se pudo unir al viaje" }, 500);

  return json({
    tripPassengerId: row.id,
    tripId: trip.id,
    driverName: driverProfile?.full_name || "el conductor",
    destinationName: body.destinationName ?? trip.destination_name,
  });
});
