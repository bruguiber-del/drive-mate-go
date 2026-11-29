// Suma TU propio viaje activo a un "viaje en grupo" ya existente, dado su
// código. A partir de ahí, los coches del grupo se ven entre sí (posición,
// próxima parada, destino) vía la política de driver_locations ampliada.
//
// Recibe: { code, tripId }. Devuelve: { groupId, members: [...] }.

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
  const { code, tripId } = (await req.json().catch(() => ({}))) as { code?: string; tripId?: string };
  if (!code || !tripId) return json({ error: "faltan datos (code, tripId)" }, 400);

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
    .select("id, driver_id, status")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip || trip.driver_id !== user.id) {
    return json({ error: "no autorizado para este viaje" }, 403);
  }
  if (trip.status !== "active") {
    return json({ error: "tu viaje tiene que estar activo para unirte a un grupo" }, 400);
  }

  const { data: group } = await admin
    .from("group_trips")
    .select("id")
    .eq("code", code.toUpperCase())
    .eq("status", "active")
    .maybeSingle();
  if (!group) return json({ error: "código no encontrado" }, 404);

  const { error: insertError } = await admin
    .from("group_trip_members")
    .insert({ group_id: group.id, trip_id: tripId, driver_id: user.id });
  if (insertError) {
    if (insertError.code === "23505") {
      return json({ error: "este coche ya está en un grupo" }, 409);
    }
    return json({ error: insertError.message }, 500);
  }

  const { data: members } = await admin
    .from("group_trip_members")
    .select("trip_id, driver_id, trips!inner(destination_lat, destination_lng, destination_name, next_stop_lat, next_stop_lng, next_stop_name, free_seats)")
    .eq("group_id", group.id);

  return json({ groupId: group.id, members: members ?? [] });
});
