import { haversineKm } from '@/lib/geo';
import { fetchRealRoute } from '@/lib/mapboxDirections';
import { useState, useEffect, useCallback, useRef } from 'react';
import { calculatePrice } from '@/lib/priceCalculator';
import { clusterPlannedStops, findOptimalStopOrder } from '@/lib/multiStopPlanning';

/** Desglose de precio de ESTE pasajero, tal y como quedó la última vez que
 *  se recalculó (al aceptarlo, o al bajarse si cambió la ocupación después)
 *  — para poder enseñar un ticket real al terminar el viaje, con el "por
 *  qué" de cada cifra, no solo el total. */
export interface PassengerReceipt {
  /** Lo que pagó en total — tripShare + detourCharge + extrasSurcharge + commissionAmount. */
  passengerPrice: number;
  /** Coste real de ESTE tramo (recogida → bajada de este pasajero), antes de
   *  repartir entre ocupantes — tripShare es ese coste dividido entre
   *  `occupants`. */
  totalCost: number;
  /** Entre cuántos se dividió el tramo: tú + los pasajeros que iban en el
   *  coche EN ESE MOMENTO (no el total del viaje completo) — un pasajero que
   *  va solo contigo se divide entre 2, otro que coincide con alguien más se
   *  divide entre 3, aunque sea el mismo viaje. */
  occupants: number;
  /** Su parte del tramo compartido con el conductor (totalCost / occupants). */
  tripShare: number;
  /** Lo que le costó su propio desvío (recogida/bajada fuera de ruta). */
  detourCharge: number;
  /** Aportación fija por mascota/silla infantil, si pidió alguna. */
  extrasSurcharge: number;
  /** Su propia parte de la comisión de VIMATCH (12%). */
  commissionAmount: number;
  /** La parte de ESA comisión que puso el conductor por este mismo tramo
   *  (no la paga el pasajero, pero hace falta para el total de VIMATCH). */
  driverCommissionShare: number;
  /** Su parte, a partes iguales con el resto de ocupantes (conductor
   *  incluido), del coste real de Stripe — aparte de la comisión. */
  stripeFeeShare: number;
  /** La parte de ESE reparto igual de Stripe que puso el conductor por este
   *  mismo pasajero (ya dividida entre los pasajeros actuales). */
  driverStripeFeeShare: number;
}

export interface SimulatedPassenger {
  id: string;
  name: string;
  gender: 'women' | 'men';
  rating: number;
  origin: { lat: number; lng: number; name: string };
  destination: { lat: number; lng: number; name: string };
  detourMinutes: number;
  pickupDistance: string;
  compensation: number;
  /** Km del trayecto en sí (recogida → destino), sin contar el desvío. */
  tripDistanceKm: number;
  /** Km de desvío real fuera de la ruta del conductor (ida y vuelta). */
  detourKm: number;
  /** Duración (s) de la ruta real con este pasajero incluido, medida al
   *  verificarlo — para comprobar después si la ruta de navegación coincide. */
  routeTotalDurationS: number;
  acceptsPets: boolean;
  hasChildSeat: boolean;
  doorToDoor: boolean;
  /** Coste/km usado para calcular `compensation` — guardado aquí para poder
   *  recalcular el precio más tarde (si sube o baja gente del coche) con el
   *  mismo coste real, sin depender de que el vehículo activo siga siendo
   *  el mismo en ese momento. */
  costPerKm: number;
  /** Desglose completo del precio, para el ticket de fin de viaje. */
  receipt: PassengerReceipt;
  /** Si viene de una petición real (no simulada): el id de la fila
   *  trip_passengers que YA existe (la creó el propio pasajero al pedirlo)
   *  y el id de usuario real de quien pide. Si están presentes, aceptar
   *  actualiza esa fila en vez de insertar una nueva. */
  realRequestId?: string;
  realPassengerId?: string;
  /** Pasajero marcado como amigo (llegó por enlace de invitación, o el
   *  conductor lo marcó a mano dentro de un viaje en grupo): su precio no
   *  lo calcula la fórmula normal, lo decide el conductor, y VIMATCH no se
   *  queda comisión de esa parte. Ver recomputeCompensation en
   *  useMultiPassengerTrip.ts. */
  isFriend?: boolean;
}

/** Pasajero ya aceptado/a bordo — la forma mínima que hace falta para medir
 *  el desvío real combinado con un candidato nuevo. */
