// Pedir plaza en un viaje programado (puntual o una ocurrencia de un
// habitual) encontrado por search-scheduled-trips. La petición en
// trip_passengers normal exige trips.status='active' (candado puesto a
// propósito contra abuso), así que para un viaje 'scheduled' hace falta
// esta función con rol de servicio, que se lo salta tras comprobar que el
// candidato es de verdad válido.
//
// Recibe: { kind: 'scheduled'|'recurring', id, occurrenceAt? (solo para
// 'recurring'), passengerName, originName, originLat, originLng,
// destinationName, destinationLat, destinationLng }.
// Devuelve: { tripId, tripPassengerId }.
//
// Vuelve a calcular aquí el mismo emparejamiento de ruta que ya hizo
// search-scheduled-trips (punto de recogida/bajada más cercano, desvío si
// aplica) — nunca se fía de precios ni distancias que mande el cliente.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const APP_TIMEZONE = "Europe/Madrid";
const HORIZON_MS = 72 * 60 * 60 * 1000;
const ORIGIN_RADIUS_KM = 6;
const DEST_RADIUS_KM = 4;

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

function madridDateKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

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

/** ¿`occurrenceAt` es de verdad una hora/día válidos de esta plantilla,
 *  dentro de la ventana de reserva? Se recalcula aquí, no se confía en lo
 *  que mande el cliente sin más. */
function isValidOccurrence(
  trip: { days_of_week: number[]; departure_time: string },
  occurrenceAt: Date,
  now: Date,
): boolean {
  const [h, m] = trip.departure_time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return false;
  const dateKey = madridDateKey(occurrenceAt);
  const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  if (!trip.days_of_week.includes(dow)) return false;
  const expected = madridWallClockToUtc(dateKey, h, m);
  if (Math.abs(expected.getTime() - occurrenceAt.getTime()) > 60_000) return false;
  if (occurrenceAt.getTime() < now.getTime() - 5 * 60_000) return false;
  if (occurrenceAt.getTime() > now.getTime() + HORIZON_MS) return false;
  return true;
}

interface RoutePoint {
  lat: number;
  lng: number;
  name: string | null;
}

/** Construye la ruta ordenada del conductor: [origen?, ...paradas, destino]
 *  — el origen se omite si es null ("recojo donde esté"). Mismo criterio
 *  que search-scheduled-trips. */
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
  routeDistanceKm: number;
  detourKm: number;
  matchedPickupName: string | null;
  matchedDropoffName: string | null;
}

