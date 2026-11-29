// Crea un "viaje en grupo" a partir de TU propio viaje activo y te mete
// como su primer miembro. Otros conductores se suman después con
// group-trip-join usando el código que esto devuelve.
//
// Recibe: { tripId }. Devuelve: { groupId, code }.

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

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function randomCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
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

  const { data: trip } = await admin
    .from("trips")
    .select("id, driver_id, status")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip || trip.driver_id !== user.id) {
    return json({ error: "no autorizado para este viaje" }, 403);
  }
  if (trip.status !== "active") {
    return json({ error: "el viaje tiene que estar activo para crear un grupo" }, 400);
  }

  const { data: existingMembership } = await admin
    .from("group_trip_members")
    .select("group_id, group_trips!inner(code, status)")
    .eq("trip_id", tripId)
    .maybeSingle();
  const existingGroup = existingMembership as unknown as
    | { group_id: string; group_trips: { code: string; status: string } }
    | null;
  if (existingGroup && existingGroup.group_trips.status === "active") {
    return json({ groupId: existingGroup.group_id, code: existingGroup.group_trips.code });
  }
  // trip_id es UNIQUE en group_trip_members: si quedó una fila de un grupo
  // ya cerrado, hay que quitarla antes de poder crear uno nuevo para el
  // mismo viaje.
  if (existingGroup) {
    await admin.from("group_trip_members").delete().eq("trip_id", tripId);
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const { data: group, error } = await admin
      .from("group_trips")
      .insert({ code, creator_driver_id: user.id })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505") continue;
      return json({ error: error.message }, 500);
    }
    const { error: memberError } = await admin
      .from("group_trip_members")
      .insert({ group_id: group.id, trip_id: tripId, driver_id: user.id });
    if (memberError) {
      // Deja el grupo huérfano a propósito en vez de intentar deshacerlo:
      // sin miembros no es visible para nadie (la política de SELECT exige
      // ser miembro) y no hace ningún daño.
      return json({ error: memberError.message }, 500);
    }
    return json({ groupId: group.id, code });
  }
  return json({ error: "no se pudo generar un código, inténtalo de nuevo" }, 500);
});