export interface ActiveTrackedPassenger {
  id: string;
  name: string;
  origin: { lat: number; lng: number };
  destination: { lat: number; lng: number };
  status: 'waiting_pickup' | 'in_car';
}

const PASSENGER_NAMES_WOMEN = ['María G.', 'Ana P.', 'Laura M.', 'Lucía T.', 'Marta V.'];
const PASSENGER_NAMES_MEN = ['Pablo R.', 'Carlos S.', 'Jorge F.', 'Iván S.', 'Andrés M.'];

/** Preferencias reales del conductor — antes se guardaban en el ajuste pero
 *  nunca llegaban a filtrar nada del emparejamiento. */
export interface DriverMatchPreferences {
  acceptsPets: boolean;
  hasChildSeat: boolean;
  doorToDoor: boolean;
  genderPreference: 'none' | 'women' | 'men';
}

const FALLBACK_LAT = 42.1401;
const FALLBACK_LNG = -0.4087;

function randomInRange(min: number, max: number) {
  return Math.random() * (max - min) + min;
}

/**
 * Pick a point that lies near the driver's route (between 20%-80% along it),
 * with a small offset so it's not exactly on the road.
 * routeCoords are [lat, lng] tuples (same convention as RouteData).
 */
function findPointNearRoute(
  routeCoords: [number, number][],
): { lat: number; lng: number; baseLat: number; baseLng: number } | null {
  if (!routeCoords || routeCoords.length < 2) return null;
  const startIdx = Math.floor(routeCoords.length * 0.2);
  const endIdx = Math.max(startIdx + 1, Math.floor(routeCoords.length * 0.8));
  const randomIdx = startIdx + Math.floor(Math.random() * (endIdx - startIdx));
  const [lat, lng] = routeCoords[randomIdx];
  return { lat, lng, baseLat: lat, baseLng: lng };
}

/**
 * Checks that the pickup point lies AHEAD of the driver along their route
 * (higher index in the route coordinate array).
 */
function isPickupAheadOnRoute(
  driverLat: number, driverLng: number,
  pickupLat: number, pickupLng: number,
  routeCoords: [number, number][],
): boolean {
  if (routeCoords.length < 2) return true;

  let driverRouteIdx = 0;
  let minDistDriver = Infinity;
  for (let i = 0; i < routeCoords.length; i++) {
    const d = Math.sqrt(
      Math.pow(routeCoords[i][0] - driverLat, 2) +
      Math.pow(routeCoords[i][1] - driverLng, 2)
    );
    if (d < minDistDriver) { minDistDriver = d; driverRouteIdx = i; }
  }

  let pickupRouteIdx = 0;
  let minDistPickup = Infinity;
  for (let i = 0; i < routeCoords.length; i++) {
    const d = Math.sqrt(
      Math.pow(routeCoords[i][0] - pickupLat, 2) +
      Math.pow(routeCoords[i][1] - pickupLng, 2)
    );
    if (d < minDistPickup) { minDistPickup = d; pickupRouteIdx = i; }
  }

  return pickupRouteIdx > driverRouteIdx;
}

export interface CandidateDraft {
  pickupLat: number;
  pickupLng: number;
  destLat: number;
  destLng: number;
  name: string;
  gender: 'women' | 'men';
  rating: number;
  pickupDistanceLabel: string;
  tripDistanceKm: number;
  acceptsPets: boolean;
  hasChildSeat: boolean;
  doorToDoor: boolean;
}

/** Fase 1 — geometría y elegibilidad básicas, todo síncrono: dónde iría
 *  recogida/bajada, si está dentro del radio razonable, nombre sin
 *  repetir... Nada de desvío todavía: eso se mide de verdad en la fase 2
 *  con una llamada real a Mapbox, no se estima aquí. */
