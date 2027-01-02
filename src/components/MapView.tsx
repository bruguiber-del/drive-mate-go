import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { useRouting, RouteData, TravelMode } from '@/hooks/useRouting';
import type { RoadAlert } from '@/hooks/useRoadAlerts';
import {
  ROAD_ALERT_LABEL,
  RADAR_TRUST_CONFIRMATIONS,
  ROAD_ALERT_WARN_DISTANCE_M,
  RADAR_NEARBY_RADIUS_POBLADO_M,
  RADAR_ON_ROUTE_RADIUS_M,
  HIGHWAY_MIN_LIMIT_KMH,
} from '@/lib/roadAlerts';
import { useDeviceHeading } from '@/hooks/useDeviceHeading';
import { useOfficialRadars, type OfficialRadarsStatus, type MapBoundsLike } from '@/hooks/useOfficialRadars';
import { MAPBOX_TOKEN, MAPBOX_STYLE_URLS, type MapStyleId } from '@/lib/mapboxConfig';
import {
  MIN_MOVE_METERS,
  approxMetersBetween,
  cumulativeDistanceExceeds,
  computeBearing,
  bearingAlongRoute,
  markerScreenRotation,
  nextSpeedTier,
  nearestPointOnRoute,
  nearestRouteSegmentIndex,
  remainingRouteFrom,
  distanceAlongRoute,
  distanceToRoute,
  routeIndexRangeForDistance,
  TIER_CAMERA,
  type SpeedTier,
} from '@/lib/mapGeo';
import {
  ROUTE_COLOR,
  toRouteGeoJSON,
  nearestCoordIndex,
  ROUTE_BEFORE_STOP_COLOR,
  TRAFFIC_BORDER_COLOR_EXPR,
  TRAFFIC_BORDER_FILTER,
  type RouteWarnRange,
} from '@/lib/mapGeoJSON';
import {
  WAYPOINT_COLORS,
  WAYPOINT_LABELS,
  WAYPOINT_ICONS,
  buildMarkerEl,
  buildUserMarkerEl,
  buildDriverMarkerEl,
  buildRoadAlertMarkerEl,
  buildRadarMarkerEl,
  RADAR_POINT_COLOR,
  buildGroupPeerCarMarkerEl,
  buildGroupPeerStopMarkerEl,
} from '@/lib/mapMarkerElements';
import type { GroupTripPeer } from '@/hooks/useGroupTripPeers';
import { isImportantManeuver } from '@/lib/maneuverIcons';

mapboxgl.accessToken = MAPBOX_TOKEN;

/** Distancia (m) a partir de la cual empieza a acercarse el mapa para una
 *  maniobra importante — bastante antes de llegar, para dar tiempo a
 *  identificar el carril/vía correcta, no solo en el último instante. */
const IMPORTANT_MANEUVER_ZOOM_DISTANCE_M = 400;

function isNearImportantManeuver(
  type: string | null | undefined,
  modifier: string | null | undefined,
  distance: number | null | undefined,
): boolean {
  if (distance == null) return false;
  return isImportantManeuver(type ?? undefined, modifier ?? undefined) && distance < IMPORTANT_MANEUVER_ZOOM_DISTANCE_M;
}

/** Cuánto por delante, sobre la propia ruta, se mira para saber hacia
 *  dónde orientar el mapa — ver bearingAlongRoute(). Ni tan poco que sea
 *  puro ruido de la posición exacta, ni tan lejos que tarde en reflejar
 *  un giro cercano. */
const ROUTE_HEADING_LOOKAHEAD_M = 30;

/** Precisión mínima (metros) para aceptar el primer fix "rápido" de baja
 *  precisión al abrir el navegador — ver el comentario junto a su uso. */
const QUICK_FIX_MAX_ACCURACY_M = 100;

/** Por debajo de esto, una velocidad calculada (de coords.speed o del
 *  desplazamiento entre fixes) se trata como "parado" — el ruido normal
 *  del propio GPS hace que un móvil quieto reporte 1-4 km/h de vez en
 *  cuando, y eso hacía que el velocímetro nunca marcara un 0 estable. */
const SPEED_DEADBAND_KMH = 5;

interface MapViewProps {
  children?: React.ReactNode;
  destination?: { lng: number; lat: number; name: string } | null;
  showRoute?: boolean;
  driverLocation?: { latitude: number; longitude: number } | null;
  driverLocationHistory?: [number, number][];
  showDriverMarker?: boolean;
  /** Coches de "viaje en grupo" — posición, próxima parada y destino de
   *  cada uno, en un azul propio que no se confunde con tus propias chapas. */
  groupPeers?: GroupTripPeer[];
  /** Estándar/satélite/relieve — por defecto "standard" (el mismo
   *  MAPBOX_STYLE de siempre, nada cambia si no se toca). */
  mapStyleId?: MapStyleId;
  onCenterLocation?: () => void;
  isNavigating?: boolean;
  /** Perfil de ruta a usar: coche (con tráfico), a pie o bici. Por defecto coche. */
  travelMode?: TravelMode;
  waypointMarkers?: Array<{
    lat: number;
    lng: number;
    type: 'meeting_point' | 'pickup' | 'dropoff' | 'final_destination' | 'errand';
    name: string;
  }>;
  onRouteUpdate?: (route: RouteData | null) => void;
  /** Called when the Directions request fails, with the error message (or null once it recovers). */
  onRouteError?: (error: string | null) => void;
  /** Called with true while a Directions request is in flight, false once it settles. */
  onRouteLoadingChange?: (loading: boolean) => void;
  simulatedPosition?: [number, number] | null;
  simulatedHeading?: number | null;
  onUserLocationUpdate?: (loc: [number, number]) => void;
  onGpsStatusChange?: (status: GpsStatus) => void;
  /** Avisa cuando el mapa deja de seguir tu posición (al arrastrarlo o
   *  usar el zoom) y cuando vuelve a seguirla — para poder enseñar un
   *  aviso de "centrar ubicación" mientras tanto. */
  onFollowingChange?: (following: boolean) => void;
  /** Velocidad actual (km/h, del propio GPS) y límite de la vía en la que
   *  estás ahora mismo (si Mapbox lo conoce para ese tramo) — para el
   *  velocímetro. limitKmh es null cuando no hay dato de límite para este
   *  tramo, no cuando no hay límite de verdad. */
  onSpeedChange?: (info: { kmh: number; limitKmh: number | null } | null) => void;
  /** Tipo/modificador de la maniobra que viene y distancia hasta ella —
   *  para acercar el mapa solo (zoom) cuando se aproxima un desvío
   *  importante (bifurcación, carril de entrada/salida, giro cerrado),
   *  igual que hace Waze/Google Maps. */
  upcomingManeuverType?: string | null;
  upcomingManeuverModifier?: string | null;
  distanceToManeuver?: number | null;
  previewWaypoints?: Array<{
    lat: number;
    lng: number;
    type: 'pickup' | 'dropoff';
    name: string;
  }>;
  intermediateRouteWaypoints?: Array<{ lat: number; lng: number }>;
  /** Parada añadida desde el buscador: el tramo hasta ella va en morado. */
  purpleUntilStop?: { lat: number; lng: number } | null;
  /** Punto de encuentro del pasajero: marcador propio y visible. */
  meetingPoint?: { lat: number; lng: number; name: string } | null;
  /** A dónde se dirige el conductor ahora mismo (punto de encuentro, o tu
   *  posición real si es puerta a puerta) — para dibujar su ruta real hacia
   *  ti y para encuadrar la cámara en vosotros dos, no en todo el trayecto. */
  driverPickupPoint?: { lat: number; lng: number } | null;
  /** Avisos de carretera (radar, policía, accidente...) cerca, para pintar
   *  en el mapa — estilo Waze. */
  roadAlerts?: RoadAlert[];
  onConfirmRoadAlert?: (alert: RoadAlert, stillThere: boolean) => void;
  /** Los avisos de carretera que de verdad se enseñan en el mapa — incluye
   *  los radares "de base" (OpenStreetMap) y excluye los reportados que
   *  todavía no tienen suficientes confirmaciones. Para que el aviso de
   *  voz/banner (fuera de este componente) avise exactamente de los
   *  mismos, no de la lista cruda de `roadAlerts`. */
  onVisibleRoadAlertsChange?: (alerts: RoadAlert[]) => void;
  /** true = se dibujan TODOS los radares (puntual/tramo) de la zona
   *  visible — por defecto (false/undefined) solo se dibujan los que
   *  están cerca de ti o en la ruta seleccionada. No afecta a los avisos
   *  de voz/pantalla (onVisibleRoadAlertsChange sigue llevando la lista
   *  completa) ni al coloreado de la ruta: solo a qué marcadores se ven. */
  showAllRadars?: boolean;
  /** Si la consulta a Overpass (radares oficiales de OpenStreetMap) ha
   *  fallado del todo en vez de simplemente no encontrar nada — para poder
   *  avisar en pantalla, ver useOfficialRadars. */
  onOfficialRadarsStatusChange?: (status: OfficialRadarsStatus, count: number) => void;
  /** Para que el botón de brújula (fuera de este componente) sepa si ya
   *  hace falta mostrarse o si ocultarse porque ya está concedido. */
  onCompassPermissionChange?: (state: 'unknown' | 'granted' | 'denied' | 'unsupported') => void;
}

// ── Visual constants ─────────────────────────────────────────────────────────
export type GpsStatus = 'searching' | 'ok' | 'denied' | 'lost' | 'unavailable';

