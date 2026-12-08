// Viajes programados (puntuales o habituales) que coinciden con la ruta y
// hora que busca un pasajero — búsqueda explícita desde "Programar viaje"
// → Pasajero (ya no se dispara sola desde el buscador en vivo).
//
// Recibe: { originLat, originLng, destLat, destLng, desiredAt (ISO),
// toleranceMinutes, includeDetour }. Devuelve una lista de candidatos:
// { kind, id, recurringTripId, driverName, driverRating, originName,
// destinationName, departureAt, estimatedPriceCents, detourKm,
// matchedPickupName, matchedDropoffName }, ordenada por cercanía combinada
// de recogida + bajada.
//
// Búsqueda abierta a cualquier usuario autenticado (como ya se puede
// "descubrir" un viaje activo hoy, sin relación previa con el conductor) —
// nunca se enseña la posición EN VIVO del conductor aquí, solo origen,
// paradas y destino del trayecto habitual/programado.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const APP_TIMEZONE = "Europe/Madrid";
const HORIZON_MS = 72 * 60 * 60 * 1000;
const ORIGIN_RADIUS_KM = 6;
const DEST_RADIUS_KM = 4;
const DEFAULT_TOLERANCE_MINUTES = 60;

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

// Estima de precio a partir del tramo real + desvío, con el mismo criterio
// de reparto que calculatePrice (sin comisión sobre el desvío — coste real).
function estimatedPriceCents(distanceKm: number, detourKm: number): number {
  const tripShare = distanceKm * DEFAULT_COST_PER_KM;
  const detourCharge = detourKm * DEFAULT_COST_PER_KM;
  const commission = tripShare * COMMISSION * 0.5;
  const stripeShare = 0.3; // mitad de STRIPE_FEE_PER_PASSENGER, un solo pasajero
  const price = Math.max(MIN_PASSENGER_PRICE, tripShare + detourCharge + commission + stripeShare);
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

/** Ocurrencia de una plantilla habitual más cercana a `desiredAt`, dentro
 *  de ±toleranceMs Y dentro del horizonte de reserva de 72h desde ahora —
 *  o null si no hay ninguna. */
function closestOccurrence(
  trip: { days_of_week: number[]; departure_time: string },
  desiredAt: Date,
  toleranceMs: number,
  now: Date,
): Date | null {
  const [h, m] = trip.departure_time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  const horizonEnd = now.getTime() + HORIZON_MS;
  const windowStart = Math.max(desiredAt.getTime() - toleranceMs, now.getTime() - 5 * 60_000);
  const windowEnd = Math.min(desiredAt.getTime() + toleranceMs, horizonEnd);
  if (windowStart > windowEnd) return null;
  let best: Date | null = null;
  for (let dayOffset = -1; dayOffset <= 9; dayOffset++) {
    const probe = new Date(windowStart + dayOffset * 86_400_000);
    const dateKey = madridDateKey(probe);
    const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
    if (!trip.days_of_week.includes(dow)) continue;
    const occurrence = madridWallClockToUtc(dateKey, h, m);
    if (occurrence.getTime() < windowStart || occurrence.getTime() > windowEnd) continue;
    if (!best || Math.abs(occurrence.getTime() - desiredAt.getTime()) < Math.abs(best.getTime() - desiredAt.getTime())) {
      best = occurrence;
    }
  }
  return best;
}

interface RoutePoint {
  lat: number;
  lng: number;
  name: string | null;
}

/** Construye la ruta ordenada del conductor: [origen?, ...paradas, destino]
 *  — el origen se omite si es null ("recojo donde esté"). */
function buildRoutePoints(
  originLat: number | null,
  originLng: number | null,
  originName: string | null,
  stops: unknown,
  destLat: number,
  destLng: number,
  destName: string | null,
): RoutePoint[] {
  const points: RoutePoint[] = [];
  if (originLat != null && originLng != null) points.push({ lat: originLat, lng: originLng, name: originName });
  if (Array.isArray(stops)) {
    for (const s of stops) {
      const stop = s as { lat?: unknown; lng?: unknown; name?: unknown };
      if (typeof stop?.lat === "number" && typeof stop?.lng === "number") {
        points.push({ lat: stop.lat, lng: stop.lng, name: typeof stop.name === "string" ? stop.name : null });
      }
    }
  }
  points.push({ lat: destLat, lng: destLng, name: destName });
  return points;
}

interface RouteMatch {
  pickupDistKm: number;
  dropoffDistKm: number;
  routeDistanceKm: number;
  detourKm: number;
  matchedPickupName: string | null;
  matchedDropoffName: string | null;
}

/** Empareja el origen/destino que busca un pasajero contra la ruta de un
 *  conductor (origen + paradas + destino, en orden) — null si no cabe ni
 *  siquiera pagando el desvío (o si el desvío supera el tope del conductor). */
function matchRoute(
  routePoints: RoutePoint[],
  hasFixedOrigin: boolean,
  pLat: number,
  pLng: number,
  dLat: number,
  dLng: number,
  acceptsDetour: boolean,
  maxDetourKm: number,
): RouteMatch | null {
  const pickupCandidates = hasFixedOrigin ? routePoints.slice(0, -1) : [];
  let pickupIdx = -1;
  let pickupDistKm = 0;
  if (pickupCandidates.length > 0) {
    let best = Infinity;
    let bestIdx = -1;
    pickupCandidates.forEach((p, i) => {
      const d = haversineKm(pLat, pLng, p.lat, p.lng);
      if (d < best) {
        best = d;
        bestIdx = i;
      }
    });
    pickupDistKm = best;
    pickupIdx = bestIdx;
  }

  const dropoffCandidates = routePoints.slice(pickupIdx + 1);
  if (dropoffCandidates.length === 0) return null;
  let dropoffBest = Infinity;
  let dropoffRelIdx = -1;
  dropoffCandidates.forEach((p, i) => {
    const d = haversineKm(dLat, dLng, p.lat, p.lng);
    if (d < dropoffBest) {
      dropoffBest = d;
      dropoffRelIdx = i;
    }
  });
  const dropoffDistKm = dropoffBest;
  const dropoffIdx = pickupIdx + 1 + dropoffRelIdx;

  const pickupOk = pickupIdx === -1 || pickupDistKm <= ORIGIN_RADIUS_KM;
  const dropoffOk = dropoffDistKm <= DEST_RADIUS_KM;

  let routeDistanceKm: number;
  if (pickupIdx === -1) {
    routeDistanceKm = haversineKm(pLat, pLng, dLat, dLng);
  } else {
    let sum = 0;
    for (let k = pickupIdx; k < dropoffIdx; k++) {
      sum += haversineKm(routePoints[k].lat, routePoints[k].lng, routePoints[k + 1].lat, routePoints[k + 1].lng);
    }
    routeDistanceKm = sum;
  }

  const matchedPickupName = pickupIdx === -1 ? null : routePoints[pickupIdx].name;
  const matchedDropoffName = routePoints[dropoffIdx].name;

  if (pickupOk && dropoffOk) {
    return { pickupDistKm, dropoffDistKm, routeDistanceKm, detourKm: 0, matchedPickupName, matchedDropoffName };
  }

  if (!acceptsDetour) return null;
  const pickupExtraKm = !pickupOk ? pickupDistKm : 0;
  const dropoffExtraKm = !dropoffOk ? dropoffDistKm : 0;
  const detourKm = 2 * (pickupExtraKm + dropoffExtraKm);
  if (detourKm <= 0 || detourKm > maxDetourKm) return null;

  return { pickupDistKm, dropoffDistKm, routeDistanceKm, detourKm, matchedPickupName, matchedDropoffName };
}

interface Candidate {
  kind: "scheduled" | "recurring";
  id: string;
  recurringTripId: string | null;
  driverId: string;
  originLat: number | null;
  originLng: number | null;
  originName: string | null;
  destinationLat: number;
  destinationLng: number;
  destinationName: string | null;
  stops: unknown;
  departureAt: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const body = (await req.json().catch(() => ({}))) as {
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
    desiredAt?: string;
    toleranceMinutes?: number;
    includeDetour?: boolean;
  };
  const { originLat, originLng, destLat, destLng } = body;
  if ([originLat, originLng, destLat, destLng].some((v) => typeof v !== "number")) {
    return json({ error: "faltan coordenadas de origen/destino" }, 400);
  }
  const desiredAt = body.desiredAt ? new Date(body.desiredAt) : new Date();
  if (Number.isNaN(desiredAt.getTime())) return json({ error: "fecha/hora deseada inválida" }, 400);
  const toleranceMinutes = typeof body.toleranceMinutes === "number" ? Math.min(Math.max(body.toleranceMinutes, 15), 180) : DEFAULT_TOLERANCE_MINUTES;
  const toleranceMs = toleranceMinutes * 60_000;
  const includeDetour = body.includeDetour !== false;

  const authHeader = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  if (!userData?.user) return json({ error: "no autenticado" }, 401);

  const now = new Date();
  const windowStartIso = new Date(Math.max(desiredAt.getTime() - toleranceMs, now.getTime() - 5 * 60_000)).toISOString();
  const windowEndIso = new Date(Math.min(desiredAt.getTime() + toleranceMs, now.getTime() + HORIZON_MS)).toISOString();

  const [{ data: scheduledRows }, { data: recurringRows }] = await Promise.all([
    admin
      .from("trips")
      .select("id, driver_id, origin_name, origin_lat, origin_lng, destination_name, destination_lat, destination_lng, scheduled_at, stops")
      .eq("status", "scheduled")
      .eq("accepts_passengers", true)
      .is("recurring_trip_id", null)
      .not("scheduled_at", "is", null)
      .gte("scheduled_at", windowStartIso)
      .lte("scheduled_at", windowEndIso),
    admin
      .from("recurring_trips")
      .select("id, user_id, origin_name, origin_lat, origin_lng, destination_name, destination_lat, destination_lng, departure_time, days_of_week, active, stops")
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
      originLat: t.origin_lat,
      originLng: t.origin_lng,
      originName: t.origin_name,
      destinationLat: t.destination_lat,
      destinationLng: t.destination_lng,
      destinationName: t.destination_name,
      stops: t.stops,
      departureAt: t.scheduled_at as string,
    });
  }

  for (const t of recurringRows ?? []) {
    const occurrence = closestOccurrence(t, desiredAt, toleranceMs, now);
    if (!occurrence) continue;
    candidates.push({
      kind: "recurring",
      id: t.id,
      recurringTripId: t.id,
      driverId: t.user_id,
      originLat: t.origin_lat,
      originLng: t.origin_lng,
      originName: t.origin_name,
      destinationLat: t.destination_lat,
      destinationLng: t.destination_lng,
      destinationName: t.destination_name,
      stops: t.stops,
      departureAt: occurrence.toISOString(),
    });
  }

  const driverIds = [...new Set(candidates.map((c) => c.driverId))];
  const { data: profiles } = driverIds.length
    ? await admin.from("profiles").select("id, full_name, average_rating, accepts_detour_passengers, max_detour_km").in("id", driverIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  const result = candidates
    .map((c) => {
      const profile = profileById.get(c.driverId);
      const hasFixedOrigin = c.originLat != null && c.originLng != null;
      const routePoints = buildRoutePoints(c.originLat, c.originLng, c.originName, c.stops, c.destinationLat, c.destinationLng, c.destinationName);
      const match = matchRoute(
        routePoints,
        hasFixedOrigin,
        originLat!,
        originLng!,
        destLat!,
        destLng!,
        includeDetour && !!profile?.accepts_detour_passengers,
        profile?.max_detour_km ?? 0,
      );
      if (!match) return null;
      return {
        kind: c.kind,
        id: c.id,
        recurringTripId: c.recurringTripId,
        driverName: profile?.full_name ?? "Conductor",
        driverRating: profile?.average_rating ?? 5,
        originName: c.originName,
        destinationName: c.destinationName ?? "",
        originLat: c.originLat,
        originLng: c.originLng,
        destinationLat: c.destinationLat,
        destinationLng: c.destinationLng,
        departureAt: c.departureAt,
        estimatedPriceCents: estimatedPriceCents(match.routeDistanceKm, match.detourKm),
        detourKm: Math.round(match.detourKm * 10) / 10,
        matchedPickupName: match.matchedPickupName,
        matchedDropoffName: match.matchedDropoffName,
        sortDistanceKm: match.pickupDistKm + match.dropoffDistKm,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  result.sort((a, b) => a.sortDistanceKm - b.sortDistanceKm || new Date(a.departureAt).getTime() - new Date(b.departureAt).getTime());

  return json({ trips: result.map(({ sortDistanceKm, ...r }) => r) });
});