function buildCandidateDraft(
  userLat: number,
  userLng: number,
  driverRoute: [number, number][],
  driverPrefs?: DriverMatchPreferences,
  excludeNames?: Set<string>,
): CandidateDraft | null {
  let driverIdx = 0;
  let minD = Infinity;
  for (let i = 0; i < driverRoute.length; i++) {
    const d = haversineKm(userLat, userLng, driverRoute[i][0], driverRoute[i][1]);
    if (d < minD) { minD = d; driverIdx = i; }
  }
  if (driverIdx >= driverRoute.length - 2) return null;
  // Elegir entre puntos realmente cercanos y adelantados, no entre la mitad
  // de los vértices: en rutas largas eso generaba recogidas a más de 8 km.
  const pickupIndices: number[] = [];
  for (let i = driverIdx + 1; i < driverRoute.length - 2; i++) {
    const distance = haversineKm(userLat, userLng, driverRoute[i][0], driverRoute[i][1]);
    if (distance >= 0.1 && distance <= 8) pickupIndices.push(i);
  }
  if (pickupIndices.length === 0) return null;
  const pickupIdx = pickupIndices[Math.floor(Math.random() * pickupIndices.length)];
  const basePickup = driverRoute[Math.min(pickupIdx, driverRoute.length - 2)];
  const pickupLat = basePickup[0];
  const pickupLng = basePickup[1];

  if (!isPickupAheadOnRoute(userLat, userLng, pickupLat, pickupLng, driverRoute)) {
    return null;
  }

  // Solo para descartar candidatos absurdamente lejos y el texto "a X m/km"
  // — NO es el desvío real: esa distancia la conduce el conductor de todas
  // formas, vaya o no a por el pasajero.
  const distanceToDriverKm = haversineKm(userLat, userLng, pickupLat, pickupLng);
  const maxPickupDistanceKm = 8;
  if (distanceToDriverKm > maxPickupDistanceKm) return null;

  const destSlice = driverRoute.slice(Math.min(pickupIdx + 1, driverRoute.length - 1));
  const destPoint = findPointNearRoute(destSlice);
  if (!destPoint) return null;

  const gender: 'women' | 'men' =
    driverPrefs?.genderPreference === 'women' ? 'women'
    : driverPrefs?.genderPreference === 'men' ? 'men'
    : Math.random() > 0.5 ? 'women' : 'men';
  const namesPool = gender === 'women' ? PASSENGER_NAMES_WOMEN : PASSENGER_NAMES_MEN;
  const availableNames = excludeNames ? namesPool.filter((n) => !excludeNames.has(n)) : namesPool;
  const names = availableNames.length > 0 ? availableNames : namesPool;
  const name = names[Math.floor(Math.random() * names.length)];

  const distM = distanceToDriverKm * 1000;
  const tripDistanceKm = haversineKm(pickupLat, pickupLng, destPoint.lat, destPoint.lng);
  if (tripDistanceKm < 0.1) return null;

  const acceptsPets = driverPrefs?.acceptsPets ? Math.random() > 0.6 : false;
  const hasChildSeat = driverPrefs?.hasChildSeat ? Math.random() > 0.8 : false;
  const doorToDoor = driverPrefs?.doorToDoor ? Math.random() > 0.5 : false;

  return {
    pickupLat,
    pickupLng,
    destLat: destPoint.lat,
    destLng: destPoint.lng,
    name,
    gender,
    rating: parseFloat(randomInRange(4.2, 5.0).toFixed(1)),
    pickupDistanceLabel: distM < 1000 ? `${Math.round(distM)}m` : `${(distM / 1000).toFixed(1)}km`,
    tripDistanceKm,
    acceptsPets,
    hasChildSeat,
    doorToDoor,
  };
}

export type VerifyResult =
  | { kind: 'ok'; detourMinutes: number; detourKm: number; routeTotalDurationS: number }
  | { kind: 'rejected' }
  | { kind: 'network' };

/** Fase 2 — desvío real del pasajero, medido en el mismo momento y desde la
 *  misma posición: dos rutas reales de Mapbox, la del conductor con sus
 *  paradas actuales y la misma más esta candidata. Lo que se resta es lo que
 *  añade SOLO esta candidata. Así el número no depende de una ruta calculada
 *  antes, de otra posición ni de paradas ya movidas. Si Mapbox no responde,
 *  no se ofrece el candidato. */
// Si el pasajero está literalmente donde ya está el conductor, no hace
// falta ninguna parada real para recogerlo — insertar ahí un waypoint de
// Mapbox (aunque coincida con el origen) puede producir una maniobra
// artificial (p. ej. en una rotonda, "llegar" y "salir" del mismo punto
// desde ángulos distintos) que infla el desvío medido sin que exista un
// desvío real. Por debajo de este radio se omite la parada de recogida —
// el desvío de ese pasajero sale solo de insertar su bajada.
const PICKUP_AT_DRIVER_LOCATION_THRESHOLD_KM = 0.03; // 30 m

