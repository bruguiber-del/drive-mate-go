// Viajes programados (puntuales o habituales) que coinciden con el
// trayecto que busca un pasajero — la parte "estilo BlaBlaCar": antes de
// esto, un viaje programado era 100% privado del conductor, invisible para
// cualquier pasajero.
//
// Recibe: { originLat, originLng, destLat, destLng }. Devuelve una lista
// de candidatos: { kind: 'scheduled'|'recurring', id, driverName,
// driverRating, originName, destinationName, departureAt, estimatedPriceCents }.
//
// Búsqueda abierta a cualquier usuario autenticado (como ya se puede
// "descubrir" un viaje activo hoy, sin relación previa con el conductor) —
// nunca se enseña la posición EN VIVO del conductor aquí, solo origen y
// destino del trayecto habitual/programado, que es justo lo que se compara.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const APP_TIMEZONE = "Europe/Madrid";
const HORIZON_MS = 72 * 60 * 60 * 1000;
const ORIGIN_RADIUS_KM = 6;
const DEST_RADIUS_KM = 4;

// Mismos valores que src/lib/priceCalculator.ts (duplicados aquí a
// propósito, como ya hace cada función de este proyecto con sus propios
// ayudantes — un Edge Function no puede importar código del bundle web).
// Esto es solo una ESTIMA para enseñar un precio orientativo antes de
// pedir plaza; el precio real de verdad lo sigue calculando el flujo ya
// existente al aceptar/bajarse.
const DEFAULT_COST_PER_KM = 0.226;
const COMMISSION = 0.12;
const MIN_PASSENGER_PRICE = 0.6;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

function estimatedPriceCents(distanceKm: number): number {
  const tripShare = distanceKm * DEFAULT_COST_PER_KM;
  const commission = tripShare * COMMISSION * 0.5;
  const stripeShare = 0.3; // mitad de STRIPE_FEE_PER_PASSENGER, un solo pasajero
  const price = Math.max(MIN_PASSENGER_PRICE, tripShare + commission + stripeShare);
  return Math.round(price * 100);
}

/** Día de la semana (0=domingo) y minutos desde medianoche, en hora local
 *  de Madrid — mismo criterio que send-scheduled-trip-reminders. */
function madridDateKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Convierte una fecha+hora en hora local de Madrid al instante UTC real
 *  que representa (resuelve el cambio de horario de verano solo). */
function madridWallClockToUtc(dateKey: string, hh: number, mm: number): Date {
  const guess = new Date(`${dateKey}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00.000Z`);
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(dtf.formatToParts(guess).map((p) => [p.type, p.value]));
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  const asIfUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
  return new Date(guess.getTime() + (guess.getTime() - asIfUtc));
}

/** Próxima ocurrencia (si hay alguna) de una plantilla habitual dentro de
 *  la ventana de búsqueda, o null si no le toca a ninguna de sus horas en
 *  los próximos 3 días. */
function nextOccurrence(
  trip: { days_of_week: number[]; departure_time: string },
  now: Date,
): Date | null {
  const [h, m] = trip.departure_time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  for (let dayOffset = 0; dayOffset <= 3; dayOffset++) {
    const candidate = new Date(now.getTime() + dayOffset * 86_400_000);
    const dateKey = madridDateKey(candidate);
    const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
    if (!trip.days_of_week.includes(dow)) continue;
    const occurrence = madridWallClockToUtc(dateKey, h, m);
    if (occurrence.getTime() >= now.getTime() && occurrence.getTime() <= now.getTime() + HORIZON_MS) {
      return occurrence;
    }
  }
  return null;
}