// ── Source/layer IDs ─────────────────────────────────────────────────────────
const SRC_ROUTE = 'vm-route';
const LYR_ROUTE = 'vm-route-line';
const LYR_ROUTE_TRAFFIC = 'vm-route-traffic';
const LYR_ROUTE_BEFORE_STOP = 'vm-route-before-stop';
const LYR_ROUTE_RADAR_TRAMO_WARN = 'vm-route-radar-tramo-warn';
const SRC_PREVIEW = 'vm-preview';
const LYR_PREVIEW = 'vm-preview-line';
const SRC_DRIVER_ROUTE = 'vm-driver-route';
const LYR_DRIVER_ROUTE = 'vm-driver-route-line';
const SRC_OFFICIAL_RADARS = 'vm-official-radars';
const LYR_OFFICIAL_RADARS = 'vm-official-radars-circle';
/** Mismo azul que la ruta principal de navegación — el conductor viniendo
 *  hacia ti es, visualmente, "tu" ruta todavía. */
const DRIVER_ROUTE_COLOR = ROUTE_COLOR;
/** No se vuelve a pedir la ruta por cada metro que se mueve el conductor. */
const DRIVER_ROUTE_REFETCH_METERS = 80;

const MapView = ({
  children,
  destination,
  showRoute,
  driverLocation,
  driverLocationHistory,
  showDriverMarker,
  groupPeers = [],
  mapStyleId = 'standard',
  isNavigating = false,
  travelMode = 'driving',
  waypointMarkers,
  onRouteUpdate,
  onRouteError,
  onRouteLoadingChange,
  simulatedPosition,
  simulatedHeading,
  onUserLocationUpdate,
  onGpsStatusChange,
  onFollowingChange,
  onSpeedChange,
  upcomingManeuverType,
  upcomingManeuverModifier,
  distanceToManeuver,
  previewWaypoints,
  intermediateRouteWaypoints,
  purpleUntilStop,
  meetingPoint,
  driverPickupPoint,
  roadAlerts,
  onConfirmRoadAlert,
  onVisibleRoadAlertsChange,
  showAllRadars,
  onOfficialRadarsStatusChange,
  onCompassPermissionChange,
}: MapViewProps) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);

  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  // Para deslizar el punto azul entre una posición de GPS y la siguiente en
  // vez de saltar de golpe — antes cada fix nuevo (aunque llegara con un
  // hueco de 1-2s) se aplicaba con setLngLat directo, sin transición.
  const userMarkerAnimRef = useRef<number | null>(null);
  const userMarkerRenderedPosRef = useRef<[number, number] | null>(null);
  const userMarkerShowRouteRef = useRef<boolean | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const meetingMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const driverMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const waypointMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const previewMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const roadAlertMarkersRef = useRef<mapboxgl.Marker[]>([]);
  // Un coche + una parada/destino por cada compañero de "viaje en grupo",
  // indexado por su trip_id — para poder quitar solo los de quien se vaya
  // del grupo sin tocar los del resto.
  const groupPeerMarkersRef = useRef<Map<string, { car: mapboxgl.Marker; stop: mapboxgl.Marker | null }>>(new Map());

  // Desliza el punto azul desde su última posición dibujada hasta `target`
  // en MARKER_SLIDE_MS, en vez de saltar de golpe en cuanto llega un fix de
  // GPS nuevo. Si llega otro fix a mitad de la animación, se cancela la
  // anterior y se continúa desde donde iba (no desde el destino a medias),
  // así nunca hay un salto discontinuo.
  // Antes eran 900ms — suficiente para que no se notaran saltos, pero con
  // el punto notablemente por detrás de la posición real a velocidad de
  // coche. Se baja a 450ms: sigue absorbiendo el ruido normal del GPS sin
  // verse a trompicones, pero con mucho menos retraso.
  const animateUserMarkerTo = useCallback((target: [number, number]) => {
    const MARKER_SLIDE_MS = 450;
    if (userMarkerAnimRef.current != null) cancelAnimationFrame(userMarkerAnimRef.current);
    const start = userMarkerRenderedPosRef.current ?? target;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / MARKER_SLIDE_MS);
      const lat = start[0] + (target[0] - start[0]) * t;
      const lng = start[1] + (target[1] - start[1]) * t;
      userMarkerRef.current?.setLngLat([lng, lat]);
      userMarkerRenderedPosRef.current = [lat, lng];
      if (t < 1) {
        userMarkerAnimRef.current = requestAnimationFrame(step);
      } else {
        userMarkerAnimRef.current = null;
      }
    };
    userMarkerAnimRef.current = requestAnimationFrame(step);
  }, []);

  const updateMarkerLabelVisibility = useCallback(() => {
    if (!map.current) return;

    const markers = [...waypointMarkersRef.current, ...previewMarkersRef.current, ...roadAlertMarkersRef.current];
    const positioned = markers.map(marker => ({
      marker,
      point: map.current?.project(marker.getLngLat()),
      label: marker.getElement().querySelector<HTMLElement>('[data-marker-label]'),
    }));

    positioned.forEach(({ label }) => {
      if (label) label.style.display = '';
    });

    const COLLISION_DISTANCE_PX = 72;
    for (let i = 0; i < positioned.length; i += 1) {
      const first = positioned[i];
      if (!first.point || !first.label) continue;
      for (let j = i + 1; j < positioned.length; j += 1) {
        const second = positioned[j];
        if (!second.point || !second.label) continue;
        if (first.point.dist(second.point) < COLLISION_DISTANCE_PX) {
          first.label.style.display = 'none';
          second.label.style.display = 'none';
        }
      }
    }
  }, []);

  const watchIdRef = useRef<number | null>(null);
  const isFollowingRef = useRef(true);
  // Timer to resume following after a fitBounds shows user + waypoints together.
  const resumeFollowTimerRef = useRef<number | null>(null);

  // Mismo patrón que reportGpsStatus de abajo: el ref es la fuente de
  // verdad que lee el bucle de posición/cámara sin provocar re-renders de
  // más; el callback solo avisa hacia fuera cuando el valor cambia de
  // verdad, para poder enseñar un aviso de "centrar ubicación".
  const reportFollowing = useCallback((value: boolean) => {
    if (isFollowingRef.current === value) return;
    isFollowingRef.current = value;
    onFollowingChange?.(value);
  }, [onFollowingChange]);
  const lastPropagatedRef = useRef<[number, number] | null>(null);
  // Último punto+hora usado para la velocidad de respaldo (ver más abajo,
  // en watchPosition) — independiente de lastPropagatedRef porque esta
  // necesita CADA fix, incluso los que el filtro de ruido descarta para la
  // posición en el mapa.
  const lastSpeedSampleRef = useRef<{ coords: [number, number]; t: number; kmh: number } | null>(null);
  // Límite de velocidad de la vía en la que estás ahora mismo (el mismo que
  // se calcula para el velocímetro) — en ref porque solo lo lee el filtro de
  // qué radares dibujar, que no necesita re-render por sí solo con cada fix
  // de GPS. Es un dato real de la vía (de Mapbox), no de lo rápido que vayas
  // tú, así que sirve para distinguir poblado de autovía/autopista.
  const currentRoadLimitKmhRef = useRef<number | null>(null);
  // Último estado de GPS reportado — en un ref (no state) solo para que el
  // reintento de abajo pueda leerlo sin provocar un re-render de más.
  const gpsStatusRef = useRef<GpsStatus>('searching');
  // Se incrementa cada pocos segundos SOLO mientras el GPS no esté "ok", para
  // forzar un reintento de watchPosition. Antes, si fallaba una vez (p. ej.
  // denegado), la app se quedaba así para siempre: conceder el permiso
  // después, desde los ajustes de Safari, no lo reactivaba solo — hacía
  // falta recargar toda la página para que el efecto volviera a arrancar.
  const [gpsRetryTick, setGpsRetryTick] = useState(0);

  const [rawUserLocation, setRawUserLocation] = useState<[number, number] | null>(null);
  // Para que el fix rápido de baja precisión (ver más abajo) sepa, de forma
  // síncrona, si ya hay una posición real antes de aplicarse — rawUserLocation
  // por sí solo no sirve dentro de un callback async, que vería el valor
  // "congelado" del render en que se creó el efecto.
  const rawUserLocationRef = useRef<[number, number] | null>(null);
  useEffect(() => { rawUserLocationRef.current = rawUserLocation; }, [rawUserLocation]);
  const [userHeading, setUserHeading] = useState<number | null>(null);
  // Rumbo de brújula real del dispositivo — responde a girar el móvil en la
  // mano, esté parado o en movimiento (a diferencia del rumbo GPS de abajo).
  const {
    heading: compassHeading,
    permissionState: compassPermissionState,
    requestPermission: requestCompassPermission,
  } = useDeviceHeading();

  useEffect(() => { onCompassPermissionChange?.(compassPermissionState); }, [compassPermissionState, onCompassPermissionChange]);
  const [positionHistory, setPositionHistory] = useState<[number, number][]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [speedTier, setSpeedTier] = useState<SpeedTier>('city');
  // Se incrementa para forzar un reintento del dibujado de la ruta cuando el
  // estilo no estaba listo la primera vez (ver el efecto de la línea de ruta).
  const [styleRetryTick, setStyleRetryTick] = useState(0);
  // DEBUG TEMPORAL — ver useOfficialRadars.ts para el resto de este mismo
  // rastreo temporal.
  const [markerEffectMs, setMarkerEffectMs] = useState<number | null>(null);

  // The marker position is driven by real GPS (rawUserLocation) by default.
  // simulatedPosition only takes over once the user explicitly starts driving
  // (the parent only passes a non-null simulatedPosition when enableNavSim).
  const markerLocation = simulatedPosition ?? rawUserLocation;
  // userLocation (used for routing/fitBounds) prefers real GPS too.
  const userLocation = rawUserLocation ?? simulatedPosition;

  // Latest location without forcing effects to depend on every GPS tick.
  const userLocationRef = useRef<[number, number] | null>(null);
  userLocationRef.current = userLocation;

  useEffect(() => {
    if (rawUserLocation) onUserLocationUpdate?.(rawUserLocation);
  }, [rawUserLocation, onUserLocationUpdate]);

  // Routing — rutas reales vía Mapbox Directions, en el perfil elegido
  const { route, error: routeError, isLoading: isRouteLoading } = useRouting({
    origin: userLocation,
    destination,
    intermediateWaypoints: intermediateRouteWaypoints,
    enabled: showRoute ?? false,
    profile: travelMode,
  });

  useEffect(() => { onRouteUpdate?.(route); }, [route, onRouteUpdate]);
  useEffect(() => { onRouteError?.(routeError); }, [routeError, onRouteError]);
  useEffect(() => { onRouteLoadingChange?.(isRouteLoading); }, [isRouteLoading, onRouteLoadingChange]);

  // Para leer el límite de velocidad del tramo actual dentro del handler
  // de watchPosition sin tener que meter "route" en sus dependencias — la
  // ruta cambia bastante seguido (recálculos por desvío) y eso reengancharía
  // el GPS entero cada vez, cosa que no hace falta para esto.
  const routeRef = useRef(route);
  routeRef.current = route;

  // Posición "visual" del marcador — enganchada a la carretera cuando el GPS
  // crudo cae a pocos metros de la ruta ya calculada (reutiliza las mismas
  // coordenadas de Directions, sin llamada extra). Solo afecta a dónde se
  // DIBUJA el punto azul: toda la lógica de verdad (desvío de ruta, llegada
  // a recogida/destino, rumbo...) sigue usando markerLocation/rawUserLocation
  // crudos, para no enmascarar un desvío real detrás de un marcador "fiel".
  const displayLocation = useMemo(() => {
    if (!markerLocation || !route || route.coordinates.length < 2) return markerLocation;
    return nearestPointOnRoute(markerLocation, route.coordinates) ?? markerLocation;
  }, [markerLocation, route]);

  // Lo que de verdad se ve en el mapa ahora mismo — para pedir radares de
  // esa misma zona (ver abajo): al alejar el zoom, esto crece solo, así que
  // la consulta y los radares que se enseñan crecen con él.
  const [mapBounds, setMapBounds] = useState<MapBoundsLike | null>(null);
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    let debounceId: ReturnType<typeof setTimeout> | undefined;
    const updateBounds = () => {
      const b = m.getBounds();
      if (!b) return;
      setMapBounds({ north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() });
    };
    // "move"/"zoom" (no solo "moveend"/"zoomend") para no esperar a que el
    // gesto termine DEL TODO, inercia incluida — en un pellizco de zoom
    // hacia fuera eso solo ya puede tardar 1-2s, y encima tapaba el efecto
    // de haber quitado el límite de 15s entre consultas (reportado como
    // "siguen tardando en aparecer" los radares). Con un debounce corto
    // durante el propio gesto, la zona nueva se pide bastante antes de que
    // el mapa se quede quieto del todo.
    const scheduleUpdate = () => {
      if (debounceId) clearTimeout(debounceId);
      debounceId = setTimeout(updateBounds, 150);
    };
    updateBounds();
    m.on('move', scheduleUpdate);
    m.on('zoom', scheduleUpdate);
    m.on('moveend', updateBounds);
    m.on('zoomend', updateBounds);
    return () => {
      if (debounceId) clearTimeout(debounceId);
      m.off('move', scheduleUpdate);
      m.off('zoom', scheduleUpdate);
      m.off('moveend', updateBounds);
      m.off('zoomend', updateBounds);
    };
  }, [mapReady]);

  // Radares fijos "de base" (OpenStreetMap) de la zona visible del mapa —
  // se enseñan sin que ningún usuario los tenga que reportar primero, y ya
  // no solo mientras hay ruta activa: también mirando el mapa sin navegar,
  // a petición explícita ("si hago pequeño el mapa, poder ver los radares
  // donde están todos posicionados").
  const { radars: officialRadars, status: officialRadarsStatus, debugInfo: officialRadarsDebug } = useOfficialRadars(mapReady, mapBounds, showAllRadars);
  useEffect(() => {
    onOfficialRadarsStatusChange?.(officialRadarsStatus, officialRadars.length);
  }, [officialRadarsStatus, officialRadars.length, onOfficialRadarsStatusChange]);

  // Avisos reportados por usuarios que de verdad se enseñan: un radar NUEVO
  // (no el de base) necesita varias confirmaciones antes de fiarse — quien
  // lo reportó lo sigue viendo mientras tanto, para saber que se guardó.
  const visibleRoadAlerts = useMemo((): RoadAlert[] => {
    const trusted = (roadAlerts ?? []).filter((a) => {
      if (a.kind !== 'radar' && a.kind !== 'radar_tramo') return true;
      return a.isMine || a.confirmations >= RADAR_TRUST_CONFIRMATIONS;
    });
    const official: RoadAlert[] = officialRadars.map((r) => ({
      id: r.id,
      kind: 'radar',
      lat: r.lat,
      lng: r.lng,
      createdAt: '',
      expiresAt: '9999-12-31T23:59:59.999Z',
      confirmations: Infinity,
      isMine: false,
      isOfficial: true,
    }));
    return [...official, ...trusted];
  }, [roadAlerts, officialRadars]);

  useEffect(() => { onVisibleRoadAlertsChange?.(visibleRoadAlerts); }, [visibleRoadAlerts, onVisibleRoadAlertsChange]);

  /** ¿Hay movimiento real suficiente para fiarse del rumbo del GPS? (~15 m)
   *  Antes eran 30m — se orientaba bien pero tardaba en notarse al
   *  arrancar. Bajado a petición explícita, sabiendo que a tan poca
   *  distancia el propio ruido del GPS pesa más. */
  const hasReliableMovement = useMemo(() => {
    if (positionHistory.length < 3) return false;
    return cumulativeDistanceExceeds(positionHistory, 15);
  }, [positionHistory]);

  /** Rumbo inicial (great-circle) en línea recta hacia el próximo destino. */
  const bearingToTarget = useMemo(() => {
    const from = userLocationRef.current;
    const target = waypointMarkers?.[0] ?? destination;
    if (!from || !target) return null;
    return computeBearing(from, target);
    // rawUserLocation fuerza el recálculo al moverse el usuario
  }, [waypointMarkers, destination, rawUserLocation]);

  const getHeading = useCallback((): number => {
    if (simulatedHeading != null) return simulatedHeading;

    // Con ruta activa y estando de verdad sobre ella, el propio trazado de
    // la carretera manda sobre cualquier otra señal: es "hacia dónde tengo
    // que seguir", no hacia dónde apunta el GPS o la brújula en este
    // instante — ni se queda plano parado en un semáforo, ni un giro lo
    // pilla por sorpresa porque ya lo anticipa un poco antes de llegar.
    if (markerLocation && route && route.coordinates.length >= 2) {
      const ahead = bearingAlongRoute(markerLocation, route.coordinates, ROUTE_HEADING_LOOKAHEAD_M);
      if (ahead != null) return ahead;
    }

    // Con movimiento real confirmado por GPS (conduciendo, en bici...) el
    // rumbo de desplazamiento manda sobre la brújula — el imán del móvil
    // dentro de un coche (soporte magnético, altavoces, chasis metálico)
    // distorsiona la brújula justo cuando más se mueve, mientras que el
    // rumbo GPS se vuelve más fiable cuanto más rápido vas. Antes la
    // brújula ganaba siempre, así que conduciendo la flecha podía apuntar
    // para cualquier lado.
    if (hasReliableMovement) {
      if (userHeading !== null) return userHeading;
      const prev = positionHistory[positionHistory.length - 2];
      const curr = positionHistory[positionHistory.length - 1];
      const dLng = curr[1] - prev[1];
      const dLat = curr[0] - prev[0];
      return (Math.atan2(dLng, dLat) * 180) / Math.PI;
    }

    // Sin movimiento fiable: la brújula real del dispositivo es la única
    // fuente que responde a girar el móvil en la mano estando parado.
    if (compassHeading != null) return compassHeading;

    // Sin brújula ni movimiento, pero con ruta activa: orienta hacia el
    // destino en línea recta.
    if (showRoute && bearingToTarget !== null) return bearingToTarget;

    if (userHeading !== null) return userHeading;
    if (positionHistory.length >= 2) {
      const prev = positionHistory[positionHistory.length - 2];
      const curr = positionHistory[positionHistory.length - 1];
      const dLng = curr[1] - prev[1];
      const dLat = curr[0] - prev[0];
      return (Math.atan2(dLng, dLat) * 180) / Math.PI;
    }
    return 0;
  }, [simulatedHeading, markerLocation, route, compassHeading, userHeading, positionHistory, hasReliableMovement, bearingToTarget, showRoute]);

  const centerOnUser = useCallback(() => {
    if (!map.current || !userLocation) return;
    reportFollowing(true);
    map.current.easeTo({
      center: [userLocation[1], userLocation[0]],
      zoom: Math.max(map.current.getZoom(), 16),
      duration: 600,
    });
  }, [userLocation, reportFollowing]);

  const zoomIn = useCallback(() => { map.current?.zoomIn(); }, []);
  const zoomOut = useCallback(() => { map.current?.zoomOut(); }, []);

  // ── Initialize map ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    let savedPos: [number, number] | null = null;
    try {
      savedPos = JSON.parse(localStorage.getItem('vimatch_last_pos') || 'null');
    } catch { savedPos = null; }
    const initialCenter: [number, number] =
      savedPos && Array.isArray(savedPos)
        ? [savedPos[1], savedPos[0]]
        : [-0.4087, 42.1401];

    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      // Nace ya con el tipo guardado, no siempre con el de siempre: si no,
      // el efecto de abajo se salta el primer render (correcto, el mapa ya
      // lleva ese estilo) y la preferencia guardada no se aplicaría jamás.
      style: MAPBOX_STYLE_URLS[mapStyleId],
      center: initialCenter,
      zoom: 13,
      pitch: 0,
      bearing: 0,
      antialias: true,
      preserveDrawingBuffer: true,
      attributionControl: false,
      pitchWithRotate: false,
    });

    // If the map was initialized while its container had no real size yet
    // (e.g. deferred lazy mount), force a canvas resize right away.
    requestAnimationFrame(() => { map.current?.resize(); });
    setTimeout(() => { map.current?.resize(); }, 100);

    map.current.addControl(
      new mapboxgl.NavigationControl({
        showCompass: true,
        showZoom: false,
        visualizePitch: true,
      }),
      'top-right',
    );
    map.current.addControl(
      new mapboxgl.ScaleControl({ maxWidth: 100, unit: 'metric' }),
      'bottom-left',
    );

    map.current.on('load', () => {
      setMapReady(true);
      // If the canvas was created with a wrong size (deferred mount), keep it
      // in sync with the container so it never stays frozen/black.
      resizeObserverRef.current = new ResizeObserver(() => {
        map.current?.resize();
      });
      if (mapContainer.current) {
        resizeObserverRef.current.observe(mapContainer.current);
      }
      map.current.resize();
    });
    map.current.on('style.load', () => {
      setMapReady(true);
    });

    // Pausa el seguimiento automático y programa su reanudación en RESUME_MS
    // — antes esto se quedaba desactivado para SIEMPRE hasta tocar a mano el
    // botón de centrar, así que arrastrar el mapa sin querer (un golpe en el
    // soporte del móvil) lo dejaba sin seguir la posición el resto del viaje.
    // Cualquier toque nuevo reinicia la cuenta — solo se reanuda tras un
    // rato sin tocar NADA, igual que Google Maps/Waze.
    //
    // Antes esto también se disparaba con CUALQUIER toque en CUALQUIER
    // botón de toda la app (SOS, silenciar voz, el menú...), aunque no
    // tuviera nada que ver con mover el mapa — así que durante la
    // navegación, el simple hecho de silenciar la voz dejaba de centrar y
    // orientar el mapa durante 45s enteros, pareciendo que "no seguía" ni
    // "giraba" de verdad. Ahora solo lo disparan el propio arrastre del
    // mapa y los botones de zoom (que sí cambian lo que ves), expuestos
    // como __mapPauseFollow junto a __mapZoomIn/__mapZoomOut más abajo.
    const RESUME_FOLLOW_MS = 10000;
    const pauseFollowAndScheduleResume = () => {
      reportFollowing(false);
      if (resumeFollowTimerRef.current !== null) {
        window.clearTimeout(resumeFollowTimerRef.current);
      }
      resumeFollowTimerRef.current = window.setTimeout(() => {
        reportFollowing(true);
        resumeFollowTimerRef.current = null;
        // El seguimiento normal (más abajo) no fuerza zoom mientras no
        // navegas, para no pelearse con un zoom manual del usuario — pero
        // esta reanudación automática sí debe "acercarse" a donde estás,
        // como se pidió, no solo recentrar con el zoom que hubiera quedado.
        const ul = userLocationRef.current;
        if (ul && map.current) {
          map.current.easeTo({ center: [ul[1], ul[0]], zoom: Math.max(map.current.getZoom(), 16), duration: 800 });
        }
      }, RESUME_FOLLOW_MS);
    };

    map.current.on('dragstart', pauseFollowAndScheduleResume);
    map.current.on('dragend', pauseFollowAndScheduleResume);
    (window as any).__mapPauseFollow = pauseFollowAndScheduleResume;
    // El primer toque sobre el mapa ya intenta pedir permiso de brújula
    // (más abajo), pero eso es invisible — si no salta el aviso nativo de
    // iOS (navegador sin soporte, permiso ya denegado antes...) hace falta
    // un botón explícito para reintentarlo y ver qué ha pasado de verdad.
    (window as any).__mapRequestCompassPermission = requestCompassPermission;

    return () => {
      delete (window as any).__mapPauseFollow;
      delete (window as any).__mapRequestCompassPermission;
      if (resumeFollowTimerRef.current !== null) {
        window.clearTimeout(resumeFollowTimerRef.current);
        resumeFollowTimerRef.current = null;
      }
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      if (userMarkerAnimRef.current != null) cancelAnimationFrame(userMarkerAnimRef.current);
      map.current?.remove();
      map.current = null;
    };
    // Efecto de una sola vez (crea el mapa); reportFollowing es estable en
    // la práctica (envuelve el setState que pasa el padre), así que incluirla
    // no cambiaría nada salvo volver a crear el mapa entero si no lo fuera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Tipo de mapa (estándar/satélite/relieve) ──────────────────────────────
  // setStyle() sustituye TODO el estilo — Mapbox borra cualquier fuente/capa
  // propia (ruta, zonas de radar, vista previa, ruta del conductor) y hay
  // que volver a añadirlas; de eso se encargan los `styleRetryTick` ya
  // repartidos por los demás efectos de este archivo, enganchados al
  // primer 'idle' tras el cambio. Se salta a propósito en el primer
  // render (el mapa ya nace con este mismo estilo, en el constructor de
  // arriba) para no recargarlo dos veces nada más abrir la app.
  const isFirstStyleRenderRef = useRef(true);
  useEffect(() => {
    if (isFirstStyleRenderRef.current) {
      isFirstStyleRenderRef.current = false;
      return;
    }
    if (!map.current) return;
    const m = map.current;
    m.setStyle(MAPBOX_STYLE_URLS[mapStyleId]);
    // 'style.load' por sí solo no basta: si mapReady ya era true de antes
    // (lo normal, el mapa llevaba un rato abierto), poner setMapReady(true)
    // otra vez no cambia nada y ningún efecto se entera de que hay que
    // volver a dibujar sus capas — por eso esto SIEMPRE empuja
    // styleRetryTick a mano, en vez de fiarse de que algún otro estado
    // cambie solo.
    m.once('style.load', () => { setStyleRetryTick((t) => t + 1); });
  }, [mapStyleId]);

  // ── Brújula: pide permiso sola, sin que el usuario tenga que tocar nada
  //    a propósito ──────────────────────────────────────────────────────────
  // iOS Safari exige que DeviceOrientationEvent.requestPermission() se llame
  // dentro de un gesto del usuario — pedirlo en un efecto sin más no hace
  // nada ahí, así que hace falta ENGANCHARSE a algún toque real. Escucha en
  // `document` y en fase de CAPTURA para que el primer toque en CUALQUIER
  // sitio de la app lo dispare (buscador, "Casa", cualquier botón...), sin
  // depender de que el usuario toque el mapa en sí, y sin que ningún botón
  // intermedio pueda "tragárselo" deteniendo la propagación.
  //
  // El evento tiene que ser 'click', no 'pointerdown'/'touchstart': Safari
  // en iOS no siempre reconoce un pointerdown/touchstart suelto como gesto
  // "de verdad" para una API tan sensible como esta — la llamada no da
  // error, simplemente deniega en silencio sin enseñar ningún aviso. 'click'
  // es el evento con el que Apple prueba y documenta esta función en
  // concreto, y sigue disparándose con el primer toque normal en pantalla.
  useEffect(() => {
    const handleFirstTouch = () => {
      requestCompassPermission();
    };
    document.addEventListener('click', handleFirstTouch, { once: true, capture: true });
    return () => document.removeEventListener('click', handleFirstTouch, { capture: true });
  }, [requestCompassPermission]);

  // Reintenta watchPosition cada 4s mientras el GPS no esté "ok" — ver el
  // comentario de gpsRetryTick más arriba.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (gpsStatusRef.current !== 'ok') setGpsRetryTick((t) => t + 1);
    }, 4000);
    return () => window.clearInterval(id);
  }, []);

  const reportGpsStatus = useCallback((status: GpsStatus) => {
    gpsStatusRef.current = status;
    onGpsStatusChange?.(status);
  }, [onGpsStatusChange]);

  // ── Watch user GPS ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!mapReady) return;

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    if (!('geolocation' in navigator)) {
      reportGpsStatus('unavailable');
      return;
    }

    // Petición rápida de baja precisión (red/wifi, casi instantánea) en
    // paralelo al watchPosition de alta precisión de abajo — sin esto, al
    // abrir la app se quedaba en "Buscando tu ubicación…" todo el rato que
    // tardara el GPS en conseguir el primer punto preciso, que al aire
    // libre suele ser rápido pero en interiores o con mala señal puede
    // tardar bastante. En cuanto llega el punto preciso, lo sustituye.
    let quickFixApplied = false;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (quickFixApplied || rawUserLocationRef.current) return;
        // Un fix de baja precisión (wifi/red, a veces hasta un minuto viejo)
        // puede estar a cientos de metros de donde estás de verdad — eso
        // hacía que al entrar en el navegador se viera un momento una calle
        // equivocada antes de que el GPS de verdad corrigiera. Si no es lo
        // bastante preciso, se descarta y se espera al watchPosition real.
        if (position.coords.accuracy > QUICK_FIX_MAX_ACCURACY_M) return;
        quickFixApplied = true;
        setRawUserLocation([position.coords.latitude, position.coords.longitude]);
        reportGpsStatus('ok');
      },
      () => { /* sin red/permiso: el watchPosition de abajo sigue intentándolo */ },
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 15000 },
    );

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const coords: [number, number] = [position.coords.latitude, position.coords.longitude];
        try {
          localStorage.setItem('vimatch_last_pos', JSON.stringify(coords));
        } catch { /* ignore quota errors */ }

        // Velocidad — ANTES del filtro de jitter de abajo, porque ese
        // filtro descarta fixes con poco movimiento (para no repintar el
        // mapa de más) y aquí hace falta justo lo contrario: cada fix,
        // aunque casi no te hayas movido, para no perder la cuenta de
        // cuánto tiempo ha pasado desde el anterior.
        //
        // coords.speed de por sí no es de fiar: muchos navegadores/webviews
        // (sobre todo envueltos para iOS) lo devuelven siempre null, nunca
        // 0 ni un número real, aunque el GPS vaya perfecto — por eso antes
        // el velocímetro simplemente no aparecía nunca en el móvil. Si el
        // navegador sí lo da, se usa (más preciso, viene del propio chip
        // GPS); si no, se calcula a mano: distancia entre el punto anterior
        // y este, dividida por el tiempo entre ambos.
        const now = Date.now();
        const lastSample = lastSpeedSampleRef.current;
        const rawSpeedMs = position.coords.speed;
        let kmh: number;
        if (rawSpeedMs != null && !isNaN(rawSpeedMs) && rawSpeedMs >= 0) {
          kmh = rawSpeedMs * 3.6;
        } else if (lastSample) {
          const dtSeconds = (now - lastSample.t) / 1000;
          // Menos de medio segundo entre fixes es ruido del propio GPS, no
          // da para medir nada fiable — se mantiene la última velocidad en
          // vez de recalcular con un intervalo casi cero.
          kmh = dtSeconds > 0.5
            ? Math.min((approxMetersBetween(lastSample.coords, coords) / dtSeconds) * 3.6, 220)
            : lastSample.kmh;
        } else {
          kmh = 0;
        }
        if (kmh < SPEED_DEADBAND_KMH) kmh = 0;
        lastSpeedSampleRef.current = { coords, t: now, kmh };

        setSpeedTier(prevTier => nextSpeedTier(kmh, prevTier));

        // Límite de la vía en la que estás AHORA MISMO, no el de toda la
        // ruta — un mismo trayecto puede cambiar de límite varias veces
        // (ciudad, nacional, autovía...), así que se busca en qué
        // segmento de la polilínea cae tu posición y se lee el límite
        // de ESE segmento (misma idea que distanceAlongRoute, para el
        // mismo problema: la línea recta no vale, hay que seguir la vía).
        let limitKmh: number | null = null;
        const liveRoute = routeRef.current;
        if (liveRoute?.coordinates && liveRoute.maxspeedKmh) {
          const segment = nearestRouteSegmentIndex(coords, liveRoute.coordinates);
          if (segment != null) limitKmh = liveRoute.maxspeedKmh[segment] ?? null;
        }
        currentRoadLimitKmhRef.current = limitKmh;
        onSpeedChange?.({ kmh: Math.round(kmh), limitKmh });

        // Filter GPS jitter: ignore micro-movements so the whole app doesn't
        // re-render on every tick. Marker still updates on real movement.
        const prev = lastPropagatedRef.current;
        if (prev && approxMetersBetween(prev, coords) < MIN_MOVE_METERS) return;
        lastPropagatedRef.current = coords;

        reportGpsStatus('ok');
        setRawUserLocation(coords);
        if (position.coords.heading !== null && !isNaN(position.coords.heading)) {
          setUserHeading(position.coords.heading);
        }
        setPositionHistory(prev2 => [...prev2, coords].slice(-50));
      },
      (error) => {
        console.error('Geolocation error:', error);
        if (error.code === error.PERMISSION_DENIED) {
          // Solo se avisa una vez por racha de fallo — si no, el reintento
          // automático cada 4s dispararía este toast una y otra vez
          // mientras el permiso siga sin concederse.
          if (gpsStatusRef.current !== 'denied') {
            window.dispatchEvent(new CustomEvent('vimatch:gps-denied'));
          }
          reportGpsStatus('denied');
        } else {
          reportGpsStatus('lost');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 2000 }
    );

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [mapReady, gpsRetryTick, reportGpsStatus, onSpeedChange]);

  // ── User marker + auto-follow during navigation ───────────────────────────
  useEffect(() => {
    if (!map.current || !displayLocation) return;

    const tryMount = () => {
      if (!map.current) return;
      const m = map.current;
      const heading = getHeading();
      // Compensa la rotación del propio mapa para que el icono no gire el
      // doble de lo debido — ver markerScreenRotation() para el porqué.
      const markerRotation = markerScreenRotation(heading, m.getBearing());
      // El cono de brújula sigue la orientación REAL del móvil, no el rumbo
      // de viaje combinado — null si todavía no hay lectura (sin permiso o
      // sin sensor) para no enseñar un cono con un rumbo inventado.
      const coneRotation = compassHeading != null ? markerScreenRotation(compassHeading, m.getBearing()) : null;
      const el = buildUserMarkerEl(!!showRoute, markerRotation, coneRotation);

      if (!userMarkerRef.current) {
        userMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: 'center' })
          .setLngLat([displayLocation[1], displayLocation[0]])
          .addTo(m);
        userMarkerRenderedPosRef.current = displayLocation;
        userMarkerShowRouteRef.current = !!showRoute;
        // Salto instantáneo la primera vez — antes se deslizaba con
        // animación desde la posición guardada/por defecto hasta la
        // ubicación real, y se notaba como un "salto" en vez de aparecer
        // ya centrado en el sitio correcto.
        m.jumpTo({ center: [displayLocation[1], displayLocation[0]], zoom: 15 });
      } else {
        animateUserMarkerTo(displayLocation);
        const cur = userMarkerRef.current.getElement();
        if (userMarkerShowRouteRef.current !== !!showRoute) {
          // El tamaño del icono cambia según showRoute — ahí sí hace falta
          // reconstruir el marcado entero.
          cur.innerHTML = el.innerHTML;
          userMarkerShowRouteRef.current = !!showRoute;
        } else {
          // Solo tocar el transform del wrapper existente, no todo el
          // innerHTML: reemplazar el nodo entero en cada posición GPS
          // (varias veces por segundo) crea un elemento nuevo sin rotación
          // de partida, así que el "transition" CSS nunca tiene nada desde
          // donde animar y la flecha salta en vez de girar con suavidad.
          const wrapper = cur.querySelector('[data-wrapper]') as HTMLElement | null;
          if (wrapper) wrapper.style.transform = `rotate(${markerRotation}deg)`;
          const cone = cur.querySelector('[data-cone]') as HTMLElement | null;
          if (cone) {
            cone.style.display = coneRotation == null ? 'none' : 'block';
            if (coneRotation != null) cone.style.transform = `rotate(${coneRotation}deg)`;
          }
        }
      }

      if (isFollowingRef.current) {
        if (isNavigating) {
          // Acerca el mapa al aproximarse a un desvío importante (una
          // bifurcación, un carril de entrada/salida, un giro cerrado) —
          // esos son justo los que peor se ven con el zoom normal, porque
          // varias vías quedan muy juntas en pantalla. Al alejarse de la
          // maniobra, vuelve al zoom normal de navegación.
          const navZoom = isNearImportantManeuver(upcomingManeuverType, upcomingManeuverModifier, distanceToManeuver)
            ? Math.max(m.getZoom(), 18)
            : 16;
          m.easeTo({
            center: [displayLocation[1], displayLocation[0]],
            bearing: simulatedHeading ?? heading ?? 0,
            pitch: 45,
            zoom: navZoom,
            duration: 500,
          });
        } else {
          // Idle follow: keep the blue dot centred without forcing zoom/pitch/bearing.
          m.easeTo({
            center: [displayLocation[1], displayLocation[0]],
            duration: 500,
          });
        }
      }
    };

    if (mapReady) {
      tryMount();
    } else {
      // Map not ready yet — retry shortly so the marker doesn't get stuck waiting.
      const id = setTimeout(tryMount, 500);
      return () => clearTimeout(id);
    }
  }, [rawUserLocation, simulatedPosition, displayLocation, mapReady, showRoute, isNavigating, simulatedHeading, getHeading, compassHeading, animateUserMarkerTo, upcomingManeuverType, upcomingManeuverModifier, distanceToManeuver]);

  // ── Destination marker ────────────────────────────────────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;

    if (!destination) {
      destMarkerRef.current?.remove();
      destMarkerRef.current = null;
      return;
    }

    const el = buildMarkerEl(WAYPOINT_COLORS.final_destination, WAYPOINT_ICONS.final_destination);
    if (destMarkerRef.current) {
      destMarkerRef.current
        .setLngLat([destination.lng, destination.lat])
        .getElement().innerHTML = el.innerHTML;
    } else {
      destMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([destination.lng, destination.lat])
        .addTo(m);
    }

    const ul = userLocationRef.current;
    if (!showRoute && ul) {
      const bounds = new mapboxgl.LngLatBounds()
        .extend([ul[1], ul[0]])
        .extend([destination.lng, destination.lat]);
      m.fitBounds(bounds, { padding: 80, maxZoom: 15, duration: 600 });
    }
  }, [destination, mapReady, showRoute]);

  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    meetingMarkerRef.current?.remove();
    meetingMarkerRef.current = null;
    if (!meetingPoint) return;

    const el = document.createElement('div');
    el.className = 'flex flex-col items-center pointer-events-none';
    el.innerHTML = `
      <div style="background:hsl(280,70%,55%);color:white;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.4);white-space:nowrap;margin-bottom:4px">Punto de encuentro</div>
      <div style="width:22px;height:22px;border-radius:50%;background:hsl(280,70%,55%);border:3px solid white;box-shadow:0 0 0 6px hsla(280,70%,55%,.35)"></div>`;
    meetingMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: 'bottom' })
      .setLngLat([meetingPoint.lng, meetingPoint.lat])
      .addTo(m);
  }, [meetingPoint, mapReady, styleRetryTick]);

  // ── Route line (real Mapbox geometry, cualquier perfil) ────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    if (!m.isStyleLoaded()) {
      // El estilo puede estar recargándose justo cuando llega una ruta
      // nueva (p. ej. tras un cambio de modo) — antes esto se abandonaba
      // en silencio y la ruta se quedaba sin dibujar hasta el próximo
      // recálculo, que puede tardar hasta 18s o no llegar. En vez de eso,
      // se reintenta en cuanto el estilo termine de cargar.
      m.once('idle', () => { setStyleRetryTick(t => t + 1); });
      return;
    }

    const removeRouteLayers = () => {
      if (m.getLayer(LYR_ROUTE_RADAR_TRAMO_WARN)) m.removeLayer(LYR_ROUTE_RADAR_TRAMO_WARN);
      if (m.getLayer(LYR_ROUTE_BEFORE_STOP)) m.removeLayer(LYR_ROUTE_BEFORE_STOP);
      if (m.getLayer(LYR_ROUTE)) m.removeLayer(LYR_ROUTE);
      if (m.getLayer(LYR_ROUTE_TRAFFIC)) m.removeLayer(LYR_ROUTE_TRAFFIC);
      if (m.getSource(SRC_ROUTE)) m.removeSource(SRC_ROUTE);
    };

    if (!showRoute) {
      removeRouteLayers();
      return;
    }
    // 2 puntos ya son una línea válida (un tramo recto, típico en rutas a
    // pie cortas) — antes se exigían más de 2 y esas rutas simples
    // desaparecían sin ningún error visible.
    if (!route || route.coordinates.length < 2) {
      // Si había una ruta dibujada de antes y la nueva falla, se quita en
      // vez de dejar la línea vieja (ya no válida) pegada en el mapa.
      removeRouteLayers();
      return;
    }

    // Mientras se navega de verdad, recorta lo ya recorrido — antes la
    // línea se quedaba fija desde el origen aunque ya se hubiera avanzado
    // la mitad del trayecto, sin "borrarse" como en cualquier app de
    // navegación normal.
    const { coordinates: visibleCoordinates, congestion: visibleCongestion } =
      isNavigating && rawUserLocation
        ? remainingRouteFrom(rawUserLocation, route.coordinates, route.congestion)
        : { coordinates: route.coordinates, congestion: route.congestion };

    // Morado hasta la parada añadida desde el buscador, azul después.
    const splitIndex = purpleUntilStop ? nearestCoordIndex(visibleCoordinates, purpleUntilStop) : null;

    // Tramos de la ruta a pintar de rojo en vez de azul: SOLO el recorrido
    // completo (de principio a fin) de un radar de tramo — un radar fijo es
    // un punto, no un tramo, así que no colorea la ruta (se avisa igual por
    // voz/pantalla y con su propio marcador, solo no se pinta la carretera).
    // Un radar que no está en esta ruta (distanceAlongRoute null) no pinta
    // nada.
    const warnRanges: RouteWarnRange[] = [];
    for (const alert of visibleRoadAlerts) {
      if (alert.kind !== 'radar_tramo') continue;
      const alongRoute = distanceAlongRoute([alert.lat, alert.lng], visibleCoordinates);
      if (alongRoute == null) continue;
      const [startM, endM] = [alongRoute, alongRoute + (alert.lengthKm ?? 0) * 1000];
      const idxRange = routeIndexRangeForDistance(visibleCoordinates, startM, endM);
      if (idxRange) warnRanges.push({ range: idxRange, kind: alert.kind });
    }

    const data = toRouteGeoJSON(visibleCoordinates, visibleCongestion, splitIndex, warnRanges);
    try {
      const src = m.getSource(SRC_ROUTE) as mapboxgl.GeoJSONSource | undefined;
      if (src) {
        src.setData(data);
      } else {
        m.addSource(SRC_ROUTE, { type: 'geojson', data });
        // Borde de tráfico debajo: verde = mucho tráfico fluyendo, rojo = retención.
        m.addLayer({
          id: LYR_ROUTE_TRAFFIC,
          type: 'line',
          source: SRC_ROUTE,
          filter: TRAFFIC_BORDER_FILTER,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': TRAFFIC_BORDER_COLOR_EXPR,
            'line-width': 10,
            'line-opacity': 0.9,
          },
        });
        // Azul (después de la parada) debajo y morado (hasta la parada) encima:
        // donde la ruta vuelve por la misma calle, gana el morado.
        m.addLayer({
          id: LYR_ROUTE,
          type: 'line',
          source: SRC_ROUTE,
          filter: ['==', ['get', 'phase'], 'after'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ROUTE_COLOR,
            'line-width': 6,
            'line-opacity': 0.95,
          },
        });
        m.addLayer({
          id: LYR_ROUTE_BEFORE_STOP,
          type: 'line',
          source: SRC_ROUTE,
          filter: ['==', ['get', 'phase'], 'before'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ROUTE_BEFORE_STOP_COLOR,
            'line-width': 6,
            'line-opacity': 0.95,
          },
        });
        // Encima de todo: el recorrido de un radar de tramo, en rojo — así
        // se nota en la propia carretera, no solo en un marcador o un
        // toast. Un radar fijo no pinta nada aquí (es un punto, no un
        // tramo); sigue teniendo su propio marcador y aviso de voz/pantalla.
        m.addLayer({
          id: LYR_ROUTE_RADAR_TRAMO_WARN,
          type: 'line',
          source: SRC_ROUTE,
          filter: ['==', ['get', 'warn'], 'radar_tramo'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': RADAR_POINT_COLOR,
            'line-width': 6,
            'line-opacity': 0.95,
          },
        });
      }
    } catch (err) {
      // No se deja morir en silencio: si Mapbox rechaza el source/layer
      // (p. ej. un ID que quedó a medias de un ciclo anterior), se limpia
      // y se deja constancia en consola para poder diagnosticarlo.
      console.error('MapView: fallo al dibujar la ruta', err);
      removeRouteLayers();
    }
  }, [route, showRoute, mapReady, styleRetryTick, purpleUntilStop, isNavigating, rawUserLocation, visibleRoadAlerts]);

  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    const refreshLabels = () => updateMarkerLabelVisibility();
    m.on('moveend', refreshLabels);
    m.on('zoomend', refreshLabels);
    return () => {
      m.off('moveend', refreshLabels);
      m.off('zoomend', refreshLabels);
    };
  }, [mapReady, updateMarkerLabelVisibility]);

  // ── Waypoint markers (active trip) ────────────────────────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;

    waypointMarkersRef.current.forEach(mk => mk.remove());
    waypointMarkersRef.current = [];

    if (!waypointMarkers?.length) return;

    for (const wp of waypointMarkers) {
      const color = WAYPOINT_COLORS[wp.type] || ROUTE_COLOR;
      const iconPath = WAYPOINT_ICONS[wp.type] || WAYPOINT_ICONS.pickup;
      // El nombre real (p. ej. el pasajero de esa parada) tiene prioridad
      // sobre la etiqueta genérica — con varios pasajeros a la vez, todas
      // las recogidas mostraban el mismo "Parada 1 — Recogida" y no se
      // podían distinguir entre sí en el mapa.
      const label = wp.name || WAYPOINT_LABELS[wp.type];
      const el = buildMarkerEl(color, iconPath, label);
      const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([wp.lng, wp.lat])
        .addTo(m);
      waypointMarkersRef.current.push(marker);
    }

    requestAnimationFrame(updateMarkerLabelVisibility);

    // Auto-fit SOLO cuando hay varias paradas que mostrar a la vez
    // (recogida + destino). Con un único punto (solo destino elegido)
    // seguimos centrados en el usuario sin alejar ni pausar el seguimiento.
    if (waypointMarkers.length > 1) {
      const bounds = new mapboxgl.LngLatBounds();
      const ul = userLocationRef.current;
      if (ul) bounds.extend([ul[1], ul[0]]);
      waypointMarkers.forEach(wp => bounds.extend([wp.lng, wp.lat]));
      if (!bounds.isEmpty()) {
        m.fitBounds(bounds, {
          padding: { top: 120, bottom: 250, left: 40, right: 40 },
          maxZoom: 14,
          duration: 1000,
        });
        // Temporarily stop following to show user + waypoints together, then
        // automatically resume continuous following once the animation is done.
        reportFollowing(false);
        if (resumeFollowTimerRef.current !== null) {
          window.clearTimeout(resumeFollowTimerRef.current);
        }
        resumeFollowTimerRef.current = window.setTimeout(() => {
          reportFollowing(true);
          resumeFollowTimerRef.current = null;
        }, 2500);
      }
    }
  }, [waypointMarkers, mapReady, updateMarkerLabelVisibility, reportFollowing]);

  // ── Avisos de carretera (radar, policía, accidente...) ────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    // DEBUG TEMPORAL — cuánto tarda esto en sí (aparte del propio fetch),
    // parte de la misma investigación de arriba.
    const markerEffectStartedAt = performance.now();
    if (!m.isStyleLoaded()) {
      // Mismo motivo que el efecto de la ruta: si el estilo se está
      // recargando justo ahora (p. ej. al cambiar de tipo de mapa), antes
      // esto se quedaba sin reintentarlo nunca — las zonas de radar
      // desaparecían para siempre hasta que cambiara algún otro dato.
      m.once('idle', () => { setStyleRetryTick((t) => t + 1); });
      return;
    }

    // Por defecto (showAllRadars=false) solo se DIBUJAN los radares
    // cercanos a ti o en la ruta seleccionada — el resto de tipos de
    // aviso (policía, obras...) se siguen enseñando siempre, y los avisos
    // de voz/pantalla (fuera de este efecto) usan la lista completa sin
    // filtrar, así que avisan igual aunque el marcador no se vea.
    // Poblado/ciudad: solo los de verdad cerca (500m) — autovía/autopista:
    // mismo radio que el propio aviso (2km), para que el marcador aparezca
    // justo cuando empieza a avisarse, ni antes ni después. El tipo de vía
    // se saca del límite real de la vía (dato de Mapbox, ver
    // currentRoadLimitKmhRef), no de lo rápido que vayas tú.
    const nearbyRadiusM =
      currentRoadLimitKmhRef.current != null && currentRoadLimitKmhRef.current >= HIGHWAY_MIN_LIMIT_KMH
        ? ROAD_ALERT_WARN_DISTANCE_M.radar
        : RADAR_NEARBY_RADIUS_POBLADO_M;

    // Progreso actual en la ruta (si hay una activa) — para que un radar
    // "en la ruta" (dentro de RADAR_ON_ROUTE_RADIUS_M de perpendicular)
    // pero a kilómetros de donde estás AHORA no se cuele por ese camino
    // saltándose el radio de cercanía (500m en poblado). Mismo tope ancho
    // que el propio chequeo de "en ruta", no el estrecho de enganchar GPS.
    const nowAlongRoute =
      showRoute && route && route.coordinates.length >= 2 && markerLocation
        ? distanceAlongRoute(markerLocation, route.coordinates, RADAR_ON_ROUTE_RADIUS_M)
        : null;

    const radarsToRender = showAllRadars
      ? visibleRoadAlerts
      : visibleRoadAlerts.filter((alert) => {
          if (alert.kind !== 'radar' && alert.kind !== 'radar_tramo') return true;
          if (markerLocation && approxMetersBetween(markerLocation, [alert.lat, alert.lng]) <= nearbyRadiusM) {
            return true;
          }
          if (showRoute && route && route.coordinates.length >= 2) {
            const d = distanceToRoute([alert.lat, alert.lng], route.coordinates);
            if (d != null && d <= RADAR_ON_ROUTE_RADIUS_M) {
              if (nowAlongRoute == null) return true;
              const alertAlongRoute = distanceAlongRoute([alert.lat, alert.lng], route.coordinates, RADAR_ON_ROUTE_RADIUS_M);
              if (alertAlongRoute == null) return true;
              const aheadM = alertAlongRoute - nowAlongRoute;
              if (aheadM >= -RADAR_ON_ROUTE_RADIUS_M && aheadM <= nearbyRadiusM) return true;
            }
          }
          return false;
        });

    // Los radares "de base" (OpenStreetMap, sin fila en road_alerts, sin
    // nada que confirmar/descartar) van aparte, a una capa GeoJSON propia
    // (abajo) en vez de a un Marker de Mapbox por unidad: con el toggle
    // "todos los radares" activado y el zoom alejado puede haber cientos a
    // la vez, y recrear cientos de elementos DOM (con su Popup) CADA VEZ
    // que cambia algo aquí se notaba muchísimo ("siguen tardando en
    // aparecer" al alejar el zoom) — una capa de círculos en GPU no tiene
    // ese coste por punto, así que reaccionar a cientos o a pocos da
    // exactamente igual. Los reportados desde la app (sí confirmables,
    // normalmente muchos menos) siguen como Marker de toda la vida.
    const officialToRender = radarsToRender.filter((a) => a.isOfficial);
    const reportedToRender = radarsToRender.filter((a) => !a.isOfficial);

    const officialData: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: officialToRender.map((alert) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [alert.lng, alert.lat] },
        properties: {},
      })),
    };
    const officialSrc = m.getSource(SRC_OFFICIAL_RADARS) as mapboxgl.GeoJSONSource | undefined;
    if (officialSrc) {
      officialSrc.setData(officialData);
    } else {
      m.addSource(SRC_OFFICIAL_RADARS, { type: 'geojson', data: officialData });
      m.addLayer({
        id: LYR_OFFICIAL_RADARS,
        type: 'circle',
        source: SRC_OFFICIAL_RADARS,
        paint: {
          'circle-radius': 7,
          'circle-color': RADAR_POINT_COLOR,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });
      m.on('click', LYR_OFFICIAL_RADARS, (e) => {
        const feature = e.features?.[0];
        if (!feature || feature.geometry.type !== 'Point') return;
        const popupEl = document.createElement('div');
        popupEl.style.cssText = 'display:flex;flex-direction:column;gap:6px;min-width:150px;';
        const title = document.createElement('p');
        title.style.cssText = 'font-size:12px;font-weight:600;color:#111;margin:0;';
        title.textContent = ROAD_ALERT_LABEL.radar;
        const sourceNote = document.createElement('p');
        sourceNote.textContent = 'Radar fijo ya existente (datos de OpenStreetMap)';
        sourceNote.style.cssText = 'font-size:11px;color:#555;margin:0;';
        popupEl.appendChild(title);
        popupEl.appendChild(sourceNote);
        new mapboxgl.Popup({ offset: 14, closeButton: true })
          .setLngLat(feature.geometry.coordinates as [number, number])
          .setDOMContent(popupEl)
          .addTo(m);
      });
      m.on('mouseenter', LYR_OFFICIAL_RADARS, () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', LYR_OFFICIAL_RADARS, () => { m.getCanvas().style.cursor = ''; });
    }

    roadAlertMarkersRef.current.forEach(mk => mk.remove());
    roadAlertMarkersRef.current = [];

    for (const alert of reportedToRender) {
      // El radar de tramo necesita decir cuánto dura el control — el resto
      // de tipos no llevan ningún dato extra en la etiqueta. Un radar
      // reportado que todavía no ha llegado a las confirmaciones que hacen
      // falta solo lo ve quien lo puso — se le avisa de que sigue pendiente.
      const pending = alert.isMine && alert.confirmations < RADAR_TRUST_CONFIRMATIONS
        && (alert.kind === 'radar' || alert.kind === 'radar_tramo');
      const label =
        (alert.kind === 'radar_tramo' && alert.lengthKm
          ? `${ROAD_ALERT_LABEL[alert.kind]} · ${alert.lengthKm}km`
          : ROAD_ALERT_LABEL[alert.kind]) + (pending ? ' (pendiente de confirmar)' : '');
      const el = alert.kind === 'radar' || alert.kind === 'radar_tramo'
        ? buildRadarMarkerEl(alert.kind === 'radar_tramo', label)
        : buildRoadAlertMarkerEl(label);

      const popupEl = document.createElement('div');
      popupEl.style.cssText = 'display:flex;flex-direction:column;gap:6px;min-width:150px;';
      const title = document.createElement('p');
      title.style.cssText = 'font-size:12px;font-weight:600;color:#111;margin:0;';
      title.textContent = `${label} — ¿sigue ahí?`;
      popupEl.appendChild(title);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;';
      const yesBtn = document.createElement('button');
      yesBtn.textContent = 'Sigue ahí';
      yesBtn.style.cssText = 'flex:1;font-size:11px;padding:4px 8px;border-radius:8px;background:#16a34a;color:white;border:none;';
      yesBtn.onclick = () => onConfirmRoadAlert?.(alert, true);
      const noBtn = document.createElement('button');
      noBtn.textContent = 'Ya no está';
      noBtn.style.cssText = 'flex:1;font-size:11px;padding:4px 8px;border-radius:8px;background:#dc2626;color:white;border:none;';
      noBtn.onclick = () => onConfirmRoadAlert?.(alert, false);
      row.appendChild(yesBtn);
      row.appendChild(noBtn);
      popupEl.appendChild(row);

      const popup = new mapboxgl.Popup({ offset: 20, closeButton: true }).setDOMContent(popupEl);

      const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([alert.lng, alert.lat])
        .setPopup(popup)
        .addTo(m);
      roadAlertMarkersRef.current.push(marker);
    }
    // DEBUG TEMPORAL — ver aquí mismo (overlay) si el tiempo se va en
    // pintar esto (oficiales + reportados + capa GeoJSON) o en el fetch.
    setMarkerEffectMs(Math.round(performance.now() - markerEffectStartedAt));
    requestAnimationFrame(updateMarkerLabelVisibility);
  }, [visibleRoadAlerts, mapReady, onConfirmRoadAlert, updateMarkerLabelVisibility, styleRetryTick, showAllRadars, markerLocation, showRoute, route]);

  // ── Google-Maps-like 3D camera when navigating ────────────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    if (isNavigating) {
      // Dynamic camera: the faster you go, the further ahead you see.
      const { zoom, pitch } = TIER_CAMERA[speedTier];
      map.current.easeTo({ pitch, zoom, duration: 900 });
    } else {
      map.current.easeTo({ pitch: 0, zoom: 13, duration: 600 });
    }
  }, [isNavigating, mapReady, speedTier]);

  // ── Preview waypoints (before accepting match) — real road route ──────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    if (!m.isStyleLoaded()) {
      m.once('idle', () => { setStyleRetryTick((t) => t + 1); });
      return;
    }

    previewMarkersRef.current.forEach(mk => mk.remove());
    previewMarkersRef.current = [];
    if (m.getLayer(LYR_PREVIEW)) m.removeLayer(LYR_PREVIEW);
    if (m.getSource(SRC_PREVIEW)) m.removeSource(SRC_PREVIEW);

    if (!previewWaypoints?.length) return;

    for (const wp of previewWaypoints) {
      const color = WAYPOINT_COLORS[wp.type] || ROUTE_COLOR;
      const iconPath = WAYPOINT_ICONS[wp.type] || WAYPOINT_ICONS.pickup;
      const label = wp.name || WAYPOINT_LABELS[wp.type];
      const el = buildMarkerEl(color, iconPath, label, true);
      const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([wp.lng, wp.lat])
        .addTo(m);
      previewMarkersRef.current.push(marker);
    }

    requestAnimationFrame(updateMarkerLabelVisibility);

    const ul = userLocationRef.current;
    if (ul && previewWaypoints.length >= 2) {
      const pickup = previewWaypoints[0];
      const dropoff = previewWaypoints[1];
      const points = [
        `${ul[1]},${ul[0]}`,
        `${pickup.lng},${pickup.lat}`,
        `${dropoff.lng},${dropoff.lat}`,
      ].join(';');

      fetch(
        `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${points}` +
          `?geometries=geojson&overview=simplified&access_token=${MAPBOX_TOKEN}`,
      )
        .then(r => r.json())
        .then(data => {
          if (!data.routes?.length || !map.current) return;
          const mm = map.current;
          if (!mm.isStyleLoaded()) return;
          const geojson: GeoJSON.Feature<GeoJSON.LineString> = {
            type: 'Feature',
            properties: {},
            geometry: data.routes[0].geometry,
          };
          const src = mm.getSource(SRC_PREVIEW) as mapboxgl.GeoJSONSource | undefined;
          if (src) {
            src.setData(geojson);
          } else {
            mm.addSource(SRC_PREVIEW, { type: 'geojson', data: geojson });
            mm.addLayer({
              id: LYR_PREVIEW,
              type: 'line',
              source: SRC_PREVIEW,
              paint: {
                'line-color': 'hsl(24, 95%, 53%)',
                'line-width': 4,
                'line-opacity': 0.75,
                'line-dasharray': [2, 2],
              },
            });
          }
        })
        .catch(() => {});

      const bounds = new mapboxgl.LngLatBounds();
      bounds.extend([ul[1], ul[0]]);
      bounds.extend([pickup.lng, pickup.lat]);
      bounds.extend([dropoff.lng, dropoff.lat]);
      m.fitBounds(bounds, { padding: 80, maxZoom: 13, duration: 800 });
      // Temporarily stop following to show user + preview route, then
      // automatically resume continuous following once the animation is done.
      reportFollowing(false);
      if (resumeFollowTimerRef.current !== null) {
        window.clearTimeout(resumeFollowTimerRef.current);
      }
      resumeFollowTimerRef.current = window.setTimeout(() => {
        reportFollowing(true);
        resumeFollowTimerRef.current = null;
      }, 2500);
    }
  }, [previewWaypoints, mapReady, updateMarkerLabelVisibility, reportFollowing, styleRetryTick]);

  // ── Driver marker (passenger view) ────────────────────────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;

    if (!showDriverMarker || !driverLocation) {
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      return;
    }

    const lngLat: [number, number] = [driverLocation.longitude, driverLocation.latitude];
    if (!driverMarkerRef.current) {
      driverMarkerRef.current = new mapboxgl.Marker({ element: buildDriverMarkerEl(), anchor: 'center' })
        .setLngLat(lngLat)
        .setPopup(new mapboxgl.Popup({ offset: 24 }).setText('Conductor en camino'))
        .addTo(m);

      // Al asignarte un conductor, lo primero es centrar en TU ubicación —
      // no unos bounds que incluyan también al conductor, que puede
      // arrancar a 2km y forzaba un zoom muy alejado nada más aparecer.
      // Antes además
      // esto se repetía en CADA actualización de posición (cada segundo,
      // con un conductor simulado moviéndose), así que la cámara no paraba
      // de recentrarse sola y no dejaba mover el mapa a mano. Ahora se
      // centra una sola vez, al aparecer, y luego queda libre: puedes
      // arrastrar el mapa para seguir por dónde viene sin que se resetee.
      const ul = userLocationRef.current;
      if (ul) {
        reportFollowing(true);
        m.easeTo({ center: [ul[1], ul[0]], zoom: Math.max(m.getZoom(), 15), duration: 600 });
      }
    } else {
      driverMarkerRef.current.setLngLat(lngLat);
    }
  }, [driverLocation, driverLocationHistory, showDriverMarker, mapReady, reportFollowing]);

  // ── Coches de "viaje en grupo" ──────────────────────────────────────────
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    const current = groupPeerMarkersRef.current;
    const seenTripIds = new Set(groupPeers.map((p) => p.tripId));

    // Quita a quien ya no esté en la lista (se fue del grupo, o perdimos su
    // posición al dejar de ser miembros nosotros mismos).
    for (const [tripId, markers] of current.entries()) {
      if (!seenTripIds.has(tripId)) {
        markers.car.remove();
        markers.stop?.remove();
        current.delete(tripId);
      }
    }

    for (const peer of groupPeers) {
      const stopPoint = peer.nextStop ?? peer.destination;
      const stopLabel = peer.nextStop ? peer.nextStop.name : peer.destination ? `Destino: ${peer.destination.name}` : undefined;
      let markers = current.get(peer.tripId);

      if (peer.position) {
        if (!markers) {
          markers = { car: new mapboxgl.Marker({ element: buildGroupPeerCarMarkerEl(), anchor: 'center' }).setLngLat([peer.position.lng, peer.position.lat]).addTo(m), stop: null };
          current.set(peer.tripId, markers);
        } else {
          markers.car.setLngLat([peer.position.lng, peer.position.lat]);
        }
      }

      if (stopPoint) {
        if (markers?.stop) {
          markers.stop.setLngLat([stopPoint.lng, stopPoint.lat]);
        } else if (markers) {
          markers.stop = new mapboxgl.Marker({ element: buildGroupPeerStopMarkerEl(stopLabel), anchor: 'bottom' })
            .setLngLat([stopPoint.lng, stopPoint.lat])
            .addTo(m);
        }
      } else if (markers?.stop) {
        markers.stop.remove();
        markers.stop = null;
      }
    }
  }, [groupPeers, mapReady]);

  // ── Ruta real del conductor hacia el punto de recogida (vista pasajero) ────
  const lastDriverRouteFetchRef = useRef<[number, number] | null>(null);
  useEffect(() => {
    if (!map.current || !mapReady) return;
    const m = map.current;
    // Igual que los demás efectos que dibujan algo propio: si el estilo se
    // está recargando (p. ej. al cambiar de tipo de mapa), tocar capas
    // ahora mismo puede fallar — se reintenta en cuanto termine.
    if (!m.isStyleLoaded()) {
      m.once('idle', () => { setStyleRetryTick((t) => t + 1); });
      return;
    }

    const removeDriverRouteLayer = () => {
      if (m.getLayer(LYR_DRIVER_ROUTE)) m.removeLayer(LYR_DRIVER_ROUTE);
      if (m.getSource(SRC_DRIVER_ROUTE)) m.removeSource(SRC_DRIVER_ROUTE);
      lastDriverRouteFetchRef.current = null;
    };

    if (!showDriverMarker || !driverLocation || !driverPickupPoint) {
      removeDriverRouteLayer();
      return;
    }

    const from: [number, number] = [driverLocation.latitude, driverLocation.longitude];
    const last = lastDriverRouteFetchRef.current;
    // Si ya existe la capa, un movimiento pequeño no merece recalcular la
    // ruta otra vez — pero si la capa no está (p. ej. la acaba de borrar un
    // cambio de estilo de mapa), hay que pedirla de nuevo aunque el
    // conductor no se haya movido nada.
    if (last && m.getSource(SRC_DRIVER_ROUTE)) {
      const movedM = Math.sqrt((from[0] - last[0]) ** 2 + (from[1] - last[1]) ** 2) * 111_320;
      if (movedM < DRIVER_ROUTE_REFETCH_METERS) return;
    }
    lastDriverRouteFetchRef.current = from;

    const coords = `${from[1]},${from[0]};${driverPickupPoint.lng},${driverPickupPoint.lat}`;
    fetch(`https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}?geometries=geojson&overview=simplified&access_token=${MAPBOX_TOKEN}`)
      .then((res) => res.json())
      .then((data) => {
        if (!data?.routes?.length || !map.current) return;
        const geojson: GeoJSON.Feature<GeoJSON.LineString> = {
          type: 'Feature',
          properties: {},
          geometry: data.routes[0].geometry,
        };
        const mm = map.current;
        const src = mm.getSource(SRC_DRIVER_ROUTE) as mapboxgl.GeoJSONSource | undefined;
        if (src) {
          src.setData(geojson);
        } else {
          mm.addSource(SRC_DRIVER_ROUTE, { type: 'geojson', data: geojson });
          mm.addLayer({
            id: LYR_DRIVER_ROUTE,
            type: 'line',
            source: SRC_DRIVER_ROUTE,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': DRIVER_ROUTE_COLOR,
              'line-width': 4,
              'line-opacity': 0.8,
              'line-dasharray': [2, 2],
            },
          });
        }
      })
      .catch(() => {});
  }, [driverLocation, driverPickupPoint, showDriverMarker, mapReady, styleRetryTick]);

  // ── Expose map controls to window for the bottom-bar zoom buttons ─────────
  useEffect(() => {
    (window as any).__mapCenterOnUser = centerOnUser;
    (window as any).__mapZoomIn = zoomIn;
    (window as any).__mapZoomOut = zoomOut;
    // Para el botón "Reintentar" del aviso de GPS — fuerza un reintento
    // inmediato en vez de esperar a los 4s del reintento automático.
    (window as any).__mapRetryGps = () => setGpsRetryTick((t) => t + 1);
    return () => {
      delete (window as any).__mapCenterOnUser;
      delete (window as any).__mapZoomIn;
      delete (window as any).__mapZoomOut;
      delete (window as any).__mapRetryGps;
    };
  }, [centerOnUser, zoomIn, zoomOut]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-background">
      {/* Map canvas — fully interactive */}
      <div ref={mapContainer} className="absolute inset-0 z-0" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
      {/* Decorative gradient — non-interactive */}
      <div className="absolute inset-0 pointer-events-none z-10 bg-gradient-to-t from-background/60 via-transparent to-background/40" />
      {/* DEBUG TEMPORAL — investigando "los radares siguen tardando, ahora
          más que antes": cuántas consultas dispara un solo gesto de zoom y
          cuánto tarda cada una, visible sin necesitar el Safari Inspector.
          Quitar junto con el resto de DEBUG TEMPORAL de useOfficialRadars. */}
      <div className="absolute left-2 z-30 pointer-events-none rounded-md bg-black/70 px-2 py-1 text-[10px] font-mono text-white"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 0.25rem)' }}>
        DEBUG radares: total={officialRadars.length} fetches={officialRadarsDebug.fetchCount}{' '}
        última={officialRadarsDebug.lastFetchMs ?? '—'}ms filas={officialRadarsDebug.lastFetchRows ?? '—'}{' '}
        {officialRadarsDebug.fetching ? '(pidiendo…)' : ''} pintado={markerEffectMs ?? '—'}ms
      </div>
      {/* Children (overlays) — wrapper non-interactive; children opt-in via pointer-events-auto */}
      <div className="absolute inset-0 z-20 pointer-events-none">
        {children}
      </div>
    </div>
  );
};

export default MapView;