export async function verifyRealDetour(
  driverLat: number,
  driverLng: number,
  draft: CandidateDraft,
  candidateId: string,
  existingPassengers: ActiveTrackedPassenger[],
  finalDestination: { lat: number; lng: number } | null,
  maxDetourMinutes?: number,
): Promise<VerifyResult> {
  const origin = { lat: driverLat, lng: driverLng };
  const alreadyPickedUp = new Set(existingPassengers.filter((p) => p.status === 'in_car').map((p) => p.id));

  const existingStops: Array<{ kind: 'pickup' | 'dropoff'; lat: number; lng: number; passengerId: string; passengerName: string }> = [];
  for (const p of existingPassengers) {
    if (p.status === 'waiting_pickup') {
      existingStops.push({ kind: 'pickup', lat: p.origin.lat, lng: p.origin.lng, passengerId: p.id, passengerName: p.name });
    }
    existingStops.push({ kind: 'dropoff', lat: p.destination.lat, lng: p.destination.lng, passengerId: p.id, passengerName: p.name });
  }
  const pickupAtDriverLocation =
    haversineKm(driverLat, driverLng, draft.pickupLat, draft.pickupLng) < PICKUP_AT_DRIVER_LOCATION_THRESHOLD_KM;
  const candidateStops = [
    ...(pickupAtDriverLocation
      ? []
      : [{ kind: 'pickup' as const, lat: draft.pickupLat, lng: draft.pickupLng, passengerId: candidateId, passengerName: draft.name }]),
    { kind: 'dropoff' as const, lat: draft.destLat, lng: draft.destLng, passengerId: candidateId, passengerName: draft.name },
  ];

  // Puerta a puerta: su recogida y su bajada no se agrupan con otras paradas
  // cercanas, se visitan exactamente en su puerta.
  const clusterThresholdM = draft.doorToDoor ? 0 : undefined;
  const pointsFor = (stops: typeof existingStops) => {
    const ordered = findOptimalStopOrder(origin, clusterPlannedStops(stops, clusterThresholdM), alreadyPickedUp);
    const points = [origin, ...ordered.map((st) => ({ lat: st.lat, lng: st.lng }))];
    if (finalDestination) points.push(finalDestination);
    return points;
  };

  const [base, withCandidate] = await Promise.all([
    fetchRealRoute(pointsFor(existingStops)),
    fetchRealRoute(pointsFor([...existingStops, ...candidateStops])),
  ]);
  if (!base || !withCandidate) return { kind: 'network' };

  const detourMinutes = Math.max(0, Math.round((withCandidate.durationS - base.durationS) / 60));
  const detourKm = Math.max(0, (withCandidate.distanceM - base.distanceM) / 1000);

  if (maxDetourMinutes != null && detourMinutes > maxDetourMinutes) return { kind: 'rejected' };

  return { kind: 'ok', detourMinutes, detourKm, routeTotalDurationS: withCandidate.durationS };
}

interface UsePassengerSimulationOptions {
  enabled: boolean;
  userLocation: [number, number] | null;
  intervalMs?: number;
  driverRoute?: [number, number][] | null;
  driverDestination?: { lat: number; lng: number; name: string } | null;
  /** Cost per km of the driver's active vehicle */
  costPerKm?: number;
  /** Desvío máximo (min) fijado en los ajustes del conductor — tope POR
   *  PASAJERO: lo que aporta cada candidato individualmente, no la suma de
   *  todos los que ya llevas. 0 = solo se ofrecen candidatos que caben
   *  prácticamente en tu ruta tal cual, sin desviarte nada. */
  maxDetourMinutes?: number;
  /** Mascotas / silla infantil / puerta a puerta / preferencia de género que
   *  el conductor marcó en sus ajustes — filtran de verdad las solicitudes. */
  driverPreferences?: DriverMatchPreferences;
  /** Nombres de pasajeros que el conductor ya lleva a bordo o tiene
   *  pendientes de recoger — para no proponer una solicitud nueva con el
   *  mismo nombre y que parezca la misma persona duplicada. */
  activePassengerNames?: Set<string>;
  /** Pasajeros ya aceptados/a bordo — hace falta su posición real para
   *  construir la ruta combinada que se manda a Mapbox. */
  activeTrackedPassengers?: ActiveTrackedPassenger[];
  /** Plazas del coche — el precio reparte el coste entre ellas, igual que
   *  el cálculo de los ajustes. */
  seats?: number;
  /** Se llama cuando Mapbox no responde (no cuando una solicitud simplemente
   *  no cabe), para que la app pueda avisar al conductor. */
  onRoutingError?: () => void;
}

