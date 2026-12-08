// Crea (o reutiliza) la cuenta Express de Stripe Connect del conductor
// autenticado y devuelve un enlace de alta — sin esto, no hay ninguna cuenta
// a la que repartirle su parte de un cobro.
//
// Recibe: { returnUrl } — a dónde vuelve el conductor al terminar (o
// abandonar) el alta en Stripe. Si no se pasa, usa el origin de la petición.
// Devuelve: { url } listo para abrir/redirigir.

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

  const stripeKey = Deno.env.get("STRIPE_TEST_API_KEY");
  if (!stripeKey) return json({ error: "Stripe no configurado (falta STRIPE_TEST_API_KEY)" }, 500);
  const stripe = new Stripe(stripeKey);

  const authHeader = req.headers.get("Authorization") ?? "";
  const { returnUrl } = (await req.json().catch(() => ({}))) as { returnUrl?: string };

  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_connect_account_id")
    .eq("id", user.id)
    .maybeSingle();

  let accountId = profile?.stripe_connect_account_id ?? null;

  // Sin este try/catch, un error de Stripe aquí (p.ej. la cuenta Connect
  // mal configurada en el panel, o el país/tipo de negocio no habilitado
  // en modo prueba) tiraba la función entera sin CORS en la respuesta — el
  // cliente solo veía "Failed to send a request", sin ninguna pista de qué
  // pasó de verdad (mismo caso ya resuelto en stripe-authorize-trip).
  try {
    // Solo se crea una vez — las siguientes veces que el conductor entre a
    // "completar" o "revisar" su alta, se reutiliza la misma cuenta.
    if (!accountId) {
      const account = await stripe.accounts.create({
        type: "express",
        country: "ES",
        email: user.email ?? undefined,
        capabilities: {
          transfers: { requested: true },
        },
        business_type: "individual",
      });
      accountId = account.id;
      // upsert, no update: si el usuario todavía no tiene fila en profiles
      // (p.ej. entra a cobros antes de que la app se la cree), un update no
      // inserta nada — la cuenta de Stripe se crearía pero nunca se
      // guardaría, y cada intento posterior crearía otra cuenta nueva sin
      // fin. Con upsert siempre queda guardada, exista ya el perfil o no.
      await admin
        .from("profiles")
        .upsert({ id: user.id, stripe_connect_account_id: accountId }, { onConflict: "id" });
    }

    // Stripe exige que refresh_url/return_url sean http(s) — en la app nativa
    // (Capacitor) window.location.href es algo como "capacitor://localhost/",
    // que Stripe rechaza con "Not a valid URL". Si lo que llega no es http(s),
    // se ignora y se usa siempre un origen https real.
    const isHttpUrl = (u: string | undefined | null): u is string => !!u && /^https?:\/\//i.test(u);
    const fallbackOrigin = req.headers.get("origin") ?? "https://vimatch.app";
    const candidate = returnUrl ?? fallbackOrigin;
    const base = isHttpUrl(candidate) ? candidate : isHttpUrl(fallbackOrigin) ? fallbackOrigin : "https://vimatch.app";
    const accountLink = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: base,
      return_url: base,
      type: "account_onboarding",
    });

    return json({ url: accountLink.url });
  } catch (err) {
    const stripeErr = err as { message?: string };
    return json({ error: stripeErr.message ?? "No se pudo preparar el alta de cobros en Stripe." }, 502);
  }
});