/** Mismo emparejamiento que search-scheduled-trips: punto de recogida y
 *  bajada más cercanos a lo largo de la ruta del conductor, con desvío
 *  pagado si el conductor lo acepta y entra en su tope. Null si ni con
 *  desvío cabe. */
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
    return { routeDistanceKm, detourKm: 0, matchedPickupName, matchedDropoffName };
  }

  if (!acceptsDetour) return null;
  const pickupExtraKm = !pickupOk ? pickupDistKm : 0;
  const dropoffExtraKm = !dropoffOk ? dropoffDistKm : 0;
  const detourKm = 2 * (pickupExtraKm + dropoffExtraKm);
  if (detourKm <= 0 || detourKm > maxDetourKm) return null;

  return { routeDistanceKm, detourKm, matchedPickupName, matchedDropoffName };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const body = (await req.json().catch(() => ({}))) as {
    kind?: "scheduled" | "recurring";
    id?: string;
    occurrenceAt?: string;
    passengerName?: string;
    originName?: string;
    originLat?: number;
    originLng?: number;
    destinationName?: string;
    destinationLat?: number;
    destinationLng?: number;
  };
  const { kind, id, occurrenceAt, passengerName, originName, originLat, originLng, destinationName, destinationLat, destinationLng } = body;
  if (!kind || !id || originLat == null || originLng == null || destinationLat == null || destinationLng == null) {
    return json({ error: "faltan datos de la petición" }, 400);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: userData } = await userClient.auth.getUser();
  const user = userData?.user;
  if (!user) return json({ error: "no autenticado" }, 401);

  const now = new Date();
  let tripId: string;
  let driverId: string;
  let routeOriginLat: number | null;
  let routeOriginLng: number | null;
  let routeOriginName: string | null;
  let routeDestLat: number;
  let routeDestLng: number;
  let routeDestName: string | null;
  let routeStops: unknown;

  if (kind === "scheduled") {
    const { data: trip } = await admin
      .from("trips")
      .select("id, driver_id, status, scheduled_at, accepts_passengers, origin_lat, origin_lng, origin_name, destination_lat, destination_lng, destination_name, stops")
      .eq("id", id)
      .maybeSingle();
    if (!trip || trip.status !== "scheduled" || !trip.scheduled_at || !trip.accepts_passengers || trip.destination_lat == null || trip.destination_lng == null) {
      return json({ error: "este viaje ya no está disponible" }, 404);
    }
    if (new Date(trip.scheduled_at).getTime() < now.getTime() - 5 * 60_000) {
      return json({ error: "este viaje ya ha pasado" }, 409);
    }
    tripId = trip.id;
    driverId = trip.driver_id;
    routeOriginLat = trip.origin_lat;
    routeOriginLng = trip.origin_lng;
    routeOriginName = trip.origin_name;
    routeDestLat = trip.destination_lat;
    routeDestLng = trip.destination_lng;
    routeDestName = trip.destination_name;
    routeStops = trip.stops;
  } else if (kind === "recurring") {
    if (!occurrenceAt) return json({ error: "falta occurrenceAt" }, 400);
    const { data: template } = await admin
      .from("recurring_trips")
      .select("id, user_id, active, accepts_passengers, departure_time, days_of_week, origin_name, origin_lat, origin_lng, destination_name, destination_lat, destination_lng, stops")
      .eq("id", id)
      .maybeSingle();
    if (!template || !template.active || !template.accepts_passengers) {
      return json({ error: "este viaje habitual ya no está disponible" }, 404);
    }
    const occurrence = new Date(occurrenceAt);
    if (Number.isNaN(occurrence.getTime()) || !isValidOccurrence(template, occurrence, now)) {
      return json({ error: "esa fecha/hora ya no es válida para este viaje" }, 409);
    }

    routeOriginLat = template.origin_lat;
    routeOriginLng = template.origin_lng;
    routeOriginName = template.origin_name;
    routeDestLat = template.destination_lat;
    routeDestLng = template.destination_lng;
    routeDestName = template.destination_name;
    routeStops = template.stops;

    const { data: inserted, error: insertErr } = await admin
      .from("trips")
      .insert({
        driver_id: template.user_id,
        status: "scheduled",
        recurring_trip_id: template.id,
        scheduled_at: occurrence.toISOString(),
        origin_name: template.origin_name,
        origin_lat: template.origin_lat,
        origin_lng: template.origin_lng,
        destination_name: template.destination_name,
        destination_lat: template.destination_lat,
        destination_lng: template.destination_lng,
        stops: template.stops,
        accepts_passengers: template.accepts_passengers,
      })
      .select("id")
      .single();

    if (insertErr) {
      // 23505: ya existe una fila para esta misma plantilla+ocurrencia
      // (otro pasajero la pidió un segundo antes) — se reutiliza esa en
      // vez de fallar.
      if (insertErr.code !== "23505") {
        return json({ error: "no se pudo preparar ese viaje" }, 500);
      }
      const { data: existing } = await admin
        .from("trips")
        .select("id")
        .eq("recurring_trip_id", template.id)
        .eq("scheduled_at", occurrence.toISOString())
        .maybeSingle();
      if (!existing) return json({ error: "no se pudo preparar ese viaje" }, 500);
      tripId = existing.id;
    } else {
      tripId = inserted.id;
    }
    driverId = template.user_id;
  } else {
    return json({ error: "kind inválido" }, 400);
  }

  const { data: driverProfile } = await admin
    .from("profiles")
    .select("accepts_detour_passengers, max_detour_km")
    .eq("id", driverId)
    .maybeSingle();

  const routePoints = buildRoutePoints(routeOriginLat, routeOriginLng, routeOriginName, routeStops, routeDestLat, routeDestLng, routeDestName);
  const match = matchRoute(
    routePoints,
    routeOriginLat != null && routeOriginLng != null,
    originLat,
    originLng,
    destinationLat,
    destinationLng,
    !!driverProfile?.accepts_detour_passengers,
    driverProfile?.max_detour_km ?? 0,
  );
  if (!match) return json({ error: "tu origen/destino ya no coincide con la ruta de este viaje" }, 409);

  // Evita una doble petición por un doble toque — no es la misma
  // comprobación de "una petición activa en toda la app" que usa el
  // emparejamiento en tiempo real (esa es más estricta de lo que hace
  // falta aquí: nada impide pedir varios viajes programados distintos a
  // la vez mientras decides).
  const { data: already } = await admin
    .from("trip_passengers")
    .select("id")
    .eq("trip_id", tripId)
    .eq("passenger_id", user.id)
    .in("status", ["requested", "waiting_pickup"])
    .maybeSingle();
  if (already) return json({ error: "ya habías pedido una plaza en este viaje" }, 409);

  const { data: row, error: rowErr } = await admin
    .from("trip_passengers")
    .insert({
      trip_id: tripId,
      passenger_id: user.id,
      passenger_name: passengerName || "Pasajero",
      origin_name: originName ?? null,
      origin_lat: originLat,
      origin_lng: originLng,
      destination_name: destinationName ?? null,
      destination_lat: destinationLat,
      destination_lng: destinationLng,
      status: "requested",
      detour_km: match.detourKm,
      route_distance_km: match.routeDistanceKm,
      matched_pickup_name: match.matchedPickupName,
      matched_dropoff_name: match.matchedDropoffName,
    })
    .select("id")
    .single();
  if (rowErr || !row) return json({ error: "no se pudo pedir la plaza" }, 500);

  // Reenvía el Authorization del propio pasajero (no el rol de servicio):
  // send-push-notification exige que quien llama y el destinatario sean
  // los dos participantes del MISMO viaje. Se llama por fetch directo (no
  // supabase-js) para controlar exactamente qué cabecera de autorización
  // lleva, en vez de confiar en el reenvío implícito del cliente.
  fetch(`${url}/functions/v1/send-push-notification`, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      apikey: Deno.env.get("SUPABASE_ANON_KEY")!,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tripId,
      targetUserId: driverId,
      title: "Nueva reserva de un viaje programado",
      body: `${passengerName || "Un pasajero"} quiere una plaza en tu viaje`,
      tag: "scheduled-seat-request",
    }),
  }).catch(() => {});

  return json({ tripId, tripPassengerId: row.id });
});