export function usePassengerSimulation({
  enabled,
  userLocation,
  intervalMs = 5000,
  driverRoute,
  driverDestination,
  costPerKm,
  maxDetourMinutes,
  driverPreferences,
  activePassengerNames,
  activeTrackedPassengers,
  seats = 1,
  onRoutingError,
}: UsePassengerSimulationOptions) {
  const [currentPassenger, setCurrentPassenger] = useState<SimulatedPassenger | null>(null);
  const [pendingPassengers, setPendingPassengers] = useState<SimulatedPassenger[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Evita solapar dos verificaciones a la vez si una tarda más que el
  // intervalo entre intentos (la llamada a Mapbox es async).
  const isGeneratingRef = useRef(false);
  const locationRef = useRef(userLocation);
  useEffect(() => { locationRef.current = userLocation; }, [userLocation]);

  // Keep latest route/destination available to the interval callback without
  // resetting the timer every time the route updates slightly.
  const routeRef = useRef<[number, number][] | null>(driverRoute ?? null);
  const destRef = useRef<typeof driverDestination>(driverDestination ?? null);
  const costRef = useRef<number | undefined>(costPerKm);
  const maxDetourRef = useRef<number | undefined>(maxDetourMinutes);
  const prefsRef = useRef<DriverMatchPreferences | undefined>(driverPreferences);
  const activeNamesRef = useRef<Set<string> | undefined>(activePassengerNames);
  const trackedRef = useRef<ActiveTrackedPassenger[]>(activeTrackedPassengers ?? []);
  const seatsRef = useRef<number>(seats);
  const currentRef = useRef<SimulatedPassenger | null>(null);
  const onRoutingErrorRef = useRef<(() => void) | undefined>(onRoutingError);
  useEffect(() => { onRoutingErrorRef.current = onRoutingError; }, [onRoutingError]);
  useEffect(() => { routeRef.current = driverRoute ?? null; }, [driverRoute]);
  useEffect(() => { destRef.current = driverDestination ?? null; }, [driverDestination]);
  useEffect(() => { costRef.current = costPerKm; }, [costPerKm]);
  useEffect(() => { maxDetourRef.current = maxDetourMinutes; }, [maxDetourMinutes]);
  useEffect(() => { prefsRef.current = driverPreferences; }, [driverPreferences]);
  useEffect(() => { activeNamesRef.current = activePassengerNames; }, [activePassengerNames]);
  useEffect(() => { trackedRef.current = activeTrackedPassengers ?? []; }, [activeTrackedPassengers]);
  useEffect(() => { seatsRef.current = seats; }, [seats]);
  useEffect(() => { currentRef.current = currentPassenger; }, [currentPassenger]);

  const generateNew = useCallback(async () => {
    if (isGeneratingRef.current) return;
    // Sin gastar llamadas a Mapbox si ya hay una solicitud abierta o no cabe
    // nadie más en el coche.
    if (currentRef.current) return;
    if (trackedRef.current.length >= seatsRef.current) return;
    const location = locationRef.current;
    if (!location) return;
    const [lat, lng] = location;
    if (
      Math.abs(lat - FALLBACK_LAT) < 1e-4 &&
      Math.abs(lng - FALLBACK_LNG) < 1e-4
    ) {
      return;
    }
    const route = routeRef.current;
    if (!route || route.length < 2) return;

    // Reintentar la geometría local sin esperar otro ciclo ni gastar red.
    let draft: CandidateDraft | null = null;
    for (let i = 0; i < 8 && !draft; i++) {
      draft = buildCandidateDraft(lat, lng, route, prefsRef.current, activeNamesRef.current);
    }
    if (!draft) return;

    isGeneratingRef.current = true;
    try {
    const candidateId = crypto.randomUUID();
    const [verified, tripReal] = await Promise.all([verifyRealDetour(
      lat, lng, draft, candidateId,
      trackedRef.current,
      destRef.current ?? null,
      maxDetourRef.current,
    ), fetchRealRoute([
      { lat: draft.pickupLat, lng: draft.pickupLng },
      { lat: draft.destLat, lng: draft.destLng },
    ])]);
    if (verified.kind === 'network') {
      onRoutingErrorRef.current?.();
      return;
    }
    if (verified.kind !== 'ok') return;

    // Distancia real del trayecto del pasajero (recogida → bajada), no la
    // línea recta: el precio tiene que salir de los mismos km que se cobran.
    if (!tripReal) {
      onRoutingErrorRef.current?.();
      return;
    }
    const tripDistanceKm = tripReal.distanceM / 1000;

    // Cuántos van REALMENTE en el coche si este candidato también sube — no
    // las plazas totales del coche. Antes se usaba la capacidad del coche
    // entera (p. ej. 4 plazas) aunque solo fuera a subir 1 pasajero, así que
    // el reparto del coste se calculaba como si ya fuera lleno.
    const liveOccupancy = Math.min(seatsRef.current, trackedRef.current.length + 1);
    const passengerCount = Math.min(4, Math.max(1, liveOccupancy)) as 1 | 2 | 3 | 4;
    const pricing = calculatePrice({
      distanceKm: tripDistanceKm,
      detourKm: verified.detourKm,
      passengerCount,
      traffic: 'normal',
      costPerKm: costRef.current,
      hasPet: draft.acceptsPets,
      hasChildSeat: draft.hasChildSeat,
    });

    const passenger: SimulatedPassenger = {
      id: candidateId,
      name: draft.name,
      gender: draft.gender,
      rating: draft.rating,
      origin: {
        lat: draft.pickupLat,
        lng: draft.pickupLng,
        name: `Calle ${Math.floor(randomInRange(1, 50))}`,
      },
      destination: {
        lat: draft.destLat,
        lng: draft.destLng,
        name: `Avenida ${Math.floor(randomInRange(1, 50))}`,
      },
      detourMinutes: verified.detourMinutes,
      pickupDistance: draft.pickupDistanceLabel,
      compensation: pricing.driverIncome,
      tripDistanceKm,
      detourKm: verified.detourKm,
      routeTotalDurationS: verified.routeTotalDurationS,
      acceptsPets: draft.acceptsPets,
      hasChildSeat: draft.hasChildSeat,
      doorToDoor: draft.doorToDoor,
      // El coste/km real que se usó (vehículo activo, o el respaldo
      // genérico si no había uno) — se deriva del propio totalCost en vez
      // de volver a resolver costRef.current ?? TOTAL_COST_PER_KM aquí, así
      // el tope legal (LEGAL_MAX_COST_PER_KM) solo vive en un sitio.
      costPerKm: pricing.totalCost / tripDistanceKm,
      receipt: {
        passengerPrice: pricing.passengerPrice,
        totalCost: pricing.totalCost,
        occupants: passengerCount + 1,
        tripShare: pricing.tripShare,
        detourCharge: pricing.detourCharge,
        extrasSurcharge: pricing.extrasSurcharge,
        commissionAmount: pricing.commissionAmount,
        driverCommissionShare: pricing.driverCommissionShare,
        stripeFeeShare: pricing.stripeFeeShare,
        driverStripeFeeShare: pricing.driverStripeFeeShare,
      },
    };

    setPendingPassengers(prev => [...prev.slice(-4), passenger]);
    currentRef.current = passenger;
    setCurrentPassenger(passenger);
    } finally {
      isGeneratingRef.current = false;
    }
  }, []);

  const dismissCurrent = useCallback(() => {
    setCurrentPassenger(null);
  }, []);

  const acceptCurrent = useCallback(() => {
    const accepted = currentPassenger;
    setCurrentPassenger(null);
    return accepted;
  }, [currentPassenger]);

  // Only generate passengers when enabled, GPS is known AND the driver has a route
  const hasRoute = !!(driverRoute && driverRoute.length >= 2);
  const hasLocation = userLocation !== null;
  useEffect(() => {
    if (!enabled || !hasLocation || !hasRoute) {
      // Stop generating new passengers, but KEEP the current one so the driver
      // can still accept it from the open MatchPopup. It is only cleared via
      // dismissCurrent / acceptCurrent.
      if (timerRef.current) clearTimeout(timerRef.current);
      return;
    }


    timerRef.current = setTimeout(() => {
      generateNew();
      const interval = setInterval(generateNew, intervalMs);
      timerRef.current = interval as any;
    }, 1000);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        clearInterval(timerRef.current as any);
      }
    };
  }, [enabled, hasLocation, intervalMs, generateNew, hasRoute,
    maxDetourMinutes, seats, driverPreferences?.acceptsPets,
    driverPreferences?.hasChildSeat, driverPreferences?.doorToDoor,
    driverPreferences?.genderPreference]);

  return {
    currentPassenger,
    pendingPassengers,
    generateNew,
    dismissCurrent,
    acceptCurrent,
  };
}
