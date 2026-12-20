import { App as CapacitorApp } from "@capacitor/app";
import { haversineMeters } from "@/lib/geo";
import { computeBearing, approxMetersBetween, distanceAlongRoute } from "@/lib/mapGeo";
import { useErrandStops } from "@/hooks/useErrandStops";
import { useDriverSettings } from "@/hooks/useDriverSettings";
import { useVoiceSettings } from "@/hooks/useVoiceSettings";
import { useRecurringTripReminder, hasTripStarted } from "@/hooks/useRecurringTripReminder";
import { useScheduledTripReminder, hasScheduledTripStarted } from "@/hooks/useScheduledTripReminder";
import { useRecurringTrips } from "@/hooks/useRecurringTrips";
import { useScheduledTrips } from "@/hooks/useScheduledTrips";
import { useMyScheduledBookings } from "@/hooks/useMyScheduledBookings";
import { useSavedPlaces, type SavedPlaceKind } from "@/hooks/useSavedPlaces";
import SavedPlacesSheet from "@/components/SavedPlacesSheet";
import JoinTripSheet from "@/components/JoinTripSheet";
import GroupTripSheet from "@/components/GroupTripSheet";
import SpotifyJamSheet from "@/components/SpotifyJamSheet";
import RecurringTripsSheet from "@/components/RecurringTripsSheet";
import GpsStatusBanner from "@/components/GpsStatusBanner";
import { type SpeedInfo } from "@/components/SpeedometerBadge";
import { useProfile } from "@/hooks/useProfile";
import { submitDocumentForVerification } from "@/lib/documentVerification";
import type { GpsStatus } from "@/components/MapView";
import { OVERLAY_BOTTOM_PX, overlayBottom, overlayTop } from "@/lib/overlayLayout";
import { buildPassengerStopPills } from "@/lib/passengerStopPills";
import type { PassengerStopPill } from "@/components/StopConfirmButtons";
import { useState, useCallback, useMemo, useEffect, useRef, lazy, Suspense } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { X, Search, Loader2, CalendarClock, Locate } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { getManeuverIcon } from "@/lib/maneuverIcons";
import { useVoiceGuidance } from "@/hooks/useVoiceGuidance";
import { useRoadAlerts, type RoadAlert } from "@/hooks/useRoadAlerts";
import type { OfficialRadarsStatus } from "@/hooks/useOfficialRadars";
import { ROAD_ALERT_LABEL, ROAD_ALERT_WARN_DISTANCE_M } from "@/lib/roadAlerts";
import { useToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";

// ── UI Components ──────────────────────────────────────────────────────────────
// Mapbox GL is heavy — load it lazily so the rest of the UI paints immediately.
import { ErrorBoundary } from "@/components/ErrorBoundary";
const MapView = lazy(() => import("@/components/MapView"));
const DestinationPreview = lazy(() => import("@/components/DestinationPreview"));
import NavTopBar from "@/components/NavTopBar";
import NavigationOverlays from "@/components/NavigationOverlays";
import BottomActionBar from "@/components/BottomActionBar";
import NavigationSearch from "@/components/NavigationSearch";
import type { PreviewPlace } from "@/components/DestinationPreview";
import DriverSettingsSheet from "@/components/DriverSettingsSheet";
import PassengerSettingsSheet, { type PassengerSettingsData } from "@/components/PassengerSettingsSheet";
import { supabase } from "@/integrations/supabase/client";
import { playNewPassengerAlert } from "@/lib/alertSound";
import MatchPopup from "@/components/MatchPopup";
import SettingsMenu from "@/components/SettingsMenu";
import ProfileSection from "@/components/ProfileSection";
import TripHistory from "@/components/TripHistory";
import SecuritySection from "@/components/SecuritySection";
import WalletSection from "@/components/WalletSection";
import HelpSection from "@/components/HelpSection";
import ActiveTripView from "@/components/ActiveTripView";
import StopConfirmButtons from "@/components/StopConfirmButtons";
import RatingModal from "@/components/RatingModal";
import VehicleManager from "@/components/VehicleManager";
import OnboardingTour from "@/components/OnboardingTour";

// ── Hooks ─────────────────────────────────────────────────────────────────────
import { useDriverTracking } from "@/hooks/useDriverTracking";
import { useSimulatedDriverPosition } from "@/hooks/useSimulatedDriverPosition";
import { useWakeLock } from "@/hooks/useWakeLock";
import { useWaypoints, type Waypoint, type TripLeg } from "@/hooks/useWaypoints";
import type { SimulatedPassenger, PassengerReceipt } from "@/hooks/usePassengerSimulation";
import type { Json } from "@/integrations/supabase/types";
import { useIncomingRealRequests } from "@/hooks/useIncomingRealRequests";
import { useDriverPresence } from "@/hooks/useDriverPresence";
import { useRealDriverSearch, REAL_SEARCH_RADIUS_KM } from "@/hooks/useRealDriverSearch";
import { useJoinedTripWatcher } from "@/hooks/useJoinedTripWatcher";
import { useGroupTripPeers } from "@/hooks/useGroupTripPeers";
// useNavigationSimulation removed: real GPS only for MVP
import { useTripLifecycle } from "@/hooks/useTripLifecycle";
import { useMultiPassengerTrip } from "@/hooks/useMultiPassengerTrip";
import { useNavigationState } from "@/hooks/useNavigationState";
import type { TravelMode } from "@/hooks/useRouting";
import { type MapStyleId, MAP_STYLE_LABELS } from "@/lib/mapboxConfig";
import { useUIModals } from "@/hooks/useUIModals";
import { useVehicles } from "@/hooks/useVehicles";
import { useDriverSimulation, type SimulatedDriver } from "@/hooks/useDriverSimulation";
import { useFuelPricesAlongRoute } from "@/hooks/useFuelPricesAlongRoute";
import { calculateCostPerKm } from "@/lib/vehiclePricing";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const NO_PENDING_KEYS: Set<string> = new Set();

/** Radio dentro del cual se considera que el conductor ha llegado a su
 *  destino final — mismo orden de magnitud que el umbral de "desviado de
 *  la ruta" que ya usa useRouting. */
const FINAL_ARRIVAL_RADIUS_M = 60;

// ─── Component ────────────────────────────────────────────────────────────────

const Index = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { profile, authEmail, isAuthenticated, emailConfirmed, phoneConfirmed, licenseApproved, driverTripCount, passengerTripCount } = useProfile();
  const isUserVerified = emailConfirmed && phoneConfirmed && licenseApproved;
  const handleLogout = useCallback(() => {
    void supabase.auth.signOut();
  }, []);

  // ── Driver mode & settings ──────────────────────────────────────────────────
  const [isDriverMode, setIsDriverMode] = useState(false);
  const [driverSettings, setDriverSettings] = useDriverSettings();
  const [voiceSettings, setVoiceSettings] = useVoiceSettings();
  // id de la fila `trips` de esta sesión de conducción, creada en cuanto te
  // pones online (no al aceptar al primer pasajero) — para que un pasajero
  // real pueda descubrirte desde el minuto uno.
  const [driverOnlineTripId, setDriverOnlineTripId] = useState<string | null>(null);
  const [showRecurringTrips, setShowRecurringTrips] = useState(false);
  const [showSavedPlaces, setShowSavedPlaces] = useState(false);
  const [showJoinTrip, setShowJoinTrip] = useState(false);
  const [showMusicSheet, setShowMusicSheet] = useState(false);
  const [savedPlacesInitialKind, setSavedPlacesInitialKind] = useState<SavedPlaceKind | null>(null);
  /** Lo que el pasajero pidió al buscar conductor — antes se guardaba y no
   *  filtraba nada. */
  const [passengerPreferences, setPassengerPreferences] = useState({
    hasPet: false,
    needsChildSeat: false,
    genderPreference: "none" as "none" | "women" | "men",
  });
  // Por defecto se recoge en tu ubicación real, sin un punto de encuentro
  // inventado a 150m — ese desplazamiento no corresponde a ningún sitio real.
  // Quien prefiera caminar a un punto puede desactivarlo en sus ajustes.
  const [isDoorToDoor, setIsDoorToDoor] = useState(true);
  const [isPassengerMode, setIsPassengerMode] = useState(false);
  const [isGroupMode, setIsGroupMode] = useState(false);
  // Se recuerda entre aperturas de la app, como cualquier otra preferencia
  // — no tiene sentido que vuelva a "Estándar" cada vez que se abre.
  const [mapStyleId, setMapStyleId] = useState<MapStyleId>(
    () => (localStorage.getItem('vimatch_map_style') as MapStyleId | null) ?? 'standard',
  );
  const handleCycleMapStyle = useCallback(() => {
    const order: MapStyleId[] = ['standard', 'light', 'satellite', 'terrain'];
    setMapStyleId((prev) => {
      const next = order[(order.indexOf(prev) + 1) % order.length];
      localStorage.setItem('vimatch_map_style', next);
      toast({ title: `Mapa: ${MAP_STYLE_LABELS[next]}`, duration: 1500 });
      return next;
    });
  }, [toast]);
  // Por defecto solo se ven en el mapa los radares cercanos o en la ruta
  // seleccionada — activar "todos" se pide explícitamente cada vez (no se
  // recuerda saltado), porque es justo la explicación de qué cambia la
  // que el usuario pidió mostrar antes de encenderlo.
  const [showAllRadars, setShowAllRadars] = useState(false);
  const [showRadarsExplainer, setShowRadarsExplainer] = useState(false);
  const handleRadarsToggle = useCallback(() => {
    if (showAllRadars) {
      setShowAllRadars(false);
      return;
    }
    setShowRadarsExplainer(true);
  }, [showAllRadars]);
  const [showGroupSheet, setShowGroupSheet] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [groupCode, setGroupCode] = useState<string | null>(null);
  const [realUserLocation, setRealUserLocation] = useState<[number, number] | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>("searching");
  const [isFollowingMap, setIsFollowingMap] = useState(true);
  const [speedInfo, setSpeedInfo] = useState<SpeedInfo | null>(null);
  // Solo para colocar paradas personales: se lee la posición actual sin que
  // cada movimiento de GPS reordene la ruta entera.
  const userLocRef = useRef<[number, number] | null>(null);
  userLocRef.current = realUserLocation;
  /** true solo cuando el conductor, sin pasajeros ya a bordo/pendientes, ha
   *  llegado de verdad (por GPS) a su propio destino final — no se pone a
   *  true solo por haber bajado al último pasajero, que puede quedar a
   *  varios km todavía. */
  const [hasArrivedAtFinalDestination, setHasArrivedAtFinalDestination] = useState(false);
  /** Origen editable, viaje para otra persona y programación (PassengerSettingsSheet) */
  const [passengerTripSetup, setPassengerTripSetup] = useState<{
    originText: string;
    isForOther: boolean;
    otherPersonName: string;
    otherPersonPickup: string;
    scheduledAt: string | null;
  }>({ originText: "", isForOther: false, otherPersonName: "", otherPersonPickup: "", scheduledAt: null });
  /** Tick para reevaluar si ya llegó la hora del viaje programado */
  const [scheduleTick, setScheduleTick] = useState(0);
  const [showPreview, setShowPreview] = useState(false);
  /** Passenger the driver accepted — powers the real ActiveTripView data */
  const [acceptedPassenger, setAcceptedPassenger] = useState<SimulatedPassenger | null>(null);
  /** true desde que se acepta al primer pasajero de esta sesión de conducción
   *  hasta que se pulsa "Finalizar" — a diferencia de
   *  multiTrip.passengers.length > 0, sigue en true aunque ya se haya
   *  bajado al último, para que el botón de abajo pase a "Finalizar" en vez
   *  de volver al comportamiento antiguo de un solo pasajero. */
  const [isMultiPassengerTripActive, setIsMultiPassengerTripActive] = useState(false);
  /** TODOS los pasajeros aceptados en este viaje, acumulado — a diferencia
   *  de multiTrip.passengers, nunca se borra a uno al confirmar su bajada,
   *  para que RatingModal pueda valorarlos a todos aunque ya se hayan
   *  bajado del coche antes de pulsar "Finalizar". */
  const [tripPassengerHistory, setTripPassengerHistory] = useState<SimulatedPassenger[]>([]);
  /** Snapshot tomado justo antes de cerrar el viaje, para que RatingModal
   *  enseñe los datos reales (todos los pasajeros + lo ahorrado) en vez de
   *  placeholders — para entonces acceptedPassenger/driverSim.currentDriver/
   *  multiTrip.passengers ya están vacíos. */
  const [lastTripSummary, setLastTripSummary] = useState<{
    tripInfo: string;
    /** El trip_id real (fila `trips`), capturado ANTES de que
     *  handleTripEnd lo ponga a null — hace falta para poder guardar la
     *  valoración. null si nunca llegó a persistirse (todo simulado). */
    tripId: string | null;
    targets: { id: string; name: string; realUserId?: string }[];
    totalSaved: number;
    /** Un ticket por pasajero (desglose real), para el resumen de fin de
     *  viaje del conductor — vacío cuando quien termina el viaje es el
     *  pasajero (ahí no hay "varios pasajeros" que desglosar). RatingModal
     *  saca de aquí tanto los totales de pasajeros/comisión como lo que el
     *  conductor se queda de verdad — no hace falta pasárselos aparte. */
    receiptLines: { id: string; name: string; receipt: PassengerReceipt }[];
    /** Capturado aquí, no leído en vivo de trip.activeTripRole: para cuando
     *  se muestra el modal, handleTripEnd ya lo ha puesto a null. */
    viewerRole: "driver" | "passenger";
  } | null>(null);

  // ── Vehicles ────────────────────────────────────────────────────────────────
  const vehicles = useVehicles();
  const handleVehicleVerify = useCallback(async (id: string, photo: File) => {
    vehicles.applyVerificationResult(id, "needs_review");
    try {
      const result = await submitDocumentForVerification({ kind: "vehicle", file: photo, vehicleId: id });
      vehicles.applyVerificationResult(id, result.status);
      toast({
        title: result.status === "approved" ? "Vehículo verificado" : result.status === "rejected" ? "Verificación rechazada" : "En revisión manual",
        description: result.reason,
        duration: 4000,
      });
    } catch (err) {
      vehicles.applyVerificationResult(id, "rejected");
      toast({ title: "No se pudo verificar", description: err instanceof Error ? err.message : "Inténtalo de nuevo", duration: 4000 });
    }
  }, [vehicles, toast]);
  const driverSim = useDriverSimulation();
  const [showVehicleManager, setShowVehicleManager] = useState(false);
  const [vehicleSelectMode, setVehicleSelectMode] = useState<"manage" | "select">("manage");

  // ── Modal / section visibility ──────────────────────────────────────────────
  const modals = useUIModals();

  // Cualquiera puede ver el mapa sin cuenta; para publicar viaje o buscar uno
  // sí hace falta estar registrado (si no, el insert en Supabase fallaría en
  // silencio por RLS sin decir nunca por qué) Y tener puesto un nombre y
  // apellido de verdad — antes, si no lo habías editado nunca, se usaba la
  // parte del email antes de la @ como "nombre", y el otro usuario veía eso
  // en vez de tu correo entero, pero seguía siendo tu correo disfrazado.
  const requireAuthOrRedirect = useCallback(async () => {
    if (!isAuthenticated) {
      toast({
        title: "Inicia sesión para continuar",
        description: "Puedes mirar el mapa libremente, pero hace falta una cuenta para ser conductor o pasajero.",
        duration: 3000,
      });
      navigate("/auth");
      return false;
    }
    // Se lee directamente de Supabase, no del `profile` ya cargado en este
    // componente: ProfileSection tiene su propia copia del perfil (useProfile
    // no comparte estado entre instancias), así que justo después de guardar
    // el nombre ahí, esta copia todavía no se habría enterado y te seguiría
    // pidiendo un nombre que ya habías puesto.
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;

    // Sin al menos un contacto verificado (email o teléfono), no hay forma
    // de localizarte de verdad si pasa algo — antes esto era solo una
    // insignia informativa en el perfil, no bloqueaba nada.
    if (!userData.user?.email_confirmed_at && !userData.user?.phone_confirmed_at) {
      toast({
        title: "Verifica tu email o tu teléfono",
        description: "Para ser conductor o pasajero hace falta tener al menos un contacto verificado.",
        duration: 3500,
      });
      modals.openProfile();
      return false;
    }

    let fullName = profile?.fullName ?? null;
    if (userId) {
      const { data } = await supabase
        .from("profiles")
        .select("full_name, suspended_at, suspension_reason")
        .eq("id", userId)
        .maybeSingle();
      if (data) {
        fullName = data.full_name;
        // Cuenta suspendida (por valoración media baja cada semana, o a
        // mano por un admin tras revisar una denuncia) — antes no había
        // ningún mecanismo para apartar a alguien problemático, por mucho
        // que la comunidad lo valorara mal una y otra vez.
        if (data.suspended_at) {
          toast({
            title: "Tu cuenta está suspendida",
            description: data.suspension_reason || "Necesitas una revisión manual antes de poder usarla de nuevo.",
            variant: "destructive",
            duration: 5000,
          });
          return false;
        }
      }
    }
    const nameParts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
    if (nameParts.length < 2) {
      toast({
        title: "Pon tu nombre y apellido",
        description: "Para ser conductor o pasajero, la otra persona tiene que poder ver tu nombre real, no tu correo.",
        duration: 3500,
      });
      modals.openProfile();
      return false;
    }
    return true;
  }, [isAuthenticated, profile?.fullName, toast, navigate, modals]);

  // ── Waypoints ───────────────────────────────────────────────────────────────
  const waypoints = useWaypoints();
  const { currentLeg, currentTarget, routeWaypoints, hasPassenger, cancelTrip, setFinalDestination } = waypoints;

  // ── Paradas personales (gasolinera, súper...) ───────────────────────────────
  // Añadidas a mano desde el buscador mientras se navega — se insertan en la
  // ruta activa justo antes del destino final (después de cualquier recogida/
  // bajada de pasajero pendiente, para no interponerse en un compromiso ya
  // aceptado) y desaparecen al confirmarlas o cancelarlas a mano.
  /** Modo del buscador de NavigationSearch: 'destination' (por defecto,
   *  sustituye el destino) o 'stop' (añade una parada sin tocarlo). */
  const [searchMode, setSearchMode] = useState<"destination" | "stop">("destination");
  const [previewPlace, setPreviewPlace] = useState<PreviewPlace | null>(null);

  const handleOpenDestinationSearch = useCallback(() => {
    setSearchMode("destination");
    modals.openNavigationSearch();
  }, [modals]);

  // ── Cross-hook bridge: nav.onStop must call trip.handleTripEnd which is
  //    declared after nav. Use a ref to break the cycle without TDZ issues.
  const tripEndRef = useRef<() => void>(() => {});

  // ── Navigation state ────────────────────────────────────────────────────────
  const nav = useNavigationState({
    setFinalDestination,
    cancelTrip,
    onStop: () => tripEndRef.current(),
  });

  // Enlace de ubicación compartido (p. ej. reenviado por WhatsApp) que abre
  // la app por Universal Links (dominio vimatch-app.pages.dev/go, ver
  // apple-app-site-association) — navega directo al punto, sin pasar por
  // el buscador. Solo intercepta rutas "/go" propias; cualquier otro
  // enlace (p. ej. el callback de login) lo ignora, sin interferir con los
  // demás listeners de appUrlOpen ya existentes (Auth.tsx, Spotify...).
  useEffect(() => {
    let handle: { remove: () => void } | undefined;
    CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return;
      }
      if (!parsed.pathname.startsWith('/go')) return;
      const lat = Number(parsed.searchParams.get('lat'));
      const lng = Number(parsed.searchParams.get('lng'));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const name = parsed.searchParams.get('name') ?? 'Ubicación compartida';
      nav.handleNavigate(name, { lat, lng });
    }).then((h) => { handle = h; });
    return () => handle?.remove();
  }, [nav]);

  const handleOpenAddStopSearch = useCallback(() => {
    // Sin ruta activa, una "parada" no tiene a qué engancharse — en ese
    // caso este mismo botón abre el buscador normal de destino, que es lo
    // que de verdad hace falta (elegir a dónde ir primero). Con una ruta
    // ya en marcha sigue siendo el modo "parada" de siempre.
    setSearchMode(nav.isNavigating ? "stop" : "destination");
    modals.openNavigationSearch();
  }, [modals, nav.isNavigating]);

  // Un solo toque en Casa/Trabajo/etc. bajo el buscador — directo a
  // navegar, sin pasar por el buscador en absoluto.
  const handleSelectSavedPlace = useCallback(
    (place: { name: string; lat: number; lng: number }) => {
      nav.handleNavigate(place.name, { lat: place.lat, lng: place.lng });
    },
    [nav],
  );

  // Tocar una Casa/Trabajo todavía sin guardar — abre el apartado de
  // Ajustes con el formulario ya puesto en ese tipo, para no mandar a
  // elegirlo otra vez a mano.
  const handleAddSavedPlaceKind = useCallback((kind: SavedPlaceKind) => {
    setSavedPlacesInitialKind(kind);
    setShowSavedPlaces(true);
  }, []);

  // El móvil usado de verdad como navegador (apoyado en el salpicadero) no
  // se puede apagar solo a media ruta por inactividad.
  useWakeLock(nav.isNavigating);

  // ── Multi-passenger trip engine ─────────────────────────────────────────────
  // Lleva la cuenta de cuántos pasajeros van a bordo/aceptados a la vez (hasta
  // las plazas del vehículo), y libera cada plaza en el momento de la bajada,
  // no al terminar el viaje completo.
  const multiTrip = useMultiPassengerTrip({ seats: driverSettings.seats });

  // ── Passenger simulation ────────────────────────────────────────────────────
  // Single source of truth. NOTE: deliberately NOT tied to showMatchPopup —
  // the current passenger must stay alive while the popup is open. It is only
  // cleared explicitly via dismissCurrent / acceptCurrent.
  // Sigue generando candidatos mientras queden plazas libres, aunque ya haya
  // pasajeros a bordo — antes se cortaba en cuanto había CUALQUIER viaje
  // activo, sin mirar las plazas.
  const passengerSimEnabled = isDriverMode && nav.isNavigating && multiTrip.freeSeats > 0;

  // Precio medio real de combustible entre las gasolineras de la ruta actual
  // (Ministerio, actualizado cada 5 min) — antes el coste por km del
  // vehículo siempre usaba un precio fijo, sin importar lo que costara de
  // verdad la gasolina/el diésel ese día en esa zona.
  const { prices: fuelPricesAlongRoute } = useFuelPricesAlongRoute({
    enabled: isDriverMode && nav.isNavigating,
    routeCoordinates: nav.currentRoute?.coordinates ?? null,
  });

  const liveCostPerKm = useMemo(() => {
    const vehicle = vehicles.activeVehicle;
    if (!vehicle) return undefined;
    const livePricePerLiter =
      vehicle.fuelType === "diesel"
        ? fuelPricesAlongRoute?.dieselA
        : vehicle.fuelType === "gasoline" || vehicle.fuelType === "hybrid"
          ? fuelPricesAlongRoute?.gasoline95
          : null; // eléctrico no depende del precio de la gasolina
    return calculateCostPerKm(
      vehicle.category,
      vehicle.fuelType,
      vehicle.verificationStatus === "verified",
      livePricePerLiter,
    );
  }, [vehicles.activeVehicle, fuelPricesAlongRoute]);

  // Forma mínima de cada pasajero ya aceptado que necesita el verificador
  // de desvío real (posición de recogida/bajada + si ya está a bordo).
  const activeSimTrackedPassengers = useMemo(
    () =>
      multiTrip.passengers.map(({ passenger, status }) => ({
        id: passenger.id,
        name: passenger.name,
        origin: { lat: passenger.origin.lat, lng: passenger.origin.lng },
        destination: { lat: passenger.destination.lat, lng: passenger.destination.lng },
        status,
      })),
    [multiTrip.passengers],
  );

  // Peticiones reales de pasajeros de verdad en este viaje. Reutiliza la
  // misma forma (SimulatedPassenger) que usaba el antiguo generador
  // simulado, así todo lo que ya lee "simulatedPassenger" más abajo (el
  // popup, el ticket, aceptar/rechazar) funciona igual sin tener que tocarlo.
  const incomingReal = useIncomingRealRequests({
    enabled: isDriverMode && !!driverOnlineTripId && nav.isNavigating,
    tripId: driverOnlineTripId,
    userLocation: realUserLocation,
    driverRoute: nav.currentRoute?.coordinates ?? null,
    driverDestination: nav.destinationCoords,
    costPerKm: liveCostPerKm,
    maxDetourMinutes: driverSettings.maxDetour,
    activeTrackedPassengers: activeSimTrackedPassengers,
    seats: driverSettings.seats,
    // Un pasajero ya aceptado cancela su propio tramo mientras le esperas —
    // antes se quedaba "a bordo" para siempre en multiTrip.passengers, sin
    // que nada le liberase la plaza ni recalculase el precio de los demás.
    onPassengerCancelled: (tripPassengerId) => {
      const tracked = multiTrip.passengers.find((p) => p.passenger.id === tripPassengerId);
      multiTrip.confirmDropoff([tripPassengerId]);
      toast({
        title: tracked ? `${tracked.passenger.name} canceló su viaje` : "Un pasajero canceló su viaje",
        description: "Se ha liberado su plaza.",
        duration: 2500,
      });
    },
  });
  const simulatedPassenger = incomingReal.currentRequest;
  const dismissSimPassenger = incomingReal.dismissCurrent;

  // Emite tu posición aproximada + destino mientras estás online, para que
  // un pasajero real pueda descubrirte antes de que exista ningún viaje en
  // común.
  // ── Trip lifecycle ──────────────────────────────────────────────────────────
  const trip = useTripLifecycle({
    isDriverMode,
    simulatedPassenger,
    dismissSimPassenger,
    waypointControls: {
      addPassengerWaypoints: waypoints.addPassengerWaypoints,
      addMeetingPointWaypoints: waypoints.addMeetingPointWaypoints,
      confirmMeetingPointArrival: waypoints.confirmMeetingPointArrival,
      confirmPickup: waypoints.confirmPickup,
      completeTrip: waypoints.completeTrip,
      cancelTrip: waypoints.cancelTrip,
      currentLeg,
    },
  });

  // Una sola instancia de cada uno aquí arriba (no dentro de los hooks de
  // aviso ni de RecurringTripsSheet por separado) — dos llamadas
  // independientes al mismo hook no comparten estado, así que un viaje
  // programado desde la hoja nunca lo veía la instancia que vigila la
  // hora, y el aviso no saltaba nunca por mucho que pasara el minuto.
  const recurringTrips = useRecurringTrips();
  const scheduledTrips = useScheduledTrips();
  const savedPlaces = useSavedPlaces();

  // Ofrece un viaje habitual o puntual con un toque cuando toca — nunca
  // arranca solo. Si coinciden los dos a la vez (raro), gana el habitual.
  // Antes exigía tener el modo conductor ya encendido, pero programar un
  // viaje no depende de eso — de hecho lo normal es programarlo SIN haber
  // encendido el modo todavía, así que con esa condición el aviso nunca
  // llegaba a saltar.
  const reminderEnabled = !nav.isNavigating && !trip.showActiveTrip;
  const { upcoming: upcomingRecurringTrip, dismiss: dismissRecurringTrip } = useRecurringTripReminder(reminderEnabled, recurringTrips.trips);
  const { upcoming: upcomingScheduledTrip, dismiss: dismissScheduledTrip } = useScheduledTripReminder(reminderEnabled, scheduledTrips.trips);
  const upcomingTripOffer = useMemo(() => {
    if (upcomingRecurringTrip) {
      return {
        id: `recurring-${upcomingRecurringTrip.id}`,
        name: upcomingRecurringTrip.destinationName,
        lat: upcomingRecurringTrip.destinationLat,
        lng: upcomingRecurringTrip.destinationLng,
        dismiss: () => dismissRecurringTrip(upcomingRecurringTrip.id),
        // Antes de la hora se pregunta; a partir de la hora exacta ya no —
        // se arranca solo, como se pidió explícitamente.
        autoStart: hasTripStarted(upcomingRecurringTrip, new Date()),
        // Para poder enlazar, al activar modo conductor, con cualquier
        // ocurrencia ya materializada de este habitual que tenga reservas
        // en firme — ver resolveScheduledTripId más abajo.
        recurringTripId: upcomingRecurringTrip.id,
        scheduledTripId: null as string | null,
      };
    }
    if (upcomingScheduledTrip) {
      return {
        id: `scheduled-${upcomingScheduledTrip.id}`,
        name: upcomingScheduledTrip.destinationName,
        lat: upcomingScheduledTrip.destinationLat,
        lng: upcomingScheduledTrip.destinationLng,
        dismiss: () => dismissScheduledTrip(upcomingScheduledTrip.id),
        autoStart: hasScheduledTripStarted(upcomingScheduledTrip, new Date()),
        recurringTripId: null as string | null,
        // Un viaje puntual YA ES la fila `trips` (misma tabla, ver
        // useScheduledTrips) — su id es directamente el que hay que reutilizar.
        scheduledTripId: upcomingScheduledTrip.id,
      };
    }
    return null;
  }, [upcomingRecurringTrip, upcomingScheduledTrip, dismissRecurringTrip, dismissScheduledTrip]);

  // Al activar modo conductor justo cuando hay un aviso de viaje
  // programado/habitual en pantalla, resuelve qué fila `trips` concreta
  // reutilizar (si hay alguna reserva en firme esperando) — si no hay
  // ningún aviso, o es un habitual sin ninguna ocurrencia materializada
  // todavía (nadie ha pedido plaza nunca), no hay nada que reutilizar.
  const resolveScheduledTripId = useCallback(async (): Promise<string | undefined> => {
    if (!upcomingTripOffer) return undefined;
    if (upcomingTripOffer.scheduledTripId) return upcomingTripOffer.scheduledTripId;
    if (upcomingTripOffer.recurringTripId) {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const startOfTomorrow = new Date(startOfToday);
      startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);
      const { data } = await supabase
        .from('trips')
        .select('id')
        .eq('recurring_trip_id', upcomingTripOffer.recurringTripId)
        .eq('status', 'scheduled')
        .gte('scheduled_at', startOfToday.toISOString())
        .lt('scheduled_at', startOfTomorrow.toISOString())
        .maybeSingle();
      return data?.id;
    }
    return undefined;
  }, [upcomingTripOffer]);

  // A la hora exacta, el viaje arranca solo — tanto si la app se abre
  // justo entonces (p. ej. al tocar la notificación push) como si ya
  // estaba abierta y pasa el minuto mientras se mira. autoStartedIdRef
  // evita arrancarlo dos veces mientras el estado de nav.isNavigating
  // todavía no se ha propagado para que reminderEnabled lo retire.
  const autoStartedTripIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!upcomingTripOffer?.autoStart) return;
    if (autoStartedTripIdRef.current === upcomingTripOffer.id) return;
    autoStartedTripIdRef.current = upcomingTripOffer.id;
    nav.handleNavigate(upcomingTripOffer.name, { lat: upcomingTripOffer.lat, lng: upcomingTripOffer.lng });
    upcomingTripOffer.dismiss();
  }, [upcomingTripOffer, nav]);

  // Keep the bridge ref pointing at the latest handleTripEnd
  useEffect(() => {
    tripEndRef.current = trip.handleTripEnd;
  }, [trip.handleTripEnd]);

  // El precio de cada pasajero real a bordo se recalcula en memoria (ver
  // recomputeCompensation en useMultiPassengerTrip) cada vez que sube o
  // baja alguien, pero antes eso nunca se escribía en su fila de verdad —
  // así que el pasajero nunca veía ese precio bajar aunque el conductor sí
  // lo tuviera ya actualizado. Esto lo mantiene sincronizado en vivo.
  useEffect(() => {
    if (trip.activeTripRole !== "driver") return;
    for (const { passenger } of multiTrip.passengers) {
      if (!passenger.realRequestId) continue;
      supabase
        .from("trip_passengers")
        .update({ price: passenger.receipt.passengerPrice })
        .eq("id", passenger.realRequestId)
        .then(() => {}, () => {});
    }
  }, [multiTrip.passengers, trip.activeTripRole]);

  // Listen for GPS permission denial and surface a toast
  useEffect(() => {
    const handler = () => {
      toast({
        title: "Ubicación denegada",
        // La ruta exacta, no solo "activa los permisos" — así no hay que
        // adivinar dónde tocar ni preguntarlo cada vez. Duración más larga
        // porque hay bastante que leer.
        description:
          "Ajustes del iPhone → Privacidad y seguridad → Localización → Safari en sitios web → \"Mientras se usa la app\". Si ya estaba así, prueba Ajustes → Safari → Ajustes para sitios web → Ubicación → Permitir.",
        variant: "destructive",
        duration: 9000,
      });
    };
    window.addEventListener("vimatch:gps-denied", handler);
    return () => window.removeEventListener("vimatch:gps-denied", handler);
  }, [toast]);

  // Limpia el pasajero mostrado en la tarjeta cuando se cierra el viaje.
  useEffect(() => {
    if (!trip.showActiveTrip) setAcceptedPassenger(null);
  }, [trip.showActiveTrip]);


  // ── Navigation simulation DISABLED for real-GPS MVP ────────────────────────
  // The user marker must move only when the real device GPS reports a new
  // position. We keep the values as null to avoid any synthetic movement.
  const simulatedPosition = null;
  const simulatedHeading = null;

  // ── Driver real-time tracking ──────────────────────────────────────────────
  const { driverLocation, locationHistory } = useDriverTracking({
    tripId: trip.activeTripId,
    isDriver: trip.activeTripRole === "driver",
    enabled: trip.showActiveTrip,
  });


  // ── Open match popup when a new simulated passenger appears ────────────────
  const prevPassengerIdRef = useRef("");
  useEffect(() => {
    if (passengerSimEnabled && simulatedPassenger && simulatedPassenger.id !== prevPassengerIdRef.current) {
      prevPassengerIdRef.current = simulatedPassenger.id;
      modals.openMatchPopup();
      setShowPreview(true);
      // Antes, un pasajero nuevo solo se notaba si estabas mirando la
      // pantalla en ese momento — sin esto era fácil que se quedara
      // esperando sin que nadie se enterara.
      playNewPassengerAlert();
    }
  }, [simulatedPassenger, passengerSimEnabled, modals]);

  // ── Derived: match data for MatchPopup ─────────────────────────────────────
  // MatchPopup solo se abre en modo conductor (ver passengerSimEnabled más
  // abajo), así que esto solo construye la chapa de un pasajero simulado
  // nuevo — nunca se ve desde el lado del pasajero.
  // Solo para un amigo pendiente de aceptar (todavía no existe en
  // multiTrip.passengers, así que su recomendado no sale de ahí): se
  // guarda aparte mientras el conductor lo edita en el propio popup, y se
  // manda a multiTrip.acceptPassenger en el mismo toque de "Aceptar".
  const [pendingFriendTotal, setPendingFriendTotal] = useState<number | null>(null);
  useEffect(() => {
    setPendingFriendTotal(null);
  }, [simulatedPassenger?.id]);

  const currentMatchData = useMemo(() => {
    if (!simulatedPassenger) return undefined;
    const recommendedFriendTotal =
      simulatedPassenger.receipt.tripShare + simulatedPassenger.receipt.detourCharge + simulatedPassenger.receipt.extrasSurcharge;
    return {
      userName: simulatedPassenger.name,
      detourMinutes: simulatedPassenger.detourMinutes,
      tripDistanceKm: simulatedPassenger.tripDistanceKm,
      compensation: simulatedPassenger.compensation,
      acceptsPets: simulatedPassenger.acceptsPets,
      hasChildSeat: simulatedPassenger.hasChildSeat,
      isFriend: simulatedPassenger.isFriend,
      recommendedFriendTotal,
    };
  }, [simulatedPassenger]);

  // ── Derived: preview waypoints shown on map during match popup ─────────────
  const previewWaypoints = useMemo(() => {
    if (!showPreview || !simulatedPassenger) return undefined;
    return [
      {
        lat: simulatedPassenger.origin.lat,
        lng: simulatedPassenger.origin.lng,
        type: "pickup" as const,
        name: "Recogida",
      },
      {
        lat: simulatedPassenger.destination.lat,
        lng: simulatedPassenger.destination.lng,
        type: "dropoff" as const,
        name: simulatedPassenger.destination.name,
      },
    ];
  }, [showPreview, simulatedPassenger]);

  // ── Multi-passenger: paradas reales del conductor ───────────────────────────
  // useWaypoints solo modela un par recogida/bajada; con varios pasajeros a
  // la vez la lista de paradas crece y encoge en caliente, así que para el
  // conductor con pasajeros a bordo se sustituye por esto.
  const driverPositionRef = useRef<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    driverPositionRef.current = realUserLocation
      ? { lat: realUserLocation[0], lng: realUserLocation[1] }
      : null;
  }, [realUserLocation]);

  // Se recalcula solo cuando cambia la lista de pasajeros (aceptar/recoger/
  // dejar), no en cada posición GPS — recalcular el orden óptimo en cada
  // tick sería carísimo y además haría que las paradas bailaran sin razón
  // mientras conduces sin haber pasado nada nuevo.
  const multiStops = useMemo(
    () => multiTrip.stops(driverPositionRef.current),
    [multiTrip.stops],
  );

  // La próxima parada de verdad (la primera de la lista ya calculada) se
  // manda en el mismo latido que ya emite posición/destino — así, en un
  // "viaje en grupo", los demás coches la ven en su mapa (p. ej. si paras
  // en un restaurante, les sale marcado también).
  useDriverPresence({
    tripId: driverOnlineTripId,
    enabled: isDriverMode && nav.isNavigating,
    location: realUserLocation,
    destination: nav.destinationCoords,
    freeSeats: multiTrip.freeSeats,
    nextStop: multiStops[0] ? { lat: multiStops[0].lat, lng: multiStops[0].lng, name: multiStops[0].label } : null,
  });

  const multiPassengerWaypoints = useMemo((): Waypoint[] | null => {
    if (trip.activeTripRole !== "driver" || !isMultiPassengerTripActive) return null;
    const stops: Waypoint[] = multiStops.map((s, i) => ({
      id: `multi-${s.kind}-${i}-${s.passengerIds.join("-")}`,
      type: s.kind,
      lat: s.lat,
      lng: s.lng,
      name: s.label,
      completed: false,
    }));
    if (nav.destinationCoords) {
      stops.push({
        id: "multi-final",
        type: "final_destination",
        lat: nav.destinationCoords.lat,
        lng: nav.destinationCoords.lng,
        name: nav.destinationCoords.name,
        completed: false,
      });
    }
    return stops;
  }, [trip.activeTripRole, isMultiPassengerTripActive, multiStops, nav.destinationCoords]);

  // Las paradas personales se insertan justo antes del destino final —
  // detrás de cualquier recogida/bajada de pasajero pendiente, para no
  // interponerse en un compromiso ya aceptado, pero antes de llegar al
  // destino. Con eso basta para que tanto el cálculo de ruta
  // (intermediateRouteWaypoints) como los marcadores del mapa
  // (mapWaypointMarkers) las incluyan automáticamente, sin tocar nada más.
  const { extraStops, setExtraStops, addExtraStop: handleAddStop, removeExtraStop: handleRemoveExtraStop, effectiveWaypoints, errandDetours } =
    useErrandStops(multiPassengerWaypoints ?? routeWaypoints, userLocRef);

  const effectiveCurrentTarget = multiPassengerWaypoints ? multiPassengerWaypoints[0] ?? null : currentTarget;

  const effectiveCurrentLeg: TripLeg = multiPassengerWaypoints
    ? effectiveCurrentTarget?.type === "pickup"
      ? "to_pickup"
      : effectiveCurrentTarget?.type === "dropoff"
        ? "to_dropoff"
        : "to_destination"
    : currentLeg;

  const effectiveHasPassenger = multiPassengerWaypoints ? true : hasPassenger;

  // Con varios pasajeros, el botón inferior solo sirve para RECOGER — las
  // bajadas se confirman con los botones apilados a la derecha (uno por
  // pasajero a bordo), no aquí. "Finalizar" solo aparece cuando ya no queda
  // nadie ni por recoger ni por dejar.
  const effectiveTripStatus: "waiting" | "picked_up" | "in_progress" = multiPassengerWaypoints
    ? effectiveCurrentTarget?.type === "pickup"
      ? "waiting"
      : multiTrip.passengers.length === 0
        ? "picked_up"
        : "in_progress"
    : trip.tripStatus;

  // ── Derived: active map destination ──────────────────────────────────────
  // When a trip is active, the route's *destination* is always the final
  // destination; pickups/meeting points are inserted as intermediate stops so
  // the polyline goes: driver → pickup → final_destination.
  const finalDestinationWaypoint = useMemo(
    () => effectiveWaypoints.find((w) => w.type === "final_destination"),
    [effectiveWaypoints],
  );

  const mapDestination = useMemo(() => {
    if (finalDestinationWaypoint) {
      return {
        lat: finalDestinationWaypoint.lat,
        lng: finalDestinationWaypoint.lng,
        name: finalDestinationWaypoint.name,
      };
    }
    if (effectiveCurrentTarget) {
      return { lat: effectiveCurrentTarget.lat, lng: effectiveCurrentTarget.lng, name: effectiveCurrentTarget.name };
    }
    return nav.destinationCoords;
  }, [finalDestinationWaypoint, effectiveCurrentTarget, nav.destinationCoords]);

  // Intermediate stops to insert in the routing call (everything except final)
  const intermediateRouteWaypoints = useMemo(
    () => effectiveWaypoints.filter((w) => w.type !== "final_destination").map((w) => ({ lat: w.lat, lng: w.lng })),
    [effectiveWaypoints],
  );

  // ── Derived: waypoint markers for map ──────────────────────────────────────
  const mapWaypointMarkers = useMemo(
    () => effectiveWaypoints.map((w) => ({ lat: w.lat, lng: w.lng, type: w.type, name: w.name })),
    [effectiveWaypoints],
  );

  // ── Derived: pickup / dropoff ETAs from the multi-leg route ────────────────
  const { pickupEta, dropoffEta } = useMemo(() => {
    const legs = nav.currentRoute?.legDurations ?? [];
    const sumTo = (idx: number) => Math.ceil(legs.slice(0, idx + 1).reduce((a, b) => a + b, 0) / 60);

    const pickupIdx = effectiveWaypoints.findIndex((w) => w.type === "pickup" || w.type === "meeting_point");
    const dropIdx = effectiveWaypoints.findIndex((w) => w.type === "dropoff");

    return {
      pickupEta: pickupIdx >= 0 && legs.length > pickupIdx ? sumTo(pickupIdx) : nav.dynamicETA?.minutes,
      dropoffEta: dropIdx >= 0 && legs.length > dropIdx ? sumTo(dropIdx) : undefined,
    };
  }, [nav.currentRoute, nav.dynamicETA, effectiveWaypoints]);

  // Con varios pasajeros, la tarjeta debe mostrar a quien corresponde la
  // PRÓXIMA parada — no siempre el último aceptado, que puede ya estar a
  // bordo esperando la parada de otro.
  const frontStopPassenger = useMemo(() => {
    if (!multiPassengerWaypoints || multiStops.length === 0) return null;
    const frontId = multiStops[0].passengerIds[0];
    return multiTrip.passengers.find((p) => p.passenger.id === frontId)?.passenger ?? null;
  }, [multiPassengerWaypoints, multiStops, multiTrip.passengers]);

  // acceptedPassenger es un respaldo para el instante en que se acaba de
  // aceptar a alguien y multiStops todavía no se ha recalculado — pero solo
  // tiene sentido MIENTRAS quede algún pasajero de verdad a bordo/pendiente.
  // Sin este "&& multiTrip.passengers.length > 0", en cuanto se bajaba al
  // último pasajero, frontStopPassenger pasaba a null correctamente pero el
  // respaldo devolvía al ÚLTIMO aceptado (ya bajado hace rato), y su nombre
  // y su punto de recogida se quedaban pegados en la tarjeta con un ETA roto.
  const displayPassenger =
    frontStopPassenger ?? (multiTrip.passengers.length > 0 ? acceptedPassenger : null);
  const extraPassengerCount = Math.max(0, multiTrip.passengers.length - 1);

  // Con varios pasajeros a bordo, la compensación del viaje es la suma de
  // TODOS los aceptados en el viaje (tripPassengerHistory), no solo los que
  // quedan a bordo ahora mismo — usar multiTrip.passengers (que se va
  // vaciando a medida que bajas gente) hacía que el total fuera ENCOGIENDO
  // con cada bajada, hasta terminar mostrando solo la del último pasajero
  // en vez de la suma de los tres.
  // Desvío que muestra el aviso: suma de los desvíos ya verificados de cada
  // pasajero a bordo o pendiente — los mismos números que ves en su chapa,
  // en vez de recalcular la ruta entera (que cambia con el tráfico y con las
  // paradas personales).
  const passengerDetourTotal = multiTrip.passengers.reduce((sum, p) => sum + p.passenger.detourMinutes, 0);
  const errandDetourTotal = Object.values(errandDetours).reduce<number>((sum, d) => sum + (d ?? 0), 0);
  const bannerDetourMinutes = passengerDetourTotal + errandDetourTotal;

  const totalTripCompensation = multiPassengerWaypoints
    ? tripPassengerHistory.reduce((sum, p) => sum + p.compensation, 0)
    : (displayPassenger?.compensation ?? 0);

  // Detecta la llegada real (GPS) al destino final del conductor, solo
  // relevante una vez que ya no queda ningún pasajero a bordo/pendiente —
  // antes se daba el viaje por "completado" en el instante de bajar al
  // último, aunque el conductor todavía tuviera que seguir conduciendo
  // kilómetros hasta su propio destino.
  useEffect(() => {
    if (hasArrivedAtFinalDestination) return;
    if (!multiPassengerWaypoints || multiTrip.passengers.length > 0) return;
    if (!nav.destinationCoords || !realUserLocation) return;
    const distM = haversineMeters(
      realUserLocation[0],
      realUserLocation[1],
      nav.destinationCoords.lat,
      nav.destinationCoords.lng,
    );
    if (distM <= FINAL_ARRIVAL_RADIUS_M) setHasArrivedAtFinalDestination(true);
  }, [hasArrivedAtFinalDestination, multiPassengerWaypoints, multiTrip.passengers, nav.destinationCoords, realUserLocation]);

  // ── Derived: real data for ActiveTripView (driver & passenger) ─────────────
  const activeTripData = useMemo(() => {
    // Ya se bajó a todo el mundo pero todavía no se ha pulsado "Finalizar"
    // — antes esto caía en el "if" de abajo con displayPassenger a null y
    // se enseñaba el marcador de ejemplo ("Ana M." / Huesca), que tampoco
    // tenía sentido. "Viaje completado" solo aparece al llegar de verdad
    // (GPS) al destino final del conductor — bajar al último pasajero no
    // significa que ya no quede nada de trayecto por delante.
    if (trip.activeTripRole === "driver" && multiPassengerWaypoints && multiTrip.passengers.length === 0) {
      return {
        otherUser: hasArrivedAtFinalDestination ? "Viaje completado" : "De camino a tu destino",
        otherUserRating: 0,
        origin: "Tu ubicación",
        destination: nav.destinationCoords?.name ?? "",
        pickupPoint: nav.destinationCoords?.name ?? "",
        eta: hasArrivedAtFinalDestination ? 0 : pickupEta ?? nav.dynamicETA?.minutes ?? 0,
        price: totalTripCompensation,
      };
    }
    if (trip.activeTripRole === "driver" && displayPassenger) {
      return {
        otherUser: displayPassenger.name + (extraPassengerCount > 0 ? ` (+${extraPassengerCount} más)` : ""),
        otherUserRating: displayPassenger.rating,
        origin: displayPassenger.origin.name,
        destination: displayPassenger.destination.name,
        pickupPoint: trip.meetingPoint?.name ?? displayPassenger.origin.name,
        eta: pickupEta ?? nav.dynamicETA?.minutes ?? 0,
        // Suma de todos los pasajeros a bordo — antes mostraba solo el precio
        // de uno, aunque llevaras a varios pagando cada uno su parte.
        price: totalTripCompensation,
        acceptsPets: displayPassenger.acceptsPets,
        hasChildSeat: displayPassenger.hasChildSeat,
      };
    }
    if (trip.activeTripRole === "passenger" && driverSim.currentDriver) {
      return {
        otherUser: driverSim.currentDriver.name,
        otherUserRating: driverSim.currentDriver.rating,
        origin: "Tu ubicación",
        destination: nav.destination || "Tu destino",
        pickupPoint: trip.meetingPoint?.name ?? "Punto de encuentro",
        eta: driverSim.currentDriver.etaMinutes,
        price: driverSim.currentDriver.totalPrice,
      };
    }
    return undefined;
  }, [
    trip.activeTripRole,
    trip.meetingPoint,
    multiPassengerWaypoints,
    multiTrip.passengers,
    displayPassenger,
    extraPassengerCount,
    totalTripCompensation,
    pickupEta,
    nav.dynamicETA,
    nav.destinationCoords,
    hasArrivedAtFinalDestination,
    driverSim.currentDriver,
    nav.destination,
  ]);

  // Guarda quién iba en el viaje justo antes de cerrarlo — acceptedPassenger,
  // driverSim.currentDriver y multiTrip.passengers se limpian en el mismo
  // instante en que showActiveTrip pasa a false, así que RatingModal ya no
  // podría leerlos. Para el conductor se usa tripPassengerHistory (TODOS
  // los aceptados, no solo los que quedan a bordo), de donde también sale
  // totalTripCompensation — antes solo se guardaba activeTripData.otherUser,
  // que con varios pasajeros ya solo decía "Viaje completado"/"De camino a
  // tu destino", no un nombre.
  const handleTripEndWithSummary = useCallback(() => {
    const tripInfo = activeTripData ? `${activeTripData.origin} → ${activeTripData.destination}` : "";
    if (trip.activeTripRole === "driver" && tripPassengerHistory.length > 0) {
      setLastTripSummary({
        tripInfo,
        tripId: trip.activeTripId,
        targets: tripPassengerHistory.map((p) => ({ id: p.id, name: p.name, realUserId: p.realPassengerId })),
        totalSaved: totalTripCompensation,
        receiptLines: tripPassengerHistory.map((p) => ({ id: p.id, name: p.name, receipt: p.receipt })),
        viewerRole: "driver",
      });
      // Captura el importe final real de cada pasajero (ya recalculado con
      // su ocupación real) de la retención que se creó al aceptarlo —
      // VIMATCH se queda con la comisión y el resto se transfiere al
      // conductor en el mismo movimiento. Solo dispara para los que de
      // verdad llegaron a tener una retención (getTripPassengerDbId puede
      // no encontrar nada si falló la retención al aceptar, p.ej. sin
      // tarjeta guardada).
      for (const p of tripPassengerHistory) {
        const tripPassengerId = trip.getTripPassengerDbId(p.id);
        if (!tripPassengerId) continue;
        const amountCents = Math.round(p.receipt.passengerPrice * 100);
        // Un amigo a precio 0 no tiene nada que cobrar — ni falta retención
        // (ya se saltó al aceptarlo) ni tiene sentido llamar a Stripe, que
        // además rechaza cualquier importe de 0 con un error genérico.
        if (amountCents <= 0) {
          toast({ title: `Viaje con ${p.name}: gratis`, duration: 2200 });
          continue;
        }
        // VIMATCH se queda la comisión del 12% Y la parte (de ambos lados)
        // del coste real de Stripe — Stripe descuenta su comisión real de
        // verdad de la cuenta de VIMATCH, no de lo que se transfiere al
        // conductor, así que si no se incluye aquí, VIMATCH la pagaría de
        // su bolsillo sin haberla cobrado.
        const applicationFeeAmountCents = Math.round(
          (p.receipt.commissionAmount +
            p.receipt.driverCommissionShare +
            p.receipt.stripeFeeShare +
            p.receipt.driverStripeFeeShare) *
            100,
        );
        supabase.functions
          .invoke('stripe-capture-trip', { body: { tripPassengerId, amountCents, applicationFeeAmountCents } })
          .then(async ({ data, error }) => {
            let message = (data as { error?: string } | null)?.error;
            if (!message && error) {
              message = error.message;
              try {
                const body = await (error as unknown as { context?: Response }).context?.clone().json();
                if (body?.error) message = body.error;
              } catch {
                /* keep the generic message */
              }
            }
            if (message) {
              toast({ title: `No se pudo cobrar a ${p.name}`, description: message, variant: 'destructive', duration: 3500 });
              return;
            }
            // Antes, si el cobro funcionaba, no se enteraba nadie — solo
            // se avisaba cuando algo salía mal.
            const captured = (data as { amountCents?: number } | null)?.amountCents;
            toast({
              title: `Cobrado a ${p.name}`,
              description: captured != null ? `${(captured / 100).toFixed(2)}€` : undefined,
              duration: 2200,
            });
          }, () => {});
      }
      // Deja el total del viaje en la fila `trips` — antes nunca se
      // escribía, se quedaba para siempre a null. Es la suma de lo que
      // pagó cada pasajero (mismo criterio que trip_passengers.price), no
      // lo que recibe el conductor — esas dos cifras difieren por la
      // comisión.
      if (trip.activeTripId) {
        const totalPassengerPaid = tripPassengerHistory.reduce((sum, p) => sum + p.receipt.passengerPrice, 0);
        supabase
          .from('trips')
          .update({ price: totalPassengerPaid })
          .eq('id', trip.activeTripId)
          .then(() => {}, () => {});
      }
    } else if (trip.activeTripRole === "passenger" && driverSim.currentDriver) {
      // Tu propio ticket — solo existe en un emparejamiento real (el
      // conductor lo escribe en tu fila al confirmar tu bajada, ver
      // lastPassengerReceiptRef más arriba); un viaje simulado no tiene
      // ninguna fila real que lo traiga, así que se omite sin más.
      const ownReceipt = lastPassengerReceiptRef.current;
      setLastTripSummary({
        tripInfo,
        tripId: trip.activeTripId,
        // driver.id ya ES el id real del conductor en un emparejamiento de
        // verdad (useRealDriverSearch lo rellena con trip.driver_id) — en
        // uno simulado no corresponde a ningún usuario real, y guardar la
        // valoración fallará sola (RLS), sin pasar nada raro.
        targets: [{ id: driverSim.currentDriver.id, name: driverSim.currentDriver.name, realUserId: driverSim.currentDriver.id }],
        totalSaved: 0,
        receiptLines: ownReceipt ? [{ id: "self", name: "Tu viaje", receipt: ownReceipt }] : [],
        viewerRole: "passenger",
      });
      lastPassengerReceiptRef.current = null;
    } else {
      setLastTripSummary(null);
    }
    // Por si se cancela con pasajeros todavía a bordo/pendientes — no deben
    // quedar plazas fantasma ocupadas para el próximo viaje.
    multiTrip.reset();
    setPendingStopKeys(new Set());
    setIsMultiPassengerTripActive(false);
    setHasArrivedAtFinalDestination(false);
    setTripPassengerHistory([]);
    driverSim.clearDriver();
    trip.handleTripEnd();
    nav.handleStopNavigation();
    setExtraStops([]);
    // La fila `trips` de esta sesión ya quedó 'completed' — para volver a
    // ser descubrible hace falta una nueva en cuanto se navegue otra vez.
    setDriverOnlineTripId(null);
  }, [activeTripData, trip, multiTrip, tripPassengerHistory, totalTripCompensation, driverSim, nav, toast]);

  // Cierra el viaje solo al llegar de verdad (GPS) a tu destino — ya no
  // hace falta pulsar "Finalizar" a mano. handleTripEndWithSummary pone
  // hasArrivedAtFinalDestination de vuelta a false, así que este efecto no
  // se repite.
  useEffect(() => {
    if (hasArrivedAtFinalDestination) handleTripEndWithSummary();
  }, [hasArrivedAtFinalDestination, handleTripEndWithSummary]);

  /** Confirma la recogida de la parada actual — las bajadas ya no pasan por
   *  aquí, van por los botones apilados de la derecha (uno por pasajero). */
  const handleMultiStopConfirm = useCallback(() => {
    const front = multiStops[0];
    if (!front || front.kind !== "pickup") return;
    const tripId = trip.activeTripId;

    multiTrip.confirmPickup(front.passengerIds);
    if (tripId) {
      for (const id of front.passengerIds) {
        const tracked = multiTrip.passengers.find((p) => p.passenger.id === id);
        if (!tracked) continue;
        supabase
          .from("trip_passengers")
          .update({ status: "in_car", picked_up_at: new Date().toISOString() })
          .eq("trip_id", tripId)
          .eq("origin_lat", tracked.passenger.origin.lat)
          .eq("origin_lng", tracked.passenger.origin.lng)
          .eq("status", "waiting_pickup")
          .then(() => {}, () => {});
      }
    }
  }, [multiStops, multiTrip, trip.activeTripId]);

  // ── Botones de parada, uno por recogida/bajada pendiente ────────────────────
  // Cubre TANTO recogida como bajada — antes solo la bajada pasaba por aquí,
  // así que tocar una chapa "esperando recogida" no daba ningún aviso ni
  // pausa, y un segundo toque reflejo (normal cuando no ves que haya pasado
  // nada) caía sobre la MISMA chapa ya convertida en verde y confirmaba la
  // bajada al instante — parecía "un toque = baja directamente" cuando en
  // realidad eran dos toques distintos sin que el primero se notara.
  const [pendingStopKeys, setPendingStopKeys] = useState<Set<string>>(new Set());

  // ETA acumulado (minutos) hasta cada parada de multiStops, reutilizando
  // los mismos legDurations de la ruta activa que ya se usaban para
  // pickupEta/dropoffEta del objetivo actual — aquí se calcula para TODAS
  // las paradas, no solo la siguiente, porque cada pasajero tiene su
  // propia chapa con su propio "tiempo hasta recogerlo"/"tiempo hasta
  // dejarlo".
  const multiStopEtaMinutes = useMemo(() => {
    const legs = nav.currentRoute?.legDurations ?? [];
    const sumTo = (idx: number) => Math.ceil(legs.slice(0, idx + 1).reduce((a, b) => a + b, 0) / 60);
    return multiStops.map((_, i) => (legs.length > i ? sumTo(i) : undefined));
  }, [multiStops, nav.currentRoute]);

  // Mismo cálculo que multiStopEtaMinutes pero en km, reutilizando
  // legDistances — así cada chapa puede enseñar, además de los minutos,
  // la distancia real hasta recoger/dejar a ese pasajero.
  const multiStopEtaKm = useMemo(() => {
    const legs = nav.currentRoute?.legDistances ?? [];
    const sumTo = (idx: number) => legs.slice(0, idx + 1).reduce((a, b) => a + b, 0) / 1000;
    return multiStops.map((_, i) => (legs.length > i ? sumTo(i) : undefined));
  }, [multiStops, nav.currentRoute]);

  // Una chapa por pasajero trackeado (no solo la siguiente parada): cada
  // una lleva su propio estado — transparente mientras espera recogida,
  // verde en cuanto sube — y su propio ETA de recogida/bajada, en vez de
  // depender de un único botón genérico para "la siguiente parada".
  const passengerStopPills = useMemo(() => {
    if (!multiPassengerWaypoints) return [];
    // No se filtran los pendientes de confirmar bajada — se quedan en la
    // lista mostrando el spinner (StopConfirmButtons lo hace vía
    // pendingKeys) hasta que confirmDropoff los quita de verdad, en vez de
    // desaparecer de golpe antes de que la animación de "esperando
    // confirmación" llegue a verse.
    return buildPassengerStopPills(multiTrip.passengers, multiStops, multiStopEtaMinutes, multiStopEtaKm);
  }, [multiPassengerWaypoints, multiTrip.passengers, multiStops, multiStopEtaMinutes, multiStopEtaKm]);

  // Explica el gesto de las chapas UNA sola vez, la primera vez que aparece
  // alguna en el viaje — antes había un texto fijo pegado a la chapa que,
  // con varias a la vez, se solapaba con ellas y salía ilegible. Un toast
  // no ocupa espacio permanente ni puede chocar con nada.
  const hasShownStopHintRef = useRef(false);
  useEffect(() => {
    if (passengerStopPills.length === 0 || hasShownStopHintRef.current) return;
    hasShownStopHintRef.current = true;
    toast({
      title: "Toca cada chapa para confirmarla",
      description: "Recogida mientras espera, bajada en cuanto ya va a bordo",
      duration: 3500,
    });
  }, [passengerStopPills.length, toast]);

  const confirmPickupForPassenger = useCallback(
    (passengerId: string, name: string) => {
      // Misma espera que la bajada (handleStopButtonConfirm) — antes la
      // recogida se confirmaba al instante con un toast de 700ms, sin
      // esperar a nada, así que no hacía "lo mismo" que la bajada antes de
      // seguir el viaje.
      setPendingStopKeys((prev) => new Set(prev).add(passengerId));
      toast({ title: `Recogiendo a ${name}...`, description: "Esperando su confirmación", duration: 1800 });

      const tripId = trip.activeTripId;
      const tracked = multiTrip.passengers.find((p) => p.passenger.id === passengerId);
      window.setTimeout(() => {
        multiTrip.confirmPickup([passengerId]);
        if (tripId && tracked) {
          supabase
            .from("trip_passengers")
            .update({ status: "in_car", picked_up_at: new Date().toISOString() })
            .eq("trip_id", tripId)
            .eq("origin_lat", tracked.passenger.origin.lat)
            .eq("origin_lng", tracked.passenger.origin.lng)
            .eq("status", "waiting_pickup")
            .then(() => {}, () => {});
        }
        setPendingStopKeys((prev) => {
          const next = new Set(prev);
          next.delete(passengerId);
          return next;
        });
        toast({ title: `${name} confirmó la recogida`, duration: 1800 });
      }, 2200);
    },
    [multiTrip, trip.activeTripId, toast],
  );

  const handleStopButtonConfirm = useCallback(
    (stop: { passengerId: string; name: string; status: "waiting_pickup" | "in_car" }) => {
      if (stop.status === "waiting_pickup") {
        confirmPickupForPassenger(stop.passengerId, stop.name);
        return;
      }
      setPendingStopKeys((prev) => new Set(prev).add(stop.passengerId));
      toast({ title: `Bajando a ${stop.name}...`, description: "Esperando su confirmación", duration: 1800 });

      const tripId = trip.activeTripId;
      const tracked = multiTrip.passengers.find((p) => p.passenger.id === stop.passengerId);
      window.setTimeout(() => {
        multiTrip.confirmDropoff([stop.passengerId]);
        // El reparto depende de cuántos iban en el coche en cada momento —
        // si luego de aceptarlo subió o bajó alguien más, su compensación ya
        // se recalculó en vivo dentro de multiTrip. Se fija aquí, en el
        // historial del viaje, el valor que tenía justo antes de bajarse
        // (el que de verdad le tocó mientras compartió coche), no el que
        // tenía al emparejar.
        if (tracked) {
          const { compensation: finalCompensation, receipt: finalReceipt } = tracked.passenger;
          setTripPassengerHistory((prev) =>
            prev.map((p) =>
              p.id === stop.passengerId ? { ...p, compensation: finalCompensation, receipt: finalReceipt } : p,
            ),
          );
        }
        if (tripId && tracked) {
          supabase
            .from("trip_passengers")
            // El desglose completo (receipt) se guarda aquí, en el mismo
            // momento en que se fija el precio final — así el pasajero
            // puede ver su propio ticket al terminar, no solo el total.
            .update({ status: "dropped_off", dropped_off_at: new Date().toISOString(), receipt: tracked.passenger.receipt as unknown as Json })
            .eq("trip_id", tripId)
            .eq("destination_lat", tracked.passenger.destination.lat)
            .eq("destination_lng", tracked.passenger.destination.lng)
            .neq("status", "dropped_off")
            .then(() => {}, () => {});
        }
        setPendingStopKeys((prev) => {
          const next = new Set(prev);
          next.delete(stop.passengerId);
          return next;
        });
        toast({ title: `${stop.name} confirmó la bajada`, duration: 1800 });
      }, 2200);
    },
    [confirmPickupForPassenger, multiTrip, trip.activeTripId, toast],
  );

  const handleActiveTripPickupAction = useCallback(() => {
    if (multiPassengerWaypoints) {
      handleMultiStopConfirm();
    } else {
      trip.handlePickup();
    }
  }, [multiPassengerWaypoints, handleMultiStopConfirm, trip]);

  // ── Handlers ───────────────────────────────────────────────────────────────

  // Surface Directions API failures — antes fallaban en silencio, sin
  // ninguna pista de por qué no aparecía la ruta.
  const lastRouteErrorRef = useRef<string | null>(null);
  const handleRouteError = useCallback(
    (error: string | null) => {
      if (error === lastRouteErrorRef.current) return;
      lastRouteErrorRef.current = error;
      if (!error) return;
      toast({
        title: "No se pudo calcular la ruta",
        description: error,
        variant: "destructive",
        duration: 3500,
      });
    },
    [toast],
  );

  const handleLeaveGroup = useCallback(async () => {
    if (trip.activeTripId) {
      await supabase.from('group_trip_members').delete().eq('trip_id', trip.activeTripId);
    }
    setIsGroupMode(false);
    setGroupId(null);
    setGroupCode(null);
  }, [trip.activeTripId]);

  // "Viaje en grupo" exige ser conductor (tu posición solo se retransmite
  // en modo conductor) — en vez de bloquear pidiendo activarlo a mano,
  // esta marca hace que, al terminar de elegir vehículo más abajo
  // (handleVehicleSelected), se entre en el grupo solo, sin un segundo
  // toque aparte.
  const pendingGroupAfterDriverRef = useRef(false);

  const handleDriverToggle = useCallback(async () => {
    if (!isDriverMode) {
      if (!(await requireAuthOrRedirect())) return;
      // Sin foto de perfil no hay forma de que el pasajero confirme que
      // quien le recoge es quien dice ser — obligatoria para los dos
      // modos, no solo para activar como conductor.
      if (!profile?.avatarUrl) {
        toast({
          title: "Falta tu foto de perfil",
          description: "Súbela en Mi Perfil — hace falta para que puedan reconocerte.",
          variant: "destructive",
          duration: 3500,
        });
        modals.openProfile();
        return;
      }
      if (vehicles.vehicles.length === 0) {
        setVehicleSelectMode("manage");
        setShowVehicleManager(true);
        return;
      }
      setVehicleSelectMode("select");
      setShowVehicleManager(true);
    } else {
      setIsDriverMode(false);
      trip.endOnlineSession();
      setDriverOnlineTripId(null);
      // Sin viaje de conductor ya no hay a qué grupo pertenecer.
      if (isGroupMode) handleLeaveGroup();
    }
  }, [isDriverMode, vehicles.vehicles.length, trip, requireAuthOrRedirect, isGroupMode, handleLeaveGroup, profile, toast, modals]);

  const handleVehicleSelected = useCallback(async () => {
    setShowVehicleManager(false);
    // Sin esto, cualquiera podía activar el modo conductor y aceptar
    // pasajeros con un vehículo sin verificar — antes solo subía el precio
    // un 15%, no impedía nada de verdad.
    if (vehicles.activeVehicle?.verificationStatus !== "verified") {
      pendingGroupAfterDriverRef.current = false;
      toast({
        title: "Vehículo sin verificar",
        description: "Verifica la matrícula de tu vehículo antes de poder activar el modo conductor.",
        variant: "destructive",
        duration: 3500,
      });
      return;
    }
    // Sin esto, un conductor podía activarse y que le aceptaran pasajeros
    // reales sin haber terminado el alta de cobros en Stripe — el único
    // aviso llegaba DESPUÉS de aceptar, como un toast fácil de perder con
    // el viaje ya en marcha, y podía completar el trayecto entero sin
    // poder cobrar nunca.
    const { data: connectData } = await supabase.functions.invoke("stripe-connect-status", { body: {} });
    const onboarded = !!(connectData as { onboarded?: boolean } | null)?.onboarded;
    if (!onboarded) {
      pendingGroupAfterDriverRef.current = false;
      toast({
        title: "Completa el alta de cobros antes de activarte",
        description: "Sin ella, Stripe no te puede pagar lo que cobres a tus pasajeros.",
        variant: "destructive",
        duration: 4000,
      });
      modals.openDriverSettings();
      return;
    }
    setIsPassengerMode(false);
    driverSim.clearDriver();
    setIsDriverMode(true);
    // Crea (o reutiliza) la fila `trips` de esta sesión ahora mismo, no al
    // aceptar al primer pasajero — para que un pasajero real pueda
    // descubrirte desde el minuto uno. Si hay una reserva programada en
    // firme esperando a este viaje concreto, reutiliza esa misma fila (en
    // vez de crear una nueva) y mete a esos pasajeros ya aceptados, sin
    // que haga falta volver a confirmarlos.
    const scheduledTripId = await resolveScheduledTripId();
    trip.ensureActiveTrip(scheduledTripId ? { scheduledTripId } : undefined).then((id) => {
      if (id) {
        setDriverOnlineTripId(id);
        if (scheduledTripId) trip.hydrateFirmBookings(id, multiTrip.acceptPassenger);
      }
    });
    toast({
      title: "Modo conductor activado",
      description: `Usando ${vehicles.activeVehicle.brand} ${vehicles.activeVehicle.model} · ${vehicles.activeVehicle.licensePlate}`,
      duration: 1800,
    });
    if (pendingGroupAfterDriverRef.current) {
      pendingGroupAfterDriverRef.current = false;
      setIsGroupMode(true);
      setShowGroupSheet(true);
    }
  }, [vehicles.activeVehicle, toast, driverSim, trip, modals, resolveScheduledTripId, multiTrip]);

  const handleGroupToggle = useCallback(() => {
    if (isGroupMode) {
      handleLeaveGroup();
      return;
    }
    if (!isDriverMode) {
      // Activa el modo conductor (eligiendo vehículo si hace falta) y,
      // en cuanto quede activado de verdad, entra en el grupo solo.
      pendingGroupAfterDriverRef.current = true;
      handleDriverToggle();
      return;
    }
    setIsPassengerMode(false);
    setIsGroupMode(true);
    setShowGroupSheet(true);
  }, [isGroupMode, isDriverMode, handleLeaveGroup, handleDriverToggle]);

  const handleMenuNavigate = useCallback(
    (section: string) => {
      if (section === "vehicles") {
        modals.closeSettingsMenu();
        setVehicleSelectMode("manage");
        setShowVehicleManager(true);
        return;
      }
      if (section === "schedule") {
        modals.closeSettingsMenu();
        setShowRecurringTrips(true);
        return;
      }
      if (section === "saved-places") {
        modals.closeSettingsMenu();
        setShowSavedPlaces(true);
        return;
      }
      if (section === "join-trip") {
        modals.closeSettingsMenu();
        setShowJoinTrip(true);
        return;
      }
      if (section === "music") {
        modals.closeSettingsMenu();
        setShowMusicSheet(true);
        return;
      }
      modals.handleMenuNavigate(section);
    },
    [modals],
  );

  const expectedRouteTotalRef = useRef<number | null>(null);
  // Para avisar de un posible "no se presentó" — cuándo se aceptó a cada
  // pasajero que todavía está esperando a que le recojan.
  const passengerAcceptedAtRef = useRef<Map<string, number>>(new Map());
  const noShowNotifiedRef = useRef<Set<string>>(new Set());
  // Lo mismo pero al revés: cuándo te emparejaron con un conductor, para
  // avisarte a ti si lleva ya mucho rato sin aparecer.
  const driverAcceptedAtRef = useRef<number | null>(null);
  const driverNoShowNotifiedRef = useRef(false);

  const handleMatchAcceptAndClose = useCallback(() => {
    setShowPreview(false);
    modals.closeMatchPopup();
    if (isDriverMode && simulatedPassenger) {
      expectedRouteTotalRef.current = simulatedPassenger.routeTotalDurationS;
      setAcceptedPassenger(simulatedPassenger);
      // Se añade a la cola real de pasajeros a bordo — puede haber ya otro
      // camino a su parada, o incluso ya recogido, sin que esto lo pise.
      // Si es un amigo y se editó el total en el propio popup, se manda
      // aquí mismo (no vale llamar antes a setFriendTotal por separado: el
      // estado de React no llegaría a tiempo para este mismo aceptar).
      multiTrip.acceptPassenger(simulatedPassenger, simulatedPassenger.isFriend ? pendingFriendTotal : undefined);
      passengerAcceptedAtRef.current.set(simulatedPassenger.id, Date.now());
      setIsMultiPassengerTripActive(true);
      setTripPassengerHistory((prev) =>
        prev.some((p) => p.id === simulatedPassenger.id) ? prev : [...prev, simulatedPassenger],
      );
    }
    trip.handleMatchAccept();
  }, [modals, trip, isDriverMode, simulatedPassenger, multiTrip, pendingFriendTotal]);

  // El conductor cancela SOLO el tramo de ese pasajero (p. ej. no se
  // presentó) — no toca su propio viaje ni al resto de pasajeros a bordo.
  const handleNoShow = useCallback(
    (passenger: SimulatedPassenger) => {
      if (passenger.realRequestId) {
        supabase.from("trip_passengers").update({ status: "cancelled" }).eq("id", passenger.realRequestId).then(() => {}, () => {});
        supabase.functions
          .invoke("stripe-void-trip", { body: { tripPassengerId: passenger.realRequestId } })
          .then(() => {}, () => {});
      }
      multiTrip.confirmDropoff([passenger.id]);
      if (passenger.realPassengerId && trip.activeTripId) {
        supabase.functions
          .invoke("send-push-notification", {
            body: {
              tripId: trip.activeTripId,
              targetUserId: passenger.realPassengerId,
              title: "Viaje cancelado",
              body: "El conductor no pudo esperar más y canceló tu viaje",
              tag: "no-show-cancelled",
            },
          })
          .then(() => {}, () => {});
      }
      toast({ title: `Viaje de ${passenger.name} cancelado`, duration: 2000 });
    },
    [multiTrip, trip.activeTripId, toast],
  );

  // Sin esto, un pasajero que nunca aparece se quedaba "esperando" para
  // siempre: nada avisaba al conductor de que llevaba ya mucho rato parado
  // en el punto de recogida sin nadie subiéndose.
  const NO_SHOW_TIMEOUT_MS = 10 * 60 * 1000;
  useEffect(() => {
    if (!isDriverMode) return;
    const id = setInterval(() => {
      const now = Date.now();
      for (const { passenger, status } of multiTrip.passengers) {
        if (status !== "waiting_pickup") continue;
        const acceptedAt = passengerAcceptedAtRef.current.get(passenger.id);
        if (!acceptedAt || now - acceptedAt < NO_SHOW_TIMEOUT_MS) continue;
        if (noShowNotifiedRef.current.has(passenger.id)) continue;
        noShowNotifiedRef.current.add(passenger.id);
        toast({
          title: `${passenger.name} lleva más de 10 min sin recoger`,
          description: "¿No se ha presentado?",
          duration: 15000,
          action: (
            <ToastAction altText="Cancelar su viaje" onClick={() => handleNoShow(passenger)}>
              Cancelar su viaje
            </ToastAction>
          ),
        });
      }
    }, 30000);
    return () => clearInterval(id);
  }, [isDriverMode, multiTrip.passengers, toast, handleNoShow]);

  // Compara la ruta real de navegación con la que se verificó al aceptar, más
  // lo que añade cada parada personal (medido aparte, con la misma ruta).
  useEffect(() => {
    const expected = expectedRouteTotalRef.current;
    const current = nav.currentRoute?.duration;
    if (expected == null || current == null) return;
    const detours = Object.values(errandDetours);
    if (detours.length < extraStops.length || detours.some((d) => d == null)) return;
    const errandSeconds = detours.reduce<number>((sum, d) => sum + (d ?? 0) * 60, 0);
    expectedRouteTotalRef.current = null;
    const diffMin = Math.round((current - (expected + errandSeconds)) / 60);
    if (Math.abs(diffMin) >= 2) {
      toast({
        title: "La ruta real ha cambiado",
        description: `${diffMin > 0 ? "+" : ""}${diffMin} min frente a lo verificado (tráfico o posición)`,
        duration: 3000,
      });
    }
  }, [nav.currentRoute, extraStops.length, errandDetours, toast]);

  const handleMatchReject = useCallback(() => {
    setShowPreview(false);
    modals.closeMatchPopup();
    dismissSimPassenger();
    toast({ title: "Solicitud rechazada", description: "Seguirás recibiendo nuevas solicitudes", duration: 1800 });
  }, [modals, dismissSimPassenger, toast]);

  const handlePassengerToggle = useCallback(async () => {
    if (!isPassengerMode) {
      if (!(await requireAuthOrRedirect())) return;
      // Misma exigencia que en modo conductor: sin foto, el conductor que
      // viene a recogerte no puede confirmar que eres tú.
      if (!profile?.avatarUrl) {
        toast({
          title: "Falta tu foto de perfil",
          description: "Súbela en Mi Perfil — hace falta para que puedan reconocerte.",
          variant: "destructive",
          duration: 3500,
        });
        modals.openProfile();
        return;
      }
      // Sin tarjeta guardada no hay forma de que el conductor cobre el
      // viaje — antes esto no se comprobaba nunca y se dejaba pedir un
      // viaje igualmente, así que al conductor le fallaba la retención.
      const { data } = await supabase.functions.invoke("stripe-payment-method-status", { body: {} });
      const hasCard = !!(data as { hasPaymentMethod?: boolean } | null)?.hasPaymentMethod;
      if (!hasCard) {
        toast({
          title: "Añade una tarjeta antes de pedir un viaje",
          description: "Sin una tarjeta guardada, el conductor no podría cobrar tu viaje.",
          variant: "destructive",
          duration: 3500,
        });
        modals.openPassengerSettings();
        return;
      }
    }
    setIsPassengerMode((prev) => {
      const next = !prev;
      if (next) {
        setIsDriverMode(false);
        if (isGroupMode) handleLeaveGroup();
        toast({
          title: "Modo pasajero activado",
          description: "Elige tu destino arriba y buscaremos un conductor que vaya en esa dirección",
          duration: 1800,
        });
      } else {
        driverSim.clearDriver();
      }
      return next;
    });
  }, [isPassengerMode, requireAuthOrRedirect, toast, driverSim, modals, isGroupMode, handleLeaveGroup, profile]);

  // ── Guardado de ajustes del pasajero (origen, para otra persona, programar) ─
  const handlePassengerSettingsSave = useCallback(
    async (settings: PassengerSettingsData) => {
      setIsDoorToDoor(settings.doorToDoor);
      // Antes se guardaban en el formulario y se tiraban aquí mismo — no
      // llegaban a filtrar con qué conductor se emparejaba.
      setPassengerPreferences({
        hasPet: settings.hasPet,
        needsChildSeat: settings.needsChildSeat,
        genderPreference: settings.genderPreference,
      });
      setPassengerTripSetup({
        originText: settings.originText,
        isForOther: settings.isForOther,
        otherPersonName: settings.otherPersonName,
        otherPersonPickup: settings.otherPersonPickup,
        scheduledAt: settings.scheduledAt,
      });

      if (settings.scheduledAt) {
        // Guarda el viaje programado en la nube si hay sesión iniciada
        try {
          const { data: userData } = await supabase.auth.getUser();
          const uid = userData?.user?.id;
          if (uid) {
            await supabase.from("trips").insert({
              driver_id: uid,
              passenger_id: uid,
              status: "scheduled",
              scheduled_at: settings.scheduledAt,
              origin_name: settings.originText || null,
              origin_lat: realUserLocation?.[0] ?? null,
              origin_lng: realUserLocation?.[1] ?? null,
              destination_name: nav.destination || null,
              destination_lat: nav.destinationCoords?.lat ?? null,
              destination_lng: nav.destinationCoords?.lng ?? null,
            });
          }
        } catch {
          /* el viaje programado sigue funcionando en local si falla la nube */
        }
        const when = new Date(settings.scheduledAt).toLocaleString("es-ES", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        });
        toast({ title: "Viaje programado", description: `Buscaremos conductor cerca de las ${when}`, duration: 1800 });
        return;
      }

      toast({ title: "Preferencias aplicadas", description: "Tus preferencias se usarán en la búsqueda", duration: 1800 });
    },
    [toast, realUserLocation, nav.destination, nav.destinationCoords],
  );



  // ── Viaje programado: no buscar conductor hasta que se acerque la hora ──────
  const SCHEDULE_LEAD_MS = 5 * 60 * 1000;
  const isScheduledPending = useMemo(() => {
    void scheduleTick;
    const iso = passengerTripSetup.scheduledAt;
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return !isNaN(t) && t - Date.now() > SCHEDULE_LEAD_MS;
  }, [passengerTripSetup.scheduledAt, scheduleTick, SCHEDULE_LEAD_MS]);

  useEffect(() => {
    if (!passengerTripSetup.scheduledAt) return;
    const id = setInterval(() => setScheduleTick((t) => t + 1), 30000);
    return () => clearInterval(id);
  }, [passengerTripSetup.scheduledAt]);

  // Mismo resultado tanto si te emparejó la búsqueda normal como si entraste
  // por un enlace de invitación (useJoinedTripWatcher, más abajo) — en los
  // dos casos acaba en un SimulatedDriver con datos reales.
  const handleDriverMatched = useCallback(
    (realTripId: string, driver: SimulatedDriver) => {
      driverSim.setRealDriver(driver);
      trip.confirmRealMatch(realTripId);
      driverAcceptedAtRef.current = Date.now();
      driverNoShowNotifiedRef.current = false;
      toast({ title: "Conductor encontrado", description: "Tu conductor va hacia ti", duration: 2000 });
    },
    [driverSim, trip, toast],
  );

  // Lado pasajero de "Programar viaje": vigilado siempre (no solo mientras
  // ese sheet está abierto), para que una reserva aceptada días antes se
  // siga enterando de cuándo el conductor arranca modo conductor para ese
  // viaje — reusa exactamente el mismo flujo de emparejamiento de arriba.
  const myScheduledBookings = useMyScheduledBookings(handleDriverMatched);

  // ── Búsqueda de conductor en modo pasajero: conductores reales cercanos ────
  const driverSearchEnabled =
    isPassengerMode && nav.isNavigating && !trip.showActiveTrip && !isScheduledPending && !driverSim.currentDriver;
  const {
    phase: searchPhase,
    radiusKm: searchRadiusKm,
    retry: retrySearch,
    nearestCandidate: nearestSearchingDriver,
    matchedRequestId,
  } = useRealDriverSearch({
    enabled: driverSearchEnabled,
    userLocation: realUserLocation,
    destination: nav.destinationCoords,
    originName: passengerTripSetup.originText || "Mi ubicación",
    // Nunca el email como nombre visible para el conductor — si no ha
    // puesto su nombre en el perfil, mejor "Pasajero" que su correo.
    passengerName: profile?.fullName || "Pasajero",
    preferences: passengerPreferences,
    onMatched: handleDriverMatched,
  });

  // ── Unido por enlace de invitación: espera a que el conductor acepte ───────
  const [pendingJoinedRowId, setPendingJoinedRowId] = useState<string | null>(null);
  useJoinedTripWatcher(pendingJoinedRowId, (realTripId, driver) => {
    setPendingJoinedRowId(null);
    handleDriverMatched(realTripId, driver);
  });

  // ── Viaje en grupo: los demás coches del mismo grupo ───────────────────────
  const { peers: groupPeers } = useGroupTripPeers({
    groupId,
    ownTripId: trip.activeTripId,
    enabled: isGroupMode && !!groupId,
  });

  const showDriverOnMap = trip.showActiveTrip && trip.activeTripRole === "passenger";

  // Mientras buscas conductor (todavía sin emparejar), enseña en el mapa al
  // más cercano que se haya visto en la última ronda — antes, hasta que no
  // te aceptaban, el mapa no mostraba a nadie más que a ti.
  const nearbySearchingDriverPosition = useMemo(
    () =>
      searchPhase === "searching" && nearestSearchingDriver
        ? { latitude: nearestSearchingDriver.lat, longitude: nearestSearchingDriver.lng }
        : null,
    [searchPhase, nearestSearchingDriver],
  );

  // Si el conductor cancela mientras le esperas, antes te quedabas
  // esperando para siempre sin enterarte — esto vigila la fila `trips` de
  // verdad (inerte para un emparejamiento simulado, que nunca tiene fila
  // real que cambie).
  useEffect(() => {
    if (!showDriverOnMap || !trip.activeTripId) return;
    const channel = supabase
      .channel(`trip-status-${trip.activeTripId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'trips', filter: `id=eq.${trip.activeTripId}` },
        (payload) => {
          const row = payload.new as { status: string };
          if (row.status === 'cancelled') {
            toast({ title: 'El conductor canceló el viaje', variant: 'destructive', duration: 3000 });
            driverSim.clearDriver();
            // cancelOwnPassengerLeg (no handleTripCancel): este último solo
            // libera las retenciones que tenga guardadas simToDbIdRef, una
            // ref en memoria que vive en el dispositivo del CONDUCTOR — en
            // el tuyo está siempre vacía, así que tu propia retención no se
            // soltaba nunca hasta que Stripe lo hacía solo a los 7 días.
            if (matchedRequestId) {
              trip.cancelOwnPassengerLeg(matchedRequestId);
            } else {
              trip.handleTripCancel();
            }
          }
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [showDriverOnMap, trip, driverSim, toast, matchedRequestId]);

  // El precio que ves varía en vivo, no solo al emparejar: el conductor
  // recalcula lo que paga cada uno cada vez que sube o baja alguien del
  // coche (ver recomputeCompensation en useMultiPassengerTrip) y lo
  // escribe en tu propia fila — esto es lo que te lo trae aquí sin que
  // tengas que volver a emparejar ni recargar nada.
  //
  // El desglose completo (receipt) llega por el mismo canal — se guarda
  // aquí para poder enseñar tu propio ticket al terminar el viaje
  // (handleTripEndWithSummary), no solo el total.
  const lastPassengerReceiptRef = useRef<PassengerReceipt | null>(null);
  useEffect(() => {
    if (!showDriverOnMap || !matchedRequestId) return;
    const channel = supabase
      .channel(`request-price-${matchedRequestId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'trip_passengers', filter: `id=eq.${matchedRequestId}` },
        (payload) => {
          const row = payload.new as { price: number | null; receipt: PassengerReceipt | null };
          if (row.price != null) driverSim.updateRealDriverPrice(row.price);
          if (row.receipt) lastPassengerReceiptRef.current = row.receipt;
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [showDriverOnMap, matchedRequestId, driverSim]);

  // Con un viaje activo siempre vas en coche, seas quien lo conduce o quien
  // va de pasajero — antes solo se forzaba "coche" para el conductor, así
  // que si el pasajero había buscado su destino en modo "a pie" (o en
  // bici), la ruta y el tiempo restante del viaje entero se seguían
  // calculando andando, aunque fuera a recogerle un coche. EXCEPTO justo
  // antes de que te recojan (tripStatus "waiting"): ahí todavía vas a pie
  // de verdad hacia el punto de encuentro, así que esa fase concreta sigue
  // respetando el modo real (el efecto de más abajo lo pone a "walking").
  const effectiveTravelMode: TravelMode =
    trip.showActiveTrip && !(trip.activeTripRole === "passenger" && trip.tripStatus === "waiting")
      ? "driving"
      : nav.travelMode;

  // Adónde viene el conductor a buscarte — un punto de encuentro explícito,
  // o tu ubicación real si es puerta a puerta. Antes, puerta a puerta no
  // marcaba nada en el mapa porque trip.meetingPoint se queda a null en ese
  // caso; con esto siempre hay un punto morado que mostrar mientras esperas.
  const passengerPickupPoint =
    trip.activeTripRole === "passenger" && trip.showActiveTrip && trip.tripStatus === "waiting"
      ? trip.meetingPoint ??
        (realUserLocation ? { lat: realUserLocation[0], lng: realUserLocation[1], name: "Tu ubicación" } : null)
      : null;

  // En cuanto el conductor conecta con un punto de encuentro explícito, la
  // navegación a pie del propio pasajero se redirige ahí — antes, si antes
  // de que te emparejaran habías buscado a pie un destino cualquiera (o
  // ninguno), la app te seguía guiando hacia ESE sitio en vez de hacia
  // donde te espera el conductor de verdad. Puerta a puerta (sin
  // meetingPoint explícito) no hay adónde redirigir — el coche viene a ti.
  const navigatedMeetingPointRef = useRef<string | null>(null);
  useEffect(() => {
    if (trip.activeTripRole !== "passenger" || !trip.showActiveTrip || trip.tripStatus !== "waiting" || !trip.meetingPoint) {
      navigatedMeetingPointRef.current = null;
      return;
    }
    const key = `${trip.meetingPoint.lat},${trip.meetingPoint.lng}`;
    if (navigatedMeetingPointRef.current === key) return;
    navigatedMeetingPointRef.current = key;
    nav.handleNavigate(trip.meetingPoint.name, { lat: trip.meetingPoint.lat, lng: trip.meetingPoint.lng }, 'walking');
    // "nav" entero es un objeto nuevo en cada render (no memoizado) — meterlo
    // en las deps dispararía este efecto todo el rato, justo lo que el ref
    // de arriba evita. handleNavigate en sí ya es estable (useCallback).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.activeTripRole, trip.showActiveTrip, trip.tripStatus, trip.meetingPoint, nav.handleNavigate]);

  // Hacia dónde vas TÚ (recogida → tu destino) — para que el conductor
  // simulado se invente viniendo de una zona desde la que recogerte
  // realmente le pille de camino, no de cualquier lado al azar (antes podía
  // aparecer en el sentido contrario a tu destino y el "te recojo porque me
  // pilla de camino" no tenía ningún sentido).
  const travelBearingDeg = useMemo(() => {
    if (!passengerPickupPoint || !nav.destinationCoords) return null;
    return computeBearing([passengerPickupPoint.lat, passengerPickupPoint.lng], nav.destinationCoords);
  }, [passengerPickupPoint, nav.destinationCoords]);

  // El conductor que te ha aceptado es simulado (no hay ningún dispositivo
  // real emitiendo su GPS), así que sin esto driverLocation se quedaba
  // siempre a null para el pasajero y el mapa nunca enseñaba ni al
  // conductor ni la ruta por la que viene — solo el punto de recogida fijo.
  const simulatedDriverPosition = useSimulatedDriverPosition({
    enabled: showDriverOnMap && !!passengerPickupPoint && !!driverSim.currentDriver,
    driverId: driverSim.currentDriver?.id ?? null,
    pickupPoint: passengerPickupPoint,
    distanceMeters: driverSim.currentDriver?.pickupDistanceMeters ?? 0,
    etaMinutes: driverSim.currentDriver?.etaMinutes ?? 5,
    travelBearingDeg,
  });

  // ── Current navigation step (turn-by-turn) ──────────────────────────────────
  // Antes se elegía por el punto de MANIOBRA más cercano en línea recta a
  // donde estás — pero eso ignora el camino real. En una rotonda, por
  // ejemplo, la salida puede quedar geométricamente pegada a la entrada
  // (casi el mismo punto en el mapa, aunque la carretera dé una vuelta
  // entera entre medias y sean pasos distintos), así que el paso "actual"
  // podía saltar al equivocado — y de ahí salían mal los metros hasta la
  // maniobra, los km restantes, todo. Ahora se mide cuánto llevas
  // recorrido A LO LARGO de la ruta (distanceAlongRoute, que proyecta
  // sobre la polilínea real) y se busca en qué paso cae esa distancia —
  // inmune a que dos puntos de maniobra distintos queden cerca en el mapa.
  // Tramo que estás recorriendo AHORA MISMO (el de la carretera en la que
  // ya estás, tras haber hecho su maniobra de entrada) — para la distancia
  // restante/ETA, que necesita sumar lo que queda de ESTE tramo, no del
  // siguiente.
  const travelingLegIndex = useMemo(() => {
    const steps = nav.currentRoute?.steps;
    const coordinates = nav.currentRoute?.coordinates;
    if (!steps?.length || !coordinates?.length || !realUserLocation) return -1;

    const traveled = distanceAlongRoute(realUserLocation, coordinates);
    if (traveled == null) return -1;

    let cumulative = 0;
    for (let i = 0; i < steps.length; i += 1) {
      cumulative += steps[i].distance;
      // El último paso ("llegada") no tiene más distancia después — si ya
      // se superó el acumulado de todos los anteriores, es que estás en él.
      if (traveled < cumulative || i === steps.length - 1) return i;
    }
    return steps.length - 1;
  }, [nav.currentRoute, realUserLocation]);

  // La maniobra a ENSEÑAR (icono, "gira a la derecha", carriles...) es la
  // que viene DESPUÉS del tramo que se está recorriendo — steps[i].distance
  // es la distancia de ESE tramo HASTA la maniobra que lo cierra, así que
  // la maniobra de steps[i] ya quedó atrás (se hizo para ENTRAR en el
  // tramo). Enseñar steps[travelingLegIndex] en vez de steps[travelingLegIndex+1]
  // hacía que apareciera siempre la indicación de un giro ya pasado, con
  // su distancia e icono — el giro de verdad, más cercano, no se veía.
  const currentStepIndex = useMemo(() => {
    const steps = nav.currentRoute?.steps;
    if (!steps?.length || travelingLegIndex < 0) return -1;
    return Math.min(travelingLegIndex + 1, steps.length - 1);
  }, [nav.currentRoute, travelingLegIndex]);

  const currentStep = useMemo(() => {
    const steps = nav.currentRoute?.steps;
    if (!steps?.length || currentStepIndex < 0) return null;
    return steps[currentStepIndex];
  }, [nav.currentRoute, currentStepIndex]);

  // Antes el aviso enseñaba currentStep.distance — la longitud TOTAL y fija
  // de ese tramo, la misma desde que se entra en él hasta que se sale, sin
  // bajar aunque ya casi se haya llegado a la maniobra. Esto es lo que de
  // verdad cuenta: cuánto queda desde donde estás ahora mismo.
  const distanceToManeuver = useMemo(() => {
    if (!currentStep?.maneuver?.location || !realUserLocation) return currentStep?.distance ?? null;
    const [lng, lat] = currentStep.maneuver.location;
    return approxMetersBetween(realUserLocation, [lat, lng]);
  }, [currentStep, realUserLocation]);

  // ── ETA en vivo ──────────────────────────────────────────────────────────
  // nav.dynamicETA es la duración TOTAL calculada la primera vez que se pidió
  // la ruta, y solo se refresca si te desvías >70m del trazado — o sea que
  // mientras conduces sin desviarte, el número se queda congelado desde el
  // origen y no baja aunque ya casi hayas llegado (por eso podía mostrar el
  // doble de lo que decía Google Maps a mitad de trayecto). Aquí se suma
  // solo lo que queda desde el tramo actual en vez del viaje completo.
  const liveETA = useMemo(() => {
    const steps = nav.currentRoute?.steps;
    // travelingLegIndex (no currentStepIndex, que ahora es la maniobra
    // siguiente) — lo que falta por recorrer empieza en el tramo donde
    // estás AHORA, no un tramo por delante, o la distancia/tiempo
    // restantes se quedarían cortos por el tramo entero que ya falta.
    if (!steps?.length || travelingLegIndex < 0) return nav.dynamicETA;
    const remaining = steps.slice(travelingLegIndex);
    const seconds = remaining.reduce((sum, s) => sum + s.duration, 0);
    const meters = remaining.reduce((sum, s) => sum + s.distance, 0);
    return {
      minutes: Math.ceil(seconds / 60),
      distanceKm: (meters / 1000).toFixed(1),
    };
  }, [nav.currentRoute, travelingLegIndex, nav.dynamicETA]);

  const passengerChipStop = useMemo<PassengerStopPill | null>(() => {
    const d = driverSim.currentDriver;
    if (trip.activeTripRole !== "passenger" || !trip.showActiveTrip || !d) return null;
    const dropoffKmStr = liveETA?.distanceKm ?? nav.dynamicETA?.distanceKm;
    return {
      key: "driver",
      passengerId: d.id,
      name: d.name,
      status: trip.tripStatus === "waiting" ? "waiting_pickup" : "in_car",
      pickupEtaMin: d.etaMinutes,
      pickupEtaKm: d.pickupDistanceMeters / 1000,
      dropoffEtaMin: liveETA?.minutes ?? nav.dynamicETA?.minutes,
      dropoffEtaKm: dropoffKmStr != null ? parseFloat(dropoffKmStr) : undefined,
      topLabel: `${d.vehicle.brand} ${d.vehicle.model} · ${d.vehicle.color} · ${d.vehicle.licensePlate}`,
    };
  }, [driverSim.currentDriver, trip.activeTripRole, trip.showActiveTrip, trip.tripStatus, liveETA, nav.dynamicETA]);

  const handlePassengerChipConfirm = useCallback(() => {
    if (trip.tripStatus === "waiting") trip.handlePickup();
    else handleTripEndWithSummary();
  }, [trip, handleTripEndWithSummary]);

  // Cancelar un emparejamiento concreto (antes de subir) no es lo mismo que
  // parar de buscar: se marca 'cancelled' en la base de datos y se suelta al
  // conductor simulado, pero como el destino sigue puesto, la búsqueda
  // vuelve a arrancar sola — justo lo que se espera de "cancelar y seguir
  // buscando otro conductor".
  // Antes esto llamaba a trip.handleTripCancel(), que marca 'cancelled'
  // TODA la fila `trips` — la del conductor, que puede llevar a más gente
  // además de ti. Con un emparejamiento real, matchedRequestId es tu
  // propia fila trip_passengers: solo se cancela esa, se libera tu propia
  // retención, y se avisa al conductor aparte (no se toca su viaje entero).
  const handlePassengerCancel = useCallback(() => {
    if (matchedRequestId) {
      trip.cancelOwnPassengerLeg(matchedRequestId);
      if (driverSim.currentDriver && trip.activeTripId) {
        supabase.functions
          .invoke("send-push-notification", {
            body: {
              tripId: trip.activeTripId,
              targetUserId: driverSim.currentDriver.id,
              title: "Un pasajero canceló",
              body: "Ya no tienes que recogerlo",
              tag: "passenger-cancelled",
            },
          })
          .then(() => {}, () => {});
      }
    } else {
      trip.handleTripCancel();
    }
    driverSim.clearDriver();
  }, [trip, driverSim, matchedRequestId]);

  // Simétrico al aviso de "pasajero no se presentó" del conductor: si el
  // conductor lleva ya mucho rato sin aparecer, antes nadie te lo sugería —
  // podías cancelar a mano en cualquier momento, pero tenías que pensarlo tú.
  useEffect(() => {
    if (trip.activeTripRole !== "passenger" || !trip.showActiveTrip) return;
    const id = setInterval(() => {
      if (trip.tripStatus !== "waiting" || !driverSim.currentDriver) return;
      const acceptedAt = driverAcceptedAtRef.current;
      if (!acceptedAt || Date.now() - acceptedAt < NO_SHOW_TIMEOUT_MS) return;
      if (driverNoShowNotifiedRef.current) return;
      driverNoShowNotifiedRef.current = true;
      toast({
        title: `${driverSim.currentDriver.name} lleva más de 10 min sin aparecer`,
        description: "¿No se ha presentado?",
        duration: 15000,
        action: (
          <ToastAction altText="Cancelar mi viaje" onClick={handlePassengerCancel}>
            Cancelar mi viaje
          </ToastAction>
        ),
      });
    }, 30000);
    return () => clearInterval(id);
  }, [trip.activeTripRole, trip.showActiveTrip, trip.tripStatus, driverSim.currentDriver, toast, handlePassengerCancel, NO_SHOW_TIMEOUT_MS]);

  // Icono de flecha según la maniobra actual (tipo Waze)
  const ManeuverIcon = useMemo(
    () => getManeuverIcon(currentStep?.maneuver?.type, currentStep?.maneuver?.modifier),
    [currentStep],
  );

  // ── Guía por voz (Web Speech API) ───────────────────────────────────────────
  const voice = useVoiceGuidance({
    steps: nav.currentRoute?.steps,
    userLocation: realUserLocation,
    enabled: nav.isNavigating && nav.hasStartedDriving,
    settings: voiceSettings,
    setSettings: setVoiceSettings,
  });

  // La voz empieza silenciada por defecto (los navegadores bloquean el
  // audio automático) — sin este aviso, quien nunca haya tocado el
  // altavoz de arriba no tiene forma de enterarse de que existe, y vive la
  // navegación entera sin ningún "gira a la derecha en 100 metros" hablado.
  const voiceHintShownRef = useRef(false);
  useEffect(() => {
    if (!nav.isNavigating || !voice.isMuted || voiceHintShownRef.current) return;
    voiceHintShownRef.current = true;
    toast({
      title: "¿Sabías que hay indicaciones habladas?",
      description: "Toca el icono de altavoz arriba a la derecha para activarlas.",
      duration: 5000,
    });
  }, [nav.isNavigating, voice.isMuted, toast]);

  // ── Avisos de carretera (radar, policía, accidente...) estilo Waze ────────
  const roadAlerts = useRoadAlerts(!!realUserLocation);

  // Lo que MapView de verdad enseña en el mapa: incluye los radares "de
  // base" (OpenStreetMap, sin fila en road_alerts) y excluye los
  // reportados que aún no tienen suficientes confirmaciones — el aviso de
  // voz/banner de abajo tiene que avisar exactamente de esos mismos, ni
  // más (uno sin confirmar que a lo mejor no existe) ni menos (un radar
  // de base que sí se ve en el mapa pero aquí se quedaría mudo).
  const [visibleRoadAlerts, setVisibleRoadAlerts] = useState<RoadAlert[]>([]);

  // Antes, si Overpass (radares oficiales de OpenStreetMap) fallaba de
  // verdad (sin red, servidores caídos...) esto se quedaba mudo, igual que
  // si la zona simplemente no tuviera ningún radar — imposible saber cuál
  // de las dos pasaba sin mirar la consola. Un aviso solo la PRIMERA vez
  // que cambia a cada estado (no en cada repetición del mismo).
  //
  // TEMPORAL: también avisa en 'ok'/'empty' (no solo 'error') mientras se
  // diagnostica por qué no aparecen radares en el móvil sin acceso a la
  // consola — quitar los dos toasts de abajo (dejando solo el de 'error')
  // en cuanto se confirme la causa real.
  const lastOfficialRadarsStatusRef = useRef<string | null>(null);
  const handleOfficialRadarsStatusChange = useCallback(
    (status: OfficialRadarsStatus, count: number) => {
      const key = `${status}:${count}`;
      if (key === lastOfficialRadarsStatusRef.current) return;
      lastOfficialRadarsStatusRef.current = key;
      if (status === 'error') {
        toast({
          title: 'No se pudieron comprobar los radares de la zona',
          description: 'Revisa tu conexión — los avisos de otros conductores seguirán funcionando.',
          duration: 4000,
        });
      } else if (status === 'empty') {
        toast({ title: '[Debug] Radares: consulta OK, 0 resultados en esta zona', duration: 4000 });
      } else if (status === 'ok') {
        toast({ title: `[Debug] Radares: ${count} encontrados en esta zona`, duration: 4000 });
      }
    },
    [toast],
  );

  // Para el botón de "activar brújula": MapView intenta pedir el permiso
  // solo al primer toque sobre el mapa, pero eso es invisible — si el
  // aviso nativo de iOS nunca llega a salir (navegador sin soporte,
  // permiso ya denegado antes...) hace falta un botón explícito para
  // reintentarlo, que además se oculta solo en cuanto ya está concedido.
  const [compassPermissionState, setCompassPermissionState] = useState<'unknown' | 'granted' | 'denied' | 'unsupported'>('unknown');
  const handleRequestCompassPermission = useCallback(async () => {
    const fn = (window as any).__mapRequestCompassPermission as (() => Promise<boolean>) | undefined;
    if (!fn) return;
    const granted = await fn();
    if (granted) {
      toast({ title: 'Brújula activada', duration: 3000 });
    } else {
      toast({
        title: 'No se pudo activar la brújula',
        description: 'Revisa en Ajustes del iPhone > Safari (o esta app) que el acceso a Movimiento y orientación esté permitido.',
        duration: 6000,
      });
    }
  }, [toast]);

  // Avisa (voz + banner) al acercarte a uno — antes no había nada de esto,
  // solo la ruta y el tráfico que ya da Mapbox. Aproximación sencilla a
  // propósito: distancia recta a tu posición actual, no proyectada sobre
  // la ruta — a la distancia a la que esto avisa (600m) es buena suficiente
  // y evita tener que repetir el cálculo de nearestPointOnRoute aquí.
  const warnedAlertIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!nav.isNavigating || !realUserLocation) return;
    for (const alert of visibleRoadAlerts) {
      if (warnedAlertIdsRef.current.has(alert.id)) continue;
      const dist = approxMetersBetween(realUserLocation, [alert.lat, alert.lng]);
      if (dist > ROAD_ALERT_WARN_DISTANCE_M[alert.kind]) continue;
      warnedAlertIdsRef.current.add(alert.id);
      const label = ROAD_ALERT_LABEL[alert.kind];
      toast({ title: `${label} a ${Math.round(dist)}m`, duration: 4000 });
      voice.speak(`${label} cerca`, { isAlert: true });
    }
  }, [nav.isNavigating, realUserLocation, visibleRoadAlerts, toast, voice]);

  // Parar desde el botón rojo cierra el viaje igual que el fin normal (con
  // valoración de los pasajeros) si lo había; luego corta la navegación.
  const handleStopNavigation = useCallback(() => {
    voice.cancelSpeech();
    if (trip.showActiveTrip || tripPassengerHistory.length > 0) {
      handleTripEndWithSummary();
    }
    nav.handleStopNavigation();
    dismissSimPassenger();
    driverSim.clearDriver();
    setAcceptedPassenger(null);
    setExtraStops([]);
    voiceHintShownRef.current = false;
    (window as any).__mapCenterOnUser?.();
  }, [voice, nav, trip.showActiveTrip, tripPassengerHistory.length, handleTripEndWithSummary, dismissSimPassenger, driverSim]);

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    // Toda la app se diseñó como una pantalla de móvil fija — en una
    // tablet/ordenador los controles se quedaban pegados a cada esquina
    // con un hueco enorme de mapa vacío en medio. En vez de rehacer cada
    // panel para pantallas anchas, se centra el mismo diseño de siempre
    // en una columna con ancho de móvil; en un móvil de verdad (más
    // estrecho que ese máximo) esto no cambia nada.
    //
    // El "transform" en el marco interior no es decorativo: en CSS, eso
    // convierte a ese div en el "contenedor" de cualquier descendiente con
    // position:fixed (como GpsStatusBanner o el aviso de ubicación) — sin
    // él, esos avisos seguirían pegándose a los bordes de toda la ventana
    // del navegador en vez de a los del marco centrado.
    <div className="fixed inset-0 bg-background flex items-center justify-center overflow-hidden">
      <div className="relative h-full w-full max-w-[480px] overflow-hidden sm:shadow-2xl [transform:translateZ(0)]">
      <ErrorBoundary>
      <Suspense fallback={<div className="absolute inset-0 bg-background" />}>
      <MapView
        destination={mapDestination}
        showRoute={nav.isNavigating || (trip.showActiveTrip && trip.activeTripRole === "driver")}
        driverLocation={driverLocation ?? simulatedDriverPosition ?? nearbySearchingDriverPosition}
        driverLocationHistory={locationHistory}
        showDriverMarker={showDriverOnMap || !!nearbySearchingDriverPosition}
        groupPeers={groupPeers}
        mapStyleId={mapStyleId}
        isNavigating={nav.isNavigating}
        travelMode={effectiveTravelMode}
        waypointMarkers={mapWaypointMarkers}
        intermediateRouteWaypoints={intermediateRouteWaypoints}
        purpleUntilStop={extraStops[0] ?? null}
        meetingPoint={passengerPickupPoint}
        driverPickupPoint={passengerPickupPoint}
        onRouteUpdate={nav.setCurrentRoute}
        onRouteError={handleRouteError}
        onRouteLoadingChange={nav.setIsRouteLoading}
        simulatedPosition={null}
        simulatedHeading={null}
        onUserLocationUpdate={setRealUserLocation}
        onGpsStatusChange={setGpsStatus}
        onFollowingChange={setIsFollowingMap}
        onSpeedChange={setSpeedInfo}
        upcomingManeuverType={currentStep?.maneuver?.type}
        upcomingManeuverModifier={currentStep?.maneuver?.modifier}
        distanceToManeuver={distanceToManeuver}
        previewWaypoints={previewWaypoints}
        roadAlerts={roadAlerts.alerts}
        onConfirmRoadAlert={roadAlerts.confirmAlert}
        onVisibleRoadAlertsChange={setVisibleRoadAlerts}
        onOfficialRadarsStatusChange={handleOfficialRadarsStatusChange}
        onCompassPermissionChange={setCompassPermissionState}
        showAllRadars={showAllRadars}
      >
        {/* Top Bar */}
        <GpsStatusBanner status={gpsStatus} />

        {/* Viaje habitual o puntual, ANTES de su hora — un toque para
            empezarlo. En cuanto llega la hora exacta esto ya no se
            muestra: el efecto de arriba lo arranca solo sin preguntar. */}
        {upcomingTripOffer && !upcomingTripOffer.autoStart && (
          <div
            className="absolute left-3 right-3 z-20 flex justify-center pointer-events-none"
            style={{ top: overlayTop(112) }}
          >
            <div className="glass-strong rounded-xl px-3 py-2.5 flex items-center gap-2 pointer-events-auto max-w-sm">
              <CalendarClock className="w-4 h-4 text-primary shrink-0" />
              <p className="text-xs text-foreground flex-1">
                ¿Vas a <span className="font-semibold">{upcomingTripOffer.name}</span> ahora?
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[11px] px-2 shrink-0"
                onClick={upcomingTripOffer.dismiss}
              >
                Ahora no
              </Button>
              <Button
                variant="driver"
                size="sm"
                className="h-6 text-[11px] px-2 shrink-0"
                onClick={() => {
                  nav.handleNavigate(upcomingTripOffer.name, { lat: upcomingTripOffer.lat, lng: upcomingTripOffer.lng });
                  upcomingTripOffer.dismiss();
                }}
              >
                Iniciar viaje
              </Button>
            </div>
          </div>
        )}
        <NavTopBar
          onOpenMenu={modals.openSettingsMenu}
          onOpenSearch={handleOpenDestinationSearch}
          destination={nav.destination}
          isNavigating={nav.isNavigating}
          travelMode={effectiveTravelMode}
          isRouteLoading={nav.isRouteLoading}
          hasKnownLocation={!!realUserLocation}
          voiceSettings={voiceSettings}
          onVoiceSettingsChange={setVoiceSettings}
          onStopNavigation={handleStopNavigation}
          savedPlaces={savedPlaces.places}
          onSelectSavedPlace={handleSelectSavedPlace}
          onManageSavedPlaces={() => { setSavedPlacesInitialKind(null); setShowSavedPlaces(true); }}
          onAddSavedPlaceKind={handleAddSavedPlaceKind}
        />

        {/* Buscando conductor (modo pasajero) — antes no había ningún aviso
            mientras se esperaba, ni manera de saber si se había ampliado el
            radio o si ya no había nadie cerca. */}
        {driverSearchEnabled &&
          (searchPhase === "searching" || searchPhase === "not_found") && (
          <div
            className="absolute left-3 right-3 z-20 flex justify-center pointer-events-none"
            style={{ top: overlayTop(112) }}
          >
            <div className="glass-strong rounded-xl px-3 py-2 flex items-center gap-2 pointer-events-auto max-w-sm">
              {searchPhase === "searching" ? (
                <>
                  <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
                  <p className="text-xs text-foreground flex-1">
                    Buscando conductor cerca{searchRadiusKm > REAL_SEARCH_RADIUS_KM.initial ? " (radio ampliado)" : ""}…
                  </p>
                  <Button variant="ghost" size="sm" className="h-6 text-[11px] px-2 shrink-0" onClick={handleStopNavigation}>
                    Cancelar
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-xs text-foreground flex-1">No hemos encontrado conductores cerca.</p>
                  <Button variant="outline" size="sm" className="h-6 text-[11px] px-2 shrink-0" onClick={retrySearch}>
                    Reintentar
                  </Button>
                  <Button variant="ghost" size="sm" className="h-6 text-[11px] px-2 shrink-0" onClick={handleStopNavigation}>
                    Cancelar
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Paradas personales activas — chip por cada una con su cruz para
            quitarla; no hace falta abrir ningún menú para gestionarlas. */}
        {extraStops.length > 0 && (
          // top-40, no top-16: a esa altura ya está el aviso de navegación
          // (NavigationOverlays), que ahora es más alto por el icono grande.
          <div
            className="absolute left-3 right-3 z-10 flex flex-wrap gap-1.5 pointer-events-none"
            style={{ top: overlayTop(160) }}
          >
            {extraStops.map((stop) => (
              <button
                key={stop.id}
                onClick={() => handleRemoveExtraStop(stop.id)}
                className="pointer-events-auto flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-[11px] font-medium text-white shadow-lg"
                style={{ background: "hsl(190, 80%, 42%)" }}
                aria-label={`Quitar parada: ${stop.name}`}
              >
                <span className="truncate max-w-[120px]">{stop.name}</span>
                {errandDetours[`errand-${stop.id}`] != null && (
                  <span className="text-[10px] opacity-80 shrink-0">+{errandDetours[`errand-${stop.id}`]} min</span>
                )}
                <X className="w-3 h-3 shrink-0" />
              </button>
            ))}
          </div>
        )}

        {/* Añadir parada — lupa en la esquina inferior izquierda, siempre
            visible, haya o no ruta activa (antes solo aparecía navegando).
            Sin ruta activa, "añadir parada" no tiene a qué engancharse —
            handleOpenAddStopSearch abre entonces el buscador normal de
            destino en su lugar. */}
        <div className="fixed left-3 z-30 pointer-events-none" style={{ bottom: overlayBottom(OVERLAY_BOTTOM_PX.addStopButton) }}>
          <Button
            variant="glass"
            size="icon"
            className="pointer-events-auto rounded-full shadow-lg"
            onClick={handleOpenAddStopSearch}
            aria-label="Añadir parada"
          >
            <Search className="w-5 h-5 text-primary" />
          </Button>
        </div>

        <NavigationOverlays
          isNavigating={nav.isNavigating}
          showActiveTrip={trip.showActiveTrip}
          isDriverMode={isDriverMode}
          activeTripRole={trip.activeTripRole}
          tripStatus={effectiveTripStatus}
          hasPassenger={effectiveHasPassenger}
          hasStartedDriving={nav.hasStartedDriving}
          currentStep={currentStep}
          distanceToManeuver={distanceToManeuver}
          ManeuverIcon={ManeuverIcon}
          currentLeg={effectiveCurrentLeg}
          currentTargetName={effectiveCurrentTarget?.name ?? null}
          dynamicETA={liveETA}
          detourMinutes={bannerDetourMinutes > 0 ? bannerDetourMinutes : null}
          driverSeats={driverSettings.seats}
          driverMaxDetour={driverSettings.maxDetour}
          activeVehiclePlate={vehicles.activeVehicle?.licensePlate}
        />


        <BottomActionBar
          showStartDrivingCta={nav.isNavigating && !nav.hasStartedDriving && !trip.showActiveTrip}
          onStartDriving={nav.startDriving}
          isDriverMode={isDriverMode}
          onDriverToggle={handleDriverToggle}
          onOpenDriverSettings={modals.openDriverSettings}
          isPassengerMode={isPassengerMode}
          onPassengerToggle={handlePassengerToggle}
          onOpenPassengerSettings={modals.openPassengerSettings}
          isGroupMode={isGroupMode}
          onGroupToggle={handleGroupToggle}
          onOpenGroupSheet={() => setShowGroupSheet(true)}
          speedInfo={speedInfo}
          roadAlertLocation={realUserLocation}
          onReportRoadAlert={roadAlerts.reportAlert}
          compassPermissionGranted={compassPermissionState === 'granted'}
          onRequestCompassPermission={handleRequestCompassPermission}
          onCycleMapStyle={handleCycleMapStyle}
          tripId={trip.activeTripId}
          showAllRadars={showAllRadars}
          onRadarsToggle={handleRadarsToggle}
        />
      </MapView>
      </Suspense>
      </ErrorBoundary>

      <AlertDialog open={showRadarsExplainer} onOpenChange={setShowRadarsExplainer}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ver todos los radares del mapa</AlertDialogTitle>
            <AlertDialogDescription>
              Si lo activas, verás en el mapa todos los radares de la zona visible, útil para
              planear una ruta mejor. Si lo dejas apagado (opción por defecto), los avisos de
              radar por voz y en pantalla te saltan igualmente cuando te acercas a uno, pero no
              se dibujan todos los radares en el mapa, solo los que tienes cerca o en tu ruta.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowAllRadars(true);
                setShowRadarsExplainer(false);
              }}
            >
              Activar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Active Trip View */}
      <AnimatePresence>
        <ActiveTripView
          isOpen={trip.showActiveTrip}
          onClose={handleTripEndWithSummary}
          userRole={trip.activeTripRole}
          tripStatus={effectiveTripStatus}
          onPickup={handleActiveTripPickupAction}
          pickupEta={pickupEta}
          dropoffEta={dropoffEta}
          tripData={activeTripData}
          hasMoreStops={multiStops.length > 0}
        />
      </AnimatePresence>

      {passengerChipStop && (
        <StopConfirmButtons
          stops={[passengerChipStop]}
          pendingKeys={NO_PENDING_KEYS}
          onConfirm={handlePassengerChipConfirm}
          leadingAction={
            passengerChipStop.status === "waiting_pickup"
              ? { onClick: handlePassengerCancel, label: "Cancelar viaje" }
              : undefined
          }
        />
      )}

      {trip.showActiveTrip && trip.activeTripRole === "driver" && (
        <StopConfirmButtons
          stops={passengerStopPills}
          pendingKeys={pendingStopKeys}
          onConfirm={handleStopButtonConfirm}
        />
      )}

      {/* Aviso de "centrar ubicación" — a petición del usuario: el mapa ya
          se re-centra solo a los 20s de arrastrarlo o tocar el zoom, pero
          mientras tanto no había ninguna pista en pantalla de que el punto
          azul ya no está en el centro, solo el botón de siempre en la
          esquina sin ningún aviso. Centrado abajo, a la misma altura que
          los modos conductor/pasajero y el zoom (no más arriba, como
          antes) — el icono fijo de la esquina se queda donde estaba. */}
      {!isFollowingMap && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-30 flex justify-center"
          style={{ bottom: overlayBottom(OVERLAY_BOTTOM_PX.cornerControls) }}
        >
          <button
            type="button"
            onClick={() => (window as any).__mapCenterOnUser?.()}
            className="glass-strong rounded-full px-3 py-1.5 flex items-center gap-1.5 border border-primary/30 pointer-events-auto"
          >
            <Locate className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-medium text-foreground">Centrar ubicación</span>
          </button>
        </div>
      )}

      {/* Total compensado por ahora en este viaje — centrado abajo, junto a
          la tarjeta de cancelar/destino (la esquina inferior derecha ahora
          es de los botones fijos de zoom/centrar). Antes, cuando llegaba
          una solicitud nueva, salía una barra en mitad de la pantalla con
          el viaje en curso; ahora esa barra desaparece del todo y este
          total persistente la sustituye. */}
      {trip.showActiveTrip && trip.activeTripRole === "driver" && totalTripCompensation > 0 && (
        <div className="fixed left-1/2 -translate-x-1/2 z-30 pointer-events-none" style={{ bottom: overlayBottom(OVERLAY_BOTTOM_PX.compensatedBadge) }}>
          <div className="glass-strong rounded-full px-3 py-1.5 flex items-center gap-1.5 border border-success/30">
            <span className="text-[9px] text-muted-foreground">Compensado</span>
            <span className="text-sm font-bold text-success">+{totalTripCompensation.toFixed(2)}€</span>
          </div>
        </div>
      )}

      {/* Lo que te va a costar — el pasajero no tenía ningún equivalente a
          la chapa "Compensado" del conductor, así que nunca veía cuánto le
          iban a cobrar. Calculado por el conductor con la gente que vaya
          de verdad a bordo en el momento de aceptarte: baja si ya hay más
          pasajeros compartiendo el coche. */}
      {trip.showActiveTrip && trip.activeTripRole === "passenger" && !!driverSim.currentDriver && driverSim.currentDriver.totalPrice > 0 && (
        <div className="fixed left-1/2 -translate-x-1/2 z-30 pointer-events-none" style={{ bottom: overlayBottom(OVERLAY_BOTTOM_PX.compensatedBadge) }}>
          <div className="glass-strong rounded-full px-3 py-1.5 flex items-center gap-1.5 border border-primary/30">
            <span className="text-[9px] text-muted-foreground">Tu viaje</span>
            <span className="text-sm font-bold text-primary">{driverSim.currentDriver.totalPrice.toFixed(2)}€</span>
          </div>
        </div>
      )}

      {/* Modals */}
      <NavigationSearch
        isOpen={modals.showNavigationSearch}
        onClose={modals.closeNavigationSearch}
        onNavigate={nav.handleNavigate}
        onPreviewPlace={(name, coords) => setPreviewPlace({ name, lat: coords.lat, lng: coords.lng })}
        userLocation={realUserLocation}
        travelMode={nav.travelMode}
        onTravelModeChange={nav.setTravelMode}
        mode={searchMode}
        onAddStop={handleAddStop}
        savedPlaces={savedPlaces.places}
      />

      {previewPlace && (
        <Suspense fallback={null}>
          <DestinationPreview
            place={previewPlace}
            onClose={() => setPreviewPlace(null)}
            onGo={(p) => {
              nav.handleNavigate(p.name, { lat: p.lat, lng: p.lng }, nav.travelMode);
              setPreviewPlace(null);
            }}
          />
        </Suspense>
      )}


      <PassengerSettingsSheet
        isOpen={modals.showPassengerSettings}
        onClose={modals.closePassengerSettings}
        userLocation={realUserLocation}
        onSave={handlePassengerSettingsSave}
        initialPreferences={{
          hasPet: passengerPreferences.hasPet,
          needsChildSeat: passengerPreferences.needsChildSeat,
          doorToDoor: isDoorToDoor,
          genderPreference: passengerPreferences.genderPreference,
        }}
      />

      <DriverSettingsSheet
        isOpen={modals.showDriverSettings}
        onClose={modals.closeDriverSettings}
        initialSettings={driverSettings}
        tripId={trip.activeTripId}
        costPerKm={liveCostPerKm ?? vehicles.activeVehicle?.costPerKm}
        fuelPriceInfo={(() => {
          const vehicle = vehicles.activeVehicle;
          if (!vehicle || !fuelPricesAlongRoute) return null;
          const pricePerLiter =
            vehicle.fuelType === "diesel" ? fuelPricesAlongRoute.dieselA
            : vehicle.fuelType === "gasoline" || vehicle.fuelType === "hybrid" ? fuelPricesAlongRoute.gasoline95
            : null;
          if (pricePerLiter == null) return null;
          return { pricePerLiter, stationCount: fuelPricesAlongRoute.stationCount };
        })()}
        onSave={(settings) => {
          setDriverSettings({
            seats: settings.seats,
            maxDetour: settings.maxDetour,
            acceptsPets: settings.acceptsPets,
            hasChildSeat: settings.hasChildSeat,
            doorToDoor: settings.doorToDoor,
            genderPreference: settings.genderPreference,
          });
          toast({
            title: "Ajustes guardados",
            description: `${settings.seats} plazas, desvío máx. ${settings.maxDetour} min`,
            duration: 1800,
          });
        }}
        onOpenRecurringTrips={() => {
          modals.closeDriverSettings();
          setShowRecurringTrips(true);
        }}
      />

      <RecurringTripsSheet
        isOpen={showRecurringTrips}
        onClose={() => setShowRecurringTrips(false)}
        currentDestination={nav.isNavigating && nav.destinationCoords ? nav.destinationCoords : null}
        currentLocation={realUserLocation}
        recurring={recurringTrips}
        scheduled={scheduledTrips}
        myBookings={myScheduledBookings}
        passengerName={profile?.fullName || "Pasajero"}
      />

      <SavedPlacesSheet
        isOpen={showSavedPlaces}
        onClose={() => { setShowSavedPlaces(false); setSavedPlacesInitialKind(null); }}
        currentLocation={realUserLocation}
        places={savedPlaces}
        initialKind={savedPlacesInitialKind}
      />

      <JoinTripSheet
        isOpen={showJoinTrip}
        onClose={() => setShowJoinTrip(false)}
        userLocation={realUserLocation}
        onJoined={(tripPassengerId) => {
          setIsDriverMode(false);
          setIsPassengerMode(true);
          setPendingJoinedRowId(tripPassengerId);
        }}
      />

      <SpotifyJamSheet
        isOpen={showMusicSheet}
        onClose={() => setShowMusicSheet(false)}
        tripId={trip.activeTripId}
      />

      <GroupTripSheet
        isOpen={showGroupSheet}
        onClose={() => setShowGroupSheet(false)}
        tripId={trip.activeTripId}
        groupId={groupId}
        groupCode={groupCode}
        peers={groupPeers}
        onGroupCreated={(newGroupId, code) => { setGroupId(newGroupId); setGroupCode(code); }}
        onGroupJoined={(joinedGroupId) => setGroupId(joinedGroupId)}
        onLeaveGroup={() => { handleLeaveGroup(); setShowGroupSheet(false); }}
      />

      <MatchPopup
        isOpen={modals.showMatchPopup}
        onAccept={handleMatchAcceptAndClose}
        onReject={handleMatchReject}
        matchData={currentMatchData}
        onFriendTotalChange={setPendingFriendTotal}
      />

      <SettingsMenu
        isOpen={modals.showSettingsMenu}
        onClose={modals.closeSettingsMenu}
        onNavigate={handleMenuNavigate}
        userName={profile?.fullName || authEmail || "Sin cuenta"}
        userSubtitle={!isAuthenticated ? "Inicia sesión" : isUserVerified ? "Verificado" : "Sin verificar"}
        avatarUrl={profile?.avatarUrl ?? null}
        userVerified={isUserVerified}
        isAuthenticated={isAuthenticated}
        tripCount={driverTripCount + passengerTripCount}
        onLogout={handleLogout}
      />

      <ProfileSection isOpen={modals.showProfile} onClose={modals.closeProfile} />
      <TripHistory isOpen={modals.showHistory} onClose={modals.closeHistory} />
      <WalletSection isOpen={modals.showWallet} onClose={modals.closeWallet} />
      <HelpSection
        isOpen={modals.showHelp}
        onClose={modals.closeHelp}
        tripId={trip.activeTripId}
        otherParty={
          isDriverMode
            ? multiTrip.passengers
                .filter((p) => p.passenger.realPassengerId)
                .map((p) => ({ id: p.passenger.realPassengerId!, name: p.passenger.name }))
            : driverSim.currentDriver
              ? [{ id: driverSim.currentDriver.id, name: driverSim.currentDriver.name }]
              : []
        }
      />
      <SecuritySection isOpen={modals.showSecurity} onClose={modals.closeSecurity} />

      <RatingModal
        isOpen={trip.showRating}
        onClose={trip.closeRating}
        onSubmit={async (results) => {
          // Antes prometía un 10% de descuento por valorar a todos — no hay
          // ningún sistema de descuentos detrás, era una promesa falsa (ver
          // el mismo aviso ya corregido dentro de RatingModal).
          const tripId = lastTripSummary?.tripId;
          const targets = lastTripSummary?.targets ?? [];
          if (tripId) {
            const { data: userData } = await supabase.auth.getUser();
            const raterId = userData?.user?.id;
            // Sin realUserId no hay a quién guardarle la valoración (viaje
            // simulado/autocobro de prueba) — se omite esa fila sin más,
            // no es un error.
            const rows = raterId
              ? results
                  .map((r) => {
                    const target = targets.find((t) => t.id === r.id);
                    if (!target?.realUserId) return null;
                    return {
                      trip_id: tripId,
                      rater_id: raterId,
                      rated_user_id: target.realUserId,
                      stars: r.rating,
                      review: r.review ?? null,
                    };
                  })
                  .filter((r): r is NonNullable<typeof r> => r != null)
              : [];
            if (rows.length > 0) {
              supabase.from('ratings').insert(rows).then(() => {}, () => {});
            }
          }
          toast({
            title: "¡Gracias por tu valoración!",
            description: "Ayuda a que el resto sepa con quién va a compartir trayecto.",
            duration: 2200,
          });
        }}
        targets={lastTripSummary?.targets ?? []}
        tripInfo={lastTripSummary?.tripInfo ?? ""}
        totalSaved={lastTripSummary?.totalSaved}
        receiptLines={lastTripSummary?.receiptLines ?? []}
        viewerRole={lastTripSummary?.viewerRole ?? "driver"}
        onSubmitAppRating={async (rating, review) => {
          const { data: userData } = await supabase.auth.getUser();
          const userId = userData?.user?.id;
          // Sin sesión real (viaje simulado/de prueba) no hay a quién
          // guardarle la valoración — se omite sin más, no es un error.
          if (userId) {
            await supabase.from("app_ratings").insert({
              user_id: userId,
              trip_id: lastTripSummary?.tripId ?? null,
              stars: rating,
              review: review ?? null,
            });
          }
          toast({
            title: "¡Gracias por valorar VIMATCH!",
            description: "Tu opinión nos ayuda a mejorar la app.",
            duration: 2200,
          });
        }}
      />

      <OnboardingTour enabled={isAuthenticated} />

      <VehicleManager
        isOpen={showVehicleManager}
        onClose={() => {
          // Si venía de "Viaje en grupo" pidiendo elegir vehículo primero
          // y se cierra sin completar, que no se quede armado para la
          // próxima vez que se active el modo conductor por otro motivo.
          pendingGroupAfterDriverRef.current = false;
          setShowVehicleManager(false);
        }}
        vehicles={vehicles.vehicles}
        activeVehicleId={vehicles.activeVehicleId}
        onAdd={vehicles.addVehicle}
        onRemove={vehicles.removeVehicle}
        onVerify={handleVehicleVerify}
        onSelect={vehicles.selectActiveVehicle}
        mode={vehicleSelectMode}
        onConfirmSelect={handleVehicleSelected}
      />
      </div>
    </div>
  );
};

export default Index;