interface Candidate {
  kind: "scheduled" | "recurring";
  id: string;
  recurringTripId: string | null;
  driverId: string;
  driverName: string;
  driverRating: number;
  originName: string | null;
  destinationName: string;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number;
  destinationLng: number;
  departureAt: string;
  estimatedPriceCents: number;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const { originLat, originLng, destLat, destLng } = (await req.json().catch(() => ({}))) as {
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
  };
  if ([originLat, originLng, destLat, destLng].some((v) => typeof v !== "number")) {
    return json({ error: "faltan coordenadas de origen/destino" }, 400);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  if (!userData?.user) return json({ error: "no autenticado" }, 401);

  const now = new Date();
  const horizonIso = new Date(now.getTime() + HORIZON_MS).toISOString();

  const [{ data: scheduledRows }, { data: recurringRows }] = await Promise.all([
    admin
      .from("trips")
      .select("id, driver_id, origin_name, origin_lat, origin_lng, destination_name, destination_lat, destination_lng, scheduled_at")
      .eq("status", "scheduled")
      .eq("accepts_passengers", true)
      .is("recurring_trip_id", null)
      .not("scheduled_at", "is", null)
      .gte("scheduled_at", now.toISOString())
      .lte("scheduled_at", horizonIso),
    admin
      .from("recurring_trips")
      .select("id, user_id, origin_name, origin_lat, origin_lng, destination_name, destination_lat, destination_lng, departure_time, days_of_week, active")
      .eq("active", true)
      .eq("accepts_passengers", true),
  ]);

  const candidates: Candidate[] = [];

  for (const t of scheduledRows ?? []) {
    if (t.destination_lat == null || t.destination_lng == null) continue;
    candidates.push({
      kind: "scheduled",
      id: t.id,
      recurringTripId: null,
      driverId: t.driver_id,
      driverName: "",
      driverRating: 5,
      originName: t.origin_name,
      destinationName: t.destination_name ?? "",
      originLat: t.origin_lat,
      originLng: t.origin_lng,
      destinationLat: t.destination_lat,
      destinationLng: t.destination_lng,
      departureAt: t.scheduled_at as string,
      estimatedPriceCents: 0,
    });
  }

  for (const t of recurringRows ?? []) {
    const occurrence = nextOccurrence(t, now);
    if (!occurrence) continue;
    candidates.push({
      kind: "recurring",
      id: t.id,
      recurringTripId: t.id,
      driverId: t.user_id,
      driverName: "",
      driverRating: 5,
      originName: t.origin_name,
      destinationName: t.destination_name,
      originLat: t.origin_lat,
      originLng: t.origin_lng,
      destinationLat: t.destination_lat,
      destinationLng: t.destination_lng,
      departureAt: occurrence.toISOString(),
      estimatedPriceCents: 0,
    });
  }

  const matched = candidates.filter((c) => {
    const destKm = haversineKm(destLat!, destLng!, c.destinationLat, c.destinationLng);
    if (destKm > DEST_RADIUS_KM) return false;
    // Origen null = "recojo donde esté" — no hay punto fijo que comparar,
    // se empareja solo por destino.
    if (c.originLat != null && c.originLng != null) {
      const originKm = haversineKm(originLat!, originLng!, c.originLat, c.originLng);
      if (originKm > ORIGIN_RADIUS_KM) return false;
    }
    return true;
  });

  const driverIds = [...new Set(matched.map((c) => c.driverId))];
  const { data: profiles } = driverIds.length
    ? await admin.from("profiles").select("id, full_name, average_rating").in("id", driverIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  const result = matched.map((c) => {
    const profile = profileById.get(c.driverId);
    const distanceKm = haversineKm(
      c.originLat ?? destLat!,
      c.originLng ?? destLng!,
      c.destinationLat,
      c.destinationLng,
    );
    return {
      kind: c.kind,
      id: c.id,
      recurringTripId: c.recurringTripId,
      driverName: profile?.full_name ?? "Conductor",
      driverRating: profile?.average_rating ?? 5,
      originName: c.originName,
      destinationName: c.destinationName,
      originLat: c.originLat,
      originLng: c.originLng,
      destinationLat: c.destinationLat,
      destinationLng: c.destinationLng,
      departureAt: c.departureAt,
      estimatedPriceCents: estimatedPriceCents(distanceKm),
    };
  });

  result.sort((a, b) => new Date(a.departureAt).getTime() - new Date(b.departureAt).getTime());

  return json({ trips: result });
});
