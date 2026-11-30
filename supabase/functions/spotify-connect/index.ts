// Canjea el "code" del login de Spotify (Authorization Code + PKCE) por un
// token de acceso, saca el nombre y la foto del perfil de Spotify con ese
// token, y los guarda — el token en sí se descarta nada más usarlo, esta
// función nunca vuelve a llamar a la API de Spotify después (no hace falta:
// VIMATCH no reproduce música ni crea Jams por su cuenta, solo confirma que
// la cuenta existe).
//
// Recibe: { code, codeVerifier, redirectUri }. Devuelve: { displayName, avatarUrl }.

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
  const { code, codeVerifier, redirectUri } = (await req.json().catch(() => ({}))) as {
    code?: string;
    codeVerifier?: string;
    redirectUri?: string;
  };
  if (!code || !codeVerifier || !redirectUri) return json({ error: "faltan datos del canje" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const clientId = Deno.env.get("SPOTIFY_CLIENT_ID");
  if (!clientId) return json({ error: "Spotify no está configurado en el servidor" }, 500);

  const tokenRes = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    }),
  });
  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    return json({ error: tokenData.error_description ?? "Spotify rechazó el código de inicio de sesión" }, 400);
  }

  const profileRes = await fetch("https://api.spotify.com/v1/me", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const profile = await profileRes.json().catch(() => ({}));
  if (!profileRes.ok) {
    return json({ error: "No se pudo leer tu perfil de Spotify" }, 400);
  }

  const displayName: string = typeof profile.display_name === "string" && profile.display_name
    ? profile.display_name
    : "tu cuenta de Spotify";
  const avatarUrl: string | null = Array.isArray(profile.images) && profile.images[0]?.url
    ? profile.images[0].url
    : null;

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error: upsertError } = await admin.from("spotify_connections").upsert({
    user_id: user.id,
    display_name: displayName,
    avatar_url: avatarUrl,
    connected_at: new Date().toISOString(),
  });
  if (upsertError) return json({ error: upsertError.message }, 500);

  return json({ displayName, avatarUrl });
});
