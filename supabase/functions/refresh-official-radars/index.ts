// Actualiza en segundo plano la tabla public.official_radars con los
// radares fijos oficiales (OpenStreetMap, highway=speed_camera).
//
// Sustituye a la antigua fetch-official-radars: aquella se llamaba EN
// DIRECTO desde el móvil cada vez que se movía el mapa, así que un fallo
// de Overpass (frecuente: espejos públicos y gratuitos, sin garantías) se
// traducía al momento en "No se pudieron comprobar los radares de la
// zona" mientras alguien conducía. Esta función corre sola vía pg_cron
// (ver la migración que la programa) cada pocas horas — los radares fijos
// apenas cambian de un día para otro — y el móvil simplemente lee la
// tabla, que es tan fiable como el resto de la app. Si Overpass falla
// aquí, no pasa nada grave: se mantienen los radares de la última vez que
// sí respondió, en vez de dejar a alguien sin avisos en plena carretera.
//
// Por qué por trozos: pedir de una vez toda España a un espejo público
// falla casi siempre (el gateway corta la consulta a los pocos segundos,
// 504). Dividido en cuadros de 2° cada uno, la misma consulta sí responde.
// Y como algunos cuadros fallan sueltos, se piden en paralelo y se guarda
// lo que haya llegado, en vez de perder todo el trabajo por uno solo.

import { createClient } from "npm:@supabase/supabase-js@2";
import { timingSafeEqual, createHash } from "node:crypto";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";

// authenticateCronRequest (generado por Lovable) solo acepta su propio
// secreto gestionado — si algún día se deja de usar Lovable, este cron se
// queda sin nadie que lo dispare. Para no depender de un único disparador,
// también se acepta aquí la propia service role key de Supabase (la que ya
// usa el resto de crons de esta app vía pg_cron, ver la migración que
// programa esta función) como alternativa válida.
function authenticatedByServiceRole(req: Request): boolean {
  const match = /^Bearer ([^\s,]+)$/.exec(req.headers.get("authorization") ?? "");
  const token = match?.[1];
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!token || !serviceRoleKey) return false;
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(token), digest(serviceRoleKey));
}

// Reprobado el 2027-01-02: los espejos gratuitos de Overpass cambian de
// estado constantemente (son de terceros, sin garantías), así que esta
// lista se revisa de vez en cuando en vez de darla por buena para
// siempre — el pedido del 2026-12-20 ya no se sostenía del todo
// (maps.mail.ru daba 504 y overpass.openstreetmap.fr alternaba entre
// responder bien y dar 405, probablemente repartido entre varias
// máquinas detrás del mismo dominio), pero siguen siendo los únicos que
// alguna vez devuelven datos reales. overpass.osm.ch se probó y se quitó
// otra vez: contesta 200 rápido pero SIEMPRE con 0 elementos (confirmado
// con una zona real con cientos de radares) — no es que falle, es que
// nunca tiene datos, y como fetchTile solo da una zona por vacía de
// verdad cuando TODOS los espejos coinciden en que está vacía, tenerlo en
// la lista enmascaraba fallos reales de los demás espejos como si la zona
// sencillamente no tuviera radares. overpass-api.de sigue sin responder
// (antes 406, ahora rechaza la conexión) — se mantiene el último por si
// alguna vez vuelve, pero no se espera que sirva de nada.
const OVERPASS_MIRRORS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];

// Varios espejos rechazan peticiones anónimas sin cabecera de identificación.
const USER_AGENT = "ViMatch-RadarSync/1.0 (https://vimatch.lovable.app)";

// Supabase mata la función a los 150s de arrancar, así que hay que cerrar
// antes de ese límite con margen para guardar lo recogido.
//
// Subir el tiempo de espera (primero a 25s, luego 35/40s coordinado con
// el [timeout:N] de la propia consulta) no arregló el mosaico de
// Canarias, que seguía fallando cada vez — y de hecho empeoró el
// resultado global (menos mosaicos cabían en el presupuesto total). Se
// probó la MISMA consulta, para ese MISMO mosaico, directamente desde
// fuera de la función: respondió bien en 0.4s y 8.6s en los dos espejos
// reales — es decir, NO es una consulta lenta. El fallo es intermitente y
// específico de la red de salida de la función (probable: IPs
// compartidas de Supabase/Deno Deploy con mala fama en estos espejos
// gratuitos), no del tiempo que tarda en responder. Por eso: tiempos de
// espera de vuelta a algo razonable (ya sabemos que una respuesta real
// tarda segundos, no decenas de segundos) y, en su lugar, reintentar la
// ronda ENTERA de espejos una vez más si todos fallan a la primera — un
// fallo de red puntual no suele repetirse dos veces seguidas.
const OVERPASS_QUERY_TIMEOUT_S = 15;
const PER_MIRROR_TIMEOUT_MS = 15_000;
const GLOBAL_DEADLINE_MS = 110_000;
const TILE_RETRY_DELAY_MS = 1_500;
const CONCURRENCY = 5;
const TILE_DEG = 2;

// España peninsular + Baleares, y Canarias por separado (dos bboxes en
// vez de uno solo que las cubra a ambas, para no pedir de más el océano
// de en medio).
const REGIONS: { south: number; west: number; north: number; east: number }[] = [
  { south: 35.9, west: -9.6, north: 43.9, east: 4.6 },
  { south: 27.4, west: -18.5, north: 29.5, east: -13.0 },
];

