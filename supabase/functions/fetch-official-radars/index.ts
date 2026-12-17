// Radares fijos oficiales (OpenStreetMap, `highway=speed_camera`) dentro de
// la zona visible del mapa.
//
// Antes el propio móvil llamaba directamente a Overpass — en el WebView de
// la app (Capacitor/iOS) esas llamadas fallaban (sin CORS ni red fiable
// garantizada a un servicio público de terceros), igual que ya pasaba con
// la API de precios de combustible. Esta función hace de intermediaria,
// igual que `fuel-prices-along-route`.
//
// Recibe: { south, west, north, east } — los bounds ya recortados por el
// cliente (ver MAX_QUERY_SPAN_DEG en useOfficialRadars.ts).
// Devuelve: { radars: [{ id, lat, lng, maxspeedKmh }] } o, si Overpass no
// responde, { radars: null } (distinto de una zona sin radares).

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const OVERPASS_MIRRORS = [
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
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

interface OfficialRadar {
  id: string;
  lat: number;
  lng: number;
  maxspeedKmh: number | null;
}

// Mismo bbox pedido poco después vale la copia en caché — reduce la carga
// sobre un servicio público y gratuito cuando varios usuarios miran la
// misma zona a la vez.
const CACHE_TTL_MS = 2 * 60 * 1000;
const cache = new Map<string, { at: number; radars: OfficialRadar[] }>();

async function fetchFromMirror(url: string, bbox: string): Promise<OverpassResponse> {
  const body = `data=${encodeURIComponent(`[out:json][timeout:20];node["highway"="speed_camera"](${bbox});out body;`)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Overpass ${response.status}`);
  return response.json();
}

async function fetchOfficialRadars(bbox: string): Promise<OfficialRadar[] | null> {
  const cached = cache.get(bbox);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.radars;

  for (const url of OVERPASS_MIRRORS) {
    try {
      const data = await fetchFromMirror(url, bbox);
      const elements = data?.elements ?? [];
      const radars = elements.map((el) => ({
        id: `osm-${el.id}`,
        lat: el.lat,
        lng: el.lon,
        maxspeedKmh: el.tags?.maxspeed ? Number(el.tags.maxspeed) || null : null,
      }));
      cache.set(bbox, { at: Date.now(), radars });
      return radars;
    } catch (e) {
      console.warn(`[radares] espejo ${url} falló:`, e instanceof Error ? e.message : e);
    }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { south, west, north, east } = body ?? {};

    if (
      typeof south !== "number" ||
      typeof west !== "number" ||
      typeof north !== "number" ||
      typeof east !== "number"
    ) {
      return new Response(
        JSON.stringify({ error: "south, west, north y east son obligatorios y deben ser números" }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
      );
    }

    const bbox = `${south},${west},${north},${east}`;
    const radars = await fetchOfficialRadars(bbox);

    return new Response(JSON.stringify({ radars }), {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Error desconocido" }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }
});
