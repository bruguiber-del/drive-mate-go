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

async function fetchFromMirror(url: string, bbox: string, timeoutMs: number): Promise<OverpassResponse> {
  const body = `data=${encodeURIComponent(`[out:json][timeout:55];node["highway"="speed_camera"](${bbox});out body;`)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Overpass ${response.status}`);
  const text = await response.text();
  const data = JSON.parse(text) as OverpassResponse;
  if (!Array.isArray(data?.elements)) throw new Error("respuesta sin 'elements' (posible error del espejo)");
  return data;
}

// No hay nadie esperando en el momento (corre en segundo plano), así que
// aquí sí merece la pena reintentar cada espejo un par de veces antes de
// pasar al siguiente, en vez de descartarlo a la primera.
async function fetchRegion(bbox: string): Promise<OverpassNode[] | null> {
  for (const url of OVERPASS_MIRRORS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const data = await fetchFromMirror(url, bbox, 60_000);
        return data.elements ?? [];
      } catch (e) {
        console.warn(`[radares] ${url} intento ${attempt} falló:`, e instanceof Error ? e.message : e);
      }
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

  let totalFound = 0;
  let regionsFailed = 0;

  for (const r of REGIONS) {
    const bbox = `${r.south},${r.west},${r.north},${r.east}`;
    const nodes = await fetchRegion(bbox);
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
