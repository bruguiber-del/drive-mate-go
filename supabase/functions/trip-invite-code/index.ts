// Da el código para invitar a un amigo a TU viaje — si tu viaje ya tenía
// uno, devuelve el mismo (para que un enlace ya compartido no deje de
// funcionar); si no, genera uno nuevo.
//
// Recibe: { tripId }. Devuelve: { code }.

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

// Sin 0/O/1/I/L para que no haya confusión al leerlo o escribirlo a mano.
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
    .select("id, driver_id, invite_code")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip || trip.driver_id !== user.id) {
    return json({ error: "no autorizado para este viaje" }, 403);
  }
  if (trip.invite_code) {
    return json({ code: trip.invite_code });
  }

  // Reintenta si el código generado ya existiera (colisión improbable, pero
  // la columna es UNIQUE y hay que contar con que falle alguna vez).
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const { error } = await admin.from("trips").update({ invite_code: code }).eq("id", tripId);
    if (!error) return json({ code });
    if (error.code !== "23505") return json({ error: error.message }, 500);
  }
  return json({ error: "no se pudo generar un código, inténtalo de nuevo" }, 500);
});
