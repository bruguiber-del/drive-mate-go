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

import { createClient } from "npm:@supabase/supabase-js@2";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.ru/api/interpreter",
];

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

// Supabase mata la función a los 150s de arrancar — con eso hay que
// contar siempre, sobre todo ahora mismo que varios espejos públicos
// están caídos y "fallan" solo después de agotar su propio timeout. Un
// timeout largo (60s) multiplicado por reintentos y varios espejos podía
// superar de sobra ese límite y la función moría sin llegar a guardar
// nada (ni siquiera la primera región). Por eso aquí: timeout corto por
// intento, sin reintentos del mismo espejo, y un plazo global que corta
// en seco en cuanto se acerca al límite real de la plataforma.
const PER_MIRROR_TIMEOUT_MS = 10_000;
const GLOBAL_DEADLINE_MS = 120_000;

async function fetchFromMirror(url: string, bbox: string): Promise<OverpassResponse> {
  const body = `data=${encodeURIComponent(`[out:json][timeout:25];node["highway"="speed_camera"](${bbox});out body;`)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(PER_MIRROR_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Overpass ${response.status}`);
  const text = await response.text();
  const data = JSON.parse(text) as OverpassResponse;
  if (!Array.isArray(data?.elements)) throw new Error("respuesta sin 'elements' (posible error del espejo)");
  return data;
}

async function fetchRegion(bbox: string, deadlineAt: number): Promise<OverpassNode[] | null> {
  for (const url of OVERPASS_MIRRORS) {
    if (Date.now() > deadlineAt) {
      console.warn("[radares] plazo global agotado, se deja de intentar");
      return null;
    }
    try {
      const data = await fetchFromMirror(url, bbox);
      return data.elements ?? [];
    } catch (e) {
      console.warn(`[radares] ${url} falló:`, e instanceof Error ? e.message : e);
    }
  }
  return null;
}

Deno.serve(async (req) => {
  const authError = authenticateCronRequest(req);
  if (authError) return authError;

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceRoleKey);
  const deadlineAt = Date.now() + GLOBAL_DEADLINE_MS;

  let totalFound = 0;
  let regionsFailed = 0;

  for (const r of REGIONS) {
    const bbox = `${r.south},${r.west},${r.north},${r.east}`;
    const nodes = await fetchRegion(bbox, deadlineAt);
    if (nodes === null) {
      regionsFailed++;
      continue;
    }
    const rows = nodes.map((n) => ({
      id: `osm-${n.id}`,
      lat: n.lat,
      lng: n.lon,
      maxspeed_kmh: n.tags?.maxspeed ? Number(n.tags.maxspeed) || null : null,
      updated_at: new Date().toISOString(),
    }));
    totalFound += rows.length;
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const { error } = await admin.from("official_radars").upsert(chunk, { onConflict: "id" });
      if (error) console.error("[radares] error guardando lote:", error.message);
    }
  }

  return json({ totalFound, regionsFailed, regionsTotal: REGIONS.length });
});