interface OverpassNode {
  id: number;
  lat: number;
  lon: number;
  tags?: { maxspeed?: string };
}

interface OverpassResponse {
  elements?: OverpassNode[];
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Cuadros de TILE_DEG grados que cubren cada región. Se solapan un poco
// en los bordes para no perder un radar que caiga justo en la linde; el
// id de OpenStreetMap evita que se guarden dos veces.
function buildTiles(): string[] {
  const tiles: string[] = [];
  for (const r of REGIONS) {
    for (let south = r.south; south < r.north; south += TILE_DEG) {
      const north = Math.min(south + TILE_DEG, r.north);
      for (let west = r.west; west < r.east; west += TILE_DEG) {
        const east = Math.min(west + TILE_DEG, r.east);
        tiles.push(`${south},${west},${north},${east}`);
      }
    }
  }
  return tiles;
}

async function fetchFromMirror(url: string, bbox: string): Promise<OverpassNode[]> {
  const body = `data=${encodeURIComponent(`[out:json][timeout:${OVERPASS_QUERY_TIMEOUT_S}];node["highway"="speed_camera"](${bbox});out body;`)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body,
    signal: AbortSignal.timeout(PER_MIRROR_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Overpass ${response.status}`);
  const text = await response.text();
  const data = JSON.parse(text) as OverpassResponse;
  if (!Array.isArray(data?.elements)) throw new Error("respuesta sin 'elements' (posible error del espejo)");
  return data.elements;
}

// Una ronda: primer espejo que responda CON DATOS vale. Devuelve null si
// ninguno pudo con él esta vez.
//
// Una respuesta 200 con 0 elementos no se acepta a la primera: visto en
// producción que overpass.osm.ch puede contestar "bien" pero vacío para
// una zona con cientos de radares reales (otro espejo sí los trae) — sin
// esto, ese falso éxito corta la cadena y nunca llega a probar un espejo
// que sí tenga los datos. Solo se da una zona por vacía DE VERDAD si
// TODOS los espejos la devuelven vacía (o fallan) en la MISMA ronda.
async function attemptAllMirrors(bbox: string, deadlineAt: number): Promise<OverpassNode[] | null> {
  let sawEmptySuccess = false;
  for (const url of OVERPASS_MIRRORS) {
    if (Date.now() > deadlineAt) return sawEmptySuccess ? [] : null;
    try {
      const nodes = await fetchFromMirror(url, bbox);
      if (nodes.length > 0) return nodes;
      sawEmptySuccess = true;
    } catch (e) {
      console.warn(`[radares] ${url} ${bbox} falló:`, e instanceof Error ? e.message : e);
    }
  }
  return sawEmptySuccess ? [] : null;
}

// Un cuadro: se intenta la ronda completa de espejos hasta dos veces.
// Probada la MISMA consulta, para el MISMO mosaico que fallaba en
// producción, directamente desde fuera de la función: respondió bien y
// rápido — así que el fallo no es que la consulta sea lenta o esté
// bloqueada sin remedio, es intermitente (de red, probablemente por las
// IPs compartidas de Supabase/Deno Deploy). Un segundo intento, tras una
// pausa corta, resuelve justo ese tipo de fallo puntual sin tener que
// alargar ningún tiempo de espera.
async function fetchTile(bbox: string, deadlineAt: number): Promise<OverpassNode[] | null> {
  const first = await attemptAllMirrors(bbox, deadlineAt);
  if (first !== null) return first;
  if (Date.now() > deadlineAt) {
    console.warn("[radares] plazo global agotado, se deja de intentar");
    return null;
  }
  await new Promise((resolve) => setTimeout(resolve, TILE_RETRY_DELAY_MS));
  if (Date.now() > deadlineAt) {
    console.warn("[radares] plazo global agotado, se deja de intentar");
    return null;
  }
  return attemptAllMirrors(bbox, deadlineAt);
}

// Ejecuta las tareas con un máximo de `concurrency` en vuelo a la vez.
async function runPool<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= tasks.length) return;
      results[i] = await tasks[i]();
    }
  });
  await Promise.all(workers);
  return results;
}

Deno.serve(async (req) => {
  const authError = authenticateCronRequest(req);
  if (authError && !authenticatedByServiceRole(req)) return authError;

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceRoleKey);
  const deadlineAt = Date.now() + GLOBAL_DEADLINE_MS;

  const tiles = buildTiles();
  const results = await runPool(
    tiles.map((bbox) => () => fetchTile(bbox, deadlineAt)),
    CONCURRENCY,
  );

  // Un mismo radar puede salir en dos cuadros solapados: se queda con uno.
  const byId = new Map<string, OverpassNode>();
  let tilesFailed = 0;
  for (const nodes of results) {
    if (nodes === null) {
      tilesFailed++;
      continue;
    }
    for (const n of nodes) byId.set(`osm-${n.id}`, n);
  }

  const rows = [...byId.values()].map((n) => ({
    id: `osm-${n.id}`,
    lat: n.lat,
    lng: n.lon,
    maxspeed_kmh: n.tags?.maxspeed ? Number(n.tags.maxspeed) || null : null,
    updated_at: new Date().toISOString(),
  }));

  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const { error } = await admin.from("official_radars").upsert(chunk, { onConflict: "id" });
    if (error) console.error("[radares] error guardando lote:", error.message);
  }

  return json({
    totalFound: rows.length,
    tilesTotal: tiles.length,
    tilesFailed,
    regionsTotal: REGIONS.length,
  });
});
