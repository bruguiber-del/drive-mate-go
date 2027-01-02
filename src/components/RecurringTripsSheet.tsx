import { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { Plus, Trash2, Pencil, Clock, MapPin, Navigation, LocateFixed, Loader2, Repeat, CalendarDays, Users, Lock, Car, User, ArrowLeft, X, Map as MapIcon, Route as RouteIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useToast } from '@/components/ui/use-toast';
import { MAPBOX_TOKEN } from '@/lib/mapboxConfig';
import type { useRecurringTrips, NewRecurringTrip, RecurringTrip, TripStop } from '@/hooks/useRecurringTrips';
import type { useScheduledTrips, NewScheduledTrip, ScheduledTrip } from '@/hooks/useScheduledTrips';
import PlacePicker, { type PickedPlace } from '@/components/PlacePicker';
const MapLocationPicker = lazy(() => import('@/components/MapLocationPicker'));
const RoutePreviewMap = lazy(() => import('@/components/RoutePreviewMap'));
import ScheduledTripRequestsList from '@/components/ScheduledTripRequestsList';
import ScheduledRideSearchPanel from '@/components/ScheduledRideSearchPanel';
import type { useMyScheduledBookings } from '@/hooks/useMyScheduledBookings';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';

interface RecurringTripsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Destino puesto ahora mismo en el navegador — se usa para rellenar el
   *  formulario por defecto, como se pidió explícitamente. */
  currentDestination?: { name: string; lat: number; lng: number } | null;
  /** Ubicación GPS real, para "Usar mi ubicación actual" como punto de salida. */
  currentLocation?: [number, number] | null;
  /** Misma instancia que usa el aviso de "¿vas a X ahora?" en Index — una
   *  llamada propia aquí no compartiría estado con esa, así que un viaje
   *  recién programado nunca llegaría a verlo el aviso. */
  recurring: ReturnType<typeof useRecurringTrips>;
  scheduled: ReturnType<typeof useScheduledTrips>;
  /** Lado pasajero: buscar/pedir plaza en un viaje de otro conductor — vive
   *  siempre montado en Index (no solo mientras este sheet está abierto),
   *  para que una reserva ya aceptada se siga vigilando aunque se cierre. */
  myBookings: ReturnType<typeof useMyScheduledBookings>;
  passengerName: string;
}

const DAY_LABELS = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
const DAY_FULL = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function formatDays(days: number[]): string {
  if (days.length === 7) return 'Todos los días';
  const sorted = [...days].sort();
  // Lunes a viernes es el caso más común — lo reconoce como tal en vez de
  // enumerar los 5 días.
  if (sorted.length === 5 && [1, 2, 3, 4, 5].every((d) => sorted.includes(d))) return 'Lunes a viernes';
  return sorted.map((d) => DAY_LABELS[d]).join(', ');
}

function formatScheduledDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);
  const time = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 0) return `Hoy · ${time}`;
  if (diffDays === 1) return `Mañana · ${time}`;
  return `${d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} · ${time}`;
}

/** 'YYYY-MM-DDTHH:mm' en hora local, para el input datetime-local. */
function toLocalDatetimeValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Mañana a las 9:00 por defecto, para un viaje puntual nuevo. */
function defaultOnceValue(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return toLocalDatetimeValue(d);
}

function nowLocalValue(): string {
  return toLocalDatetimeValue(new Date());
}

const RecurringTripsSheet = ({ isOpen, onClose, currentDestination, currentLocation, recurring, scheduled, myBookings, passengerName }: RecurringTripsSheetProps) => {
  const { toast } = useToast();
  // Al abrir "Programar viaje" siempre se empieza por el selector — nunca
  // se recuerda el último rol elegido, para no dejar a alguien en el
  // formulario de pasajero sin querer.
  const [role, setRole] = useState<'driver' | 'passenger' | null>(null);
  useEffect(() => {
    if (isOpen) setRole(null);
  }, [isOpen]);

  const [showForm, setShowForm] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'weekly' | 'once'>('weekly');

  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [time, setTime] = useState('08:00');
  const [onceAt, setOnceAt] = useState(defaultOnceValue());
  const [destination, setDestination] = useState<PickedPlace | null>(
    currentDestination ? { name: currentDestination.name, lat: currentDestination.lat, lng: currentDestination.lng } : null,
  );
  const [origin, setOrigin] = useState<PickedPlace | null>(null);
  const [locatingOrigin, setLocatingOrigin] = useState(false);
  // Paradas intermedias, en el orden en que se añaden (recogida → destino)
  // — permiten que un pasajero fuera del origen/destino directo coincida
  // igualmente si cae cerca de alguna.
  const [stops, setStops] = useState<TripStop[]>([]);
  // Por defecto se acepta compartir coche — algunos conductores quieren
  // programar un viaje solo para ellos, sin que ningún pasajero lo vea ni
  // pueda pedir plaza en él.
  const [acceptsPassengers, setAcceptsPassengers] = useState(true);
  const [saving, setSaving] = useState(false);
  // null = formulario para AÑADIR un viaje nuevo; con valor = editando uno
  // ya guardado (antes solo se podía borrar y volver a crearlo entero para
  // cambiar cualquier cosa, destino incluido).
  const [editing, setEditing] = useState<{ id: string; kind: 'weekly' | 'once' } | null>(null);

  const isAuthenticated = recurring.isAuthenticated;

  // Captura la ubicación real AHORA (no un modo abstracto "en directo" sin
  // nada que mostrar) — se resuelve a una dirección legible con la misma
  // geocodificación que ya usa la app.
  const handleUseCurrentLocation = async () => {
    if (!currentLocation) {
      toast({ title: 'Esperando tu ubicación GPS', description: 'Inténtalo de nuevo en unos segundos', duration: 2500 });
      return;
    }
    setLocatingOrigin(true);
    const [lat, lng] = currentLocation;
    try {
      const params = new URLSearchParams({ access_token: MAPBOX_TOKEN, language: 'es', limit: '1' });
      const res = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?${params.toString()}`);
      const data = await res.json();
      const name = data?.features?.[0]?.place_name ?? 'Tu ubicación actual';
      setOrigin({ name, lat, lng });
    } catch {
      setOrigin({ name: 'Tu ubicación actual', lat, lng });
    } finally {
      setLocatingOrigin(false);
    }
  };

  const toggleDay = (d: number) => {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  };

  const resetForm = () => {
    setRepeatMode('weekly');
    setDays([1, 2, 3, 4, 5]);
    setTime('08:00');
    setOnceAt(defaultOnceValue());
    setDestination(
      currentDestination ? { name: currentDestination.name, lat: currentDestination.lat, lng: currentDestination.lng } : null,
    );
    setOrigin(null);
    setStops([]);
    setStopPickerOpen(false);
    setAcceptsPassengers(true);
    setEditing(null);
    setShowForm(false);
  };

  const openEditRecurring = (t: RecurringTrip) => {
    setEditing({ id: t.id, kind: 'weekly' });
    setRepeatMode('weekly');
    setDays(t.daysOfWeek);
    setTime(t.departureTime);
    setDestination({ name: t.destinationName, lat: t.destinationLat, lng: t.destinationLng });
    setOrigin(t.originName && t.originLat != null && t.originLng != null ? { name: t.originName, lat: t.originLat, lng: t.originLng } : null);
    setStops(t.stops);
    setAcceptsPassengers(t.acceptsPassengers);
    setShowForm(true);
  };

  const openEditScheduled = (t: ScheduledTrip) => {
    setEditing({ id: t.id, kind: 'once' });
    setRepeatMode('once');
    setOnceAt(toLocalDatetimeValue(new Date(t.scheduledAt)));
    setDestination({ name: t.destinationName, lat: t.destinationLat, lng: t.destinationLng });
    setOrigin(t.originName && t.originLat != null && t.originLng != null ? { name: t.originName, lat: t.originLat, lng: t.originLng } : null);
    setStops(t.stops);
    setAcceptsPassengers(t.acceptsPassengers);
    setShowForm(true);
  };

  const [stopPickerOpen, setStopPickerOpen] = useState(false);
  const [mapPickerTarget, setMapPickerTarget] = useState<'origin' | 'destination' | 'stop' | null>(null);
  const [showRoutePreview, setShowRoutePreview] = useState(false);
  // Ver el mismo comentario/arreglo en SavedPlacesSheet.tsx: al cerrar o
  // confirmar el mapa a pantalla completa, el propio botón tocado se
  // desmonta de golpe, el foco cae a <body>, y Radix lo lee como "el foco
  // salió del panel" y cierra el Drawer solo. Con esta ref se ignora
  // mientras el mapa esté abierto o se acabe de cerrar.
  const ignoreOutsideDismissRef = useRef(false);
  const closeMapPicker = () => {
    ignoreOutsideDismissRef.current = true;
    setMapPickerTarget(null);
    setTimeout(() => { ignoreOutsideDismissRef.current = false; }, 400);
  };
  const closeRoutePreview = () => {
    ignoreOutsideDismissRef.current = true;
    setShowRoutePreview(false);
    setTimeout(() => { ignoreOutsideDismissRef.current = false; }, 400);
  };
  const addStop = (place: PickedPlace) => {
    setStops((prev) => [...prev, { lat: place.lat, lng: place.lng, name: place.name }]);
    setStopPickerOpen(false);
  };
  const removeStop = (index: number) => {
    setStops((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    if (!destination) return;
    if (repeatMode === 'weekly' && days.length === 0) return;
    if (repeatMode === 'once' && !onceAt) return;
    setSaving(true);
    try {
      if (repeatMode === 'weekly') {
        const payload: NewRecurringTrip = {
          destinationName: destination.name,
          destinationLat: destination.lat,
          destinationLng: destination.lng,
          departureTime: time,
          daysOfWeek: days,
          acceptsPassengers,
          stops,
          ...(origin ? { originName: origin.name, originLat: origin.lat, originLng: origin.lng } : {}),
        };
        if (editing?.kind === 'weekly') {
          await recurring.updateTrip(editing.id, payload);
          toast({ title: 'Viaje habitual actualizado', duration: 1800 });
        } else {
          await recurring.addTrip(payload);
          toast({ title: 'Viaje habitual guardado', duration: 1800 });
        }
      } else {
        const payload: NewScheduledTrip = {
          destinationName: destination.name,
          destinationLat: destination.lat,
          destinationLng: destination.lng,
          scheduledAt: new Date(onceAt).toISOString(),
          acceptsPassengers,
          stops,
          ...(origin ? { originName: origin.name, originLat: origin.lat, originLng: origin.lng } : {}),
        };
        if (editing?.kind === 'once') {
          await scheduled.updateTrip(editing.id, payload);
          toast({ title: 'Viaje actualizado', duration: 1800 });
        } else {
          await scheduled.addTrip(payload);
          toast({ title: 'Viaje programado', duration: 1800 });
        }
      }
      resetForm();
    } catch (err) {
      // Antes este error se descartaba en silencio: el botón "Guardar"
      // parecía no hacer nada y el viaje no quedaba guardado en ningún sitio.
      toast({
        title: 'No se pudo guardar',
        description: err instanceof Error ? err.message : 'Inténtalo de nuevo',
        duration: 4000,
      });
    } finally {
      setSaving(false);
    }
  };

  // shouldScaleBackground=false: ver el mismo comentario en
  // SavedPlacesSheet — sin esto, el MapLocationPicker que se abre desde
  // aquí (más abajo) sale con el mapa en blanco.
  return (
    <Drawer
      open={isOpen}
      // Ver el mismo comentario en SavedPlacesSheet.tsx: vaul sobrescribe
      // por dentro el onFocusOutside que se le pase a DrawerContent, así
      // que ese filtro nunca se llegaba a ejecutar. Aquí, en el punto
      // final de verdad, se ignora el cierre mientras la ref esté activa.
      onOpenChange={(open) => {
        if (!open && !ignoreOutsideDismissRef.current) onClose();
      }}
      shouldScaleBackground={false}
    >
      {/* h fija (no max-h): que ocupe toda la pantalla y el contenido quede
          arriba, en vez de un sheet que se encoge a su contenido y deja
          medio mapa visible por encima (como pasaba con los resultados de
          búsqueda, que son cortos). */}
      <DrawerContent
        className="h-[92vh] bg-background border-border"
        // Ver el mismo arreglo/comentario en SavedPlacesSheet.tsx.
        onPointerDownOutside={(e) => {
          if (ignoreOutsideDismissRef.current || (e.target as HTMLElement | null)?.closest('[data-fullscreen-map-overlay]')) {
            e.preventDefault();
          }
        }}
      >
        <div className="overflow-y-auto px-4 pb-6">
          <DrawerHeader className="px-0 pt-2 pb-3">
            {role !== null && (
              <button
                type="button"
                onClick={() => setRole(null)}
                className="flex items-center gap-1 text-xs text-muted-foreground mb-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Cambiar
              </button>
            )}
            <DrawerTitle className="text-lg font-bold text-foreground">
              {role === 'passenger' ? 'Buscar un viaje programado' : 'Programar viaje'}
            </DrawerTitle>
            <p className="text-xs text-muted-foreground mt-1">
              {role === 'passenger'
                ? 'Reserva con antelación una plaza en el viaje habitual o puntual de otro conductor.'
                : 'Trayectos que repites cada semana, o uno puntual para un día concreto.'}
            </p>
          </DrawerHeader>

          {role === null ? (
            <div className="grid grid-cols-2 gap-3 py-4">
              <button
                type="button"
                onClick={() => setRole('driver')}
                className="aspect-square rounded-2xl glass flex flex-col items-center justify-center gap-2 hover:bg-primary/10 transition-colors"
              >
                <Car className="w-8 h-8 text-primary" />
                <span className="text-sm font-bold text-foreground">CONDUCTOR</span>
                <span className="text-[11px] text-muted-foreground text-center px-3">Programa un viaje tuyo</span>
              </button>
              <button
                type="button"
                onClick={() => setRole('passenger')}
                className="aspect-square rounded-2xl glass flex flex-col items-center justify-center gap-2 hover:bg-primary/10 transition-colors"
              >
                <User className="w-8 h-8 text-primary" />
                <span className="text-sm font-bold text-foreground">PASAJERO</span>
                <span className="text-[11px] text-muted-foreground text-center px-3">Busca una plaza</span>
              </button>
            </div>
          ) : role === 'passenger' ? (
            !isAuthenticated ? (
              <div className="glass rounded-xl p-6 text-center">
                <p className="text-sm text-muted-foreground">Inicia sesión para buscar un viaje.</p>
              </div>
            ) : (
              <ScheduledRideSearchPanel currentLocation={currentLocation} myBookings={myBookings} passengerName={passengerName} />
            )
          ) : !isAuthenticated ? (
            <div className="glass rounded-xl p-6 text-center">
              <p className="text-sm text-muted-foreground">Inicia sesión para programar tus viajes.</p>
            </div>
          ) : (
            <>
              <ScheduledTripRequestsList />

              {!recurring.loading && recurring.trips.length > 0 && (
                <div className="mb-4">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                    Viajes habituales
                  </p>
                  <div className="space-y-2">
                    {recurring.trips.map((t) => (
                      <div key={t.id} className="glass rounded-xl p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-foreground truncate">{t.destinationName}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {formatDays(t.daysOfWeek)} · {t.departureTime}
                            </p>
                            <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
                              <Navigation className="w-3 h-3 shrink-0" />
                              {t.originName ?? 'Desde tu ubicación en ese momento'}
                            </p>
                            <p className="text-[11px] mt-0.5 flex items-center gap-1 text-muted-foreground">
                              {t.acceptsPassengers ? (
                                <><Users className="w-3 h-3 shrink-0" /> Acepta pasajeros</>
                              ) : (
                                <><Lock className="w-3 h-3 shrink-0" /> Solo para ti</>
                              )}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-2 shrink-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-medium text-muted-foreground">
                                {t.active ? 'Activo' : 'Pausado'}
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={t.active}
                                aria-label={t.active ? 'Pausar viaje habitual' : 'Activar viaje habitual'}
                                onClick={() => recurring.toggleActive(t.id, !t.active)}
                                className={cn(
                                  'w-9 h-5 rounded-full transition-colors relative shrink-0',
                                  t.active ? 'bg-primary' : 'bg-muted-foreground/30',
                                )}
                              >
                                <span
                                  className={cn(
                                    'absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform',
                                    t.active ? 'translate-x-[18px]' : 'translate-x-0.5',
                                  )}
                                />
                              </button>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-medium text-muted-foreground">
                                {t.acceptsPassengers ? 'Con plazas' : 'Solo yo'}
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={t.acceptsPassengers}
                                aria-label={t.acceptsPassengers ? 'Dejar de aceptar pasajeros' : 'Aceptar pasajeros'}
                                onClick={() => recurring.toggleAcceptsPassengers(t.id, !t.acceptsPassengers)}
                                className={cn(
                                  'w-9 h-5 rounded-full transition-colors relative shrink-0',
                                  t.acceptsPassengers ? 'bg-primary' : 'bg-muted-foreground/30',
                                )}
                              >
                                <span
                                  className={cn(
                                    'absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform',
                                    t.acceptsPassengers ? 'translate-x-[18px]' : 'translate-x-0.5',
                                  )}
                                />
                              </button>
                            </div>
                            <div className="flex items-center gap-1">
                              <Button variant="ghost" size="icon-sm" className="h-6 w-6" onClick={() => openEditRecurring(t)} aria-label="Editar viaje habitual">
                                <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
                              </Button>
                              <Button variant="ghost" size="icon-sm" className="h-6 w-6" onClick={() => recurring.removeTrip(t.id)} aria-label="Borrar viaje habitual">
                                <Trash2 className="w-3.5 h-3.5 text-destructive" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!scheduled.loading && scheduled.trips.length > 0 && (
                <div className="mb-4">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                    Viajes puntuales
                  </p>
                  <div className="space-y-2">
                    {scheduled.trips.map((t) => (
                      <div key={t.id} className="glass rounded-xl p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-foreground truncate">{t.destinationName}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{formatScheduledDate(t.scheduledAt)}</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
                              <Navigation className="w-3 h-3 shrink-0" />
                              {t.originName ?? 'Desde tu ubicación en ese momento'}
                            </p>
                            <p className="text-[11px] mt-0.5 flex items-center gap-1 text-muted-foreground">
                              {t.acceptsPassengers ? (
                                <><Users className="w-3 h-3 shrink-0" /> Acepta pasajeros</>
                              ) : (
                                <><Lock className="w-3 h-3 shrink-0" /> Solo para ti</>
                              )}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-2 shrink-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-medium text-muted-foreground">
                                {t.acceptsPassengers ? 'Con plazas' : 'Solo yo'}
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={t.acceptsPassengers}
                                aria-label={t.acceptsPassengers ? 'Dejar de aceptar pasajeros' : 'Aceptar pasajeros'}
                                onClick={() => scheduled.toggleAcceptsPassengers(t.id, !t.acceptsPassengers)}
                                className={cn(
                                  'w-9 h-5 rounded-full transition-colors relative shrink-0',
                                  t.acceptsPassengers ? 'bg-primary' : 'bg-muted-foreground/30',
                                )}
                              >
                                <span
                                  className={cn(
                                    'absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform',
                                    t.acceptsPassengers ? 'translate-x-[18px]' : 'translate-x-0.5',
                                  )}
                                />
                              </button>
                            </div>
                            <div className="flex items-center gap-1">
                              <Button variant="ghost" size="icon-sm" className="h-6 w-6" onClick={() => openEditScheduled(t)} aria-label="Editar viaje">
                                <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
                              </Button>
                              <Button variant="ghost" size="icon-sm" className="h-6 w-6" onClick={() => scheduled.cancelTrip(t.id)} aria-label="Cancelar viaje">
                                <Trash2 className="w-3.5 h-3.5 text-destructive" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!showForm ? (
                <Button variant="outline" className="w-full" onClick={() => setShowForm(true)}>
                  <Plus className="w-4 h-4 mr-1.5" />
                  Añadir viaje
                </Button>
              ) : (
                <div className="glass rounded-xl p-4 space-y-4">
                  {editing && (
                    <p className="text-xs font-semibold text-primary -mb-1">Editando viaje</p>
                  )}
                  {/* Cambiar entre "cada semana"/"solo una vez" al EDITAR
                      cambiaría de tabla entera (viaje habitual <-> puntual),
                      así que se deja fijo a como ya estaba guardado. */}
                  <div className="flex gap-1.5 bg-muted/50 rounded-lg p-1">
                    <button
                      type="button"
                      disabled={!!editing}
                      onClick={() => setRepeatMode('weekly')}
                      className={cn(
                        'flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-50',
                        repeatMode === 'weekly' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      Se repite cada semana
                    </button>
                    <button
                      type="button"
                      disabled={!!editing}
                      onClick={() => setRepeatMode('once')}
                      className={cn(
                        'flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-50',
                        repeatMode === 'once' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      <CalendarDays className="w-3.5 h-3.5" />
                      Solo una vez
                    </button>
                  </div>

                  {repeatMode === 'weekly' ? (
                    <>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                          Días de la semana
                        </label>
                        <div className="flex gap-1.5">
                          {DAY_LABELS.map((label, d) => (
                            <button
                              key={d}
                              type="button"
                              aria-label={DAY_FULL[d]}
                              onClick={() => toggleDay(d)}
                              className={cn(
                                'w-9 h-9 rounded-full text-xs font-bold transition-colors',
                                days.includes(d)
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted text-muted-foreground',
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                          <Clock className="w-3.5 h-3.5" />
                          Hora de salida
                        </label>
                        <input
                          type="time"
                          value={time}
                          onChange={(e) => setTime(e.target.value)}
                          className="w-full px-3 py-2.5 bg-muted rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                        <CalendarDays className="w-3.5 h-3.5" />
                        Fecha y hora
                      </label>
                      <input
                        type="datetime-local"
                        value={onceAt}
                        min={nowLocalValue()}
                        onChange={(e) => setOnceAt(e.target.value)}
                        className="w-full px-3 py-2.5 bg-muted rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                    </div>
                  )}

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                      <MapPin className="w-3.5 h-3.5" />
                      Destino
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-full justify-start mb-2"
                      onClick={() => setMapPickerTarget('destination')}
                    >
                      <MapIcon className="w-4 h-4 mr-1.5" />
                      Elegir en el mapa
                    </Button>
                    <PlacePicker
                      placeholder="O busca una dirección..."
                      initialValue={destination?.name ?? ''}
                      onSelect={setDestination}
                      userLocation={currentLocation}
                      currentCoords={destination ? [destination.lat, destination.lng] : null}
                    />
                    {currentDestination && !destination && (
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Sugerencia: el destino que tienes puesto ahora, {currentDestination.name}.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                      Punto de salida
                    </label>
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="justify-start"
                        disabled={locatingOrigin}
                        onClick={handleUseCurrentLocation}
                      >
                        {locatingOrigin ? (
                          <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                        ) : (
                          <LocateFixed className="w-4 h-4 mr-1.5" />
                        )}
                        Mi ubicación
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="justify-start"
                        onClick={() => setMapPickerTarget('origin')}
                      >
                        <MapIcon className="w-4 h-4 mr-1.5" />
                        Elegir en el mapa
                      </Button>
                    </div>
                    <PlacePicker
                      placeholder="O busca una dirección fija..."
                      initialValue={origin?.name ?? ''}
                      onSelect={setOrigin}
                      userLocation={currentLocation}
                      currentCoords={origin ? [origin.lat, origin.lng] : null}
                    />
                    {origin && (
                      <p className="text-[11px] text-muted-foreground mt-1 truncate">Saldrás desde: {origin.name}</p>
                    )}
                    {!origin && (
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Si no eliges nada, se recoge desde donde estés en ese momento.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                      Paradas en el camino (opcional)
                    </label>
                    {stops.length > 0 && (
                      <div className="space-y-1.5 mb-2">
                        {stops.map((s, i) => (
                          <div key={`${s.lat}-${s.lng}-${i}`} className="flex items-center gap-2 bg-muted/40 rounded-lg px-2.5 py-1.5">
                            <span className="text-[11px] font-semibold text-muted-foreground shrink-0">{i + 1}.</span>
                            <span className="text-xs text-foreground truncate flex-1">{s.name}</span>
                            <Button variant="ghost" size="icon-sm" className="h-6 w-6 shrink-0" onClick={() => removeStop(i)} aria-label="Quitar parada">
                              <X className="w-3.5 h-3.5 text-destructive" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {stopPickerOpen ? (
                      <div className="space-y-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="w-full justify-start"
                          onClick={() => setMapPickerTarget('stop')}
                        >
                          <MapIcon className="w-4 h-4 mr-1.5" />
                          Elegir en el mapa
                        </Button>
                        <PlacePicker
                          placeholder="O busca una parada..."
                          initialValue=""
                          onSelect={addStop}
                          userLocation={currentLocation}
                        />
                      </div>
                    ) : (
                      <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setStopPickerOpen(true)}>
                        <Plus className="w-3.5 h-3.5 mr-1.5" />
                        Añadir parada
                      </Button>
                    )}
                    <p className="text-[11px] text-muted-foreground mt-1">
                      En el orden en que las harás, de recogida a destino — un pasajero que no esté en tu ruta directa podrá coincidir igual si cae cerca de alguna.
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={!destination}
                    onClick={() => setShowRoutePreview(true)}
                  >
                    <RouteIcon className="w-4 h-4 mr-1.5" />
                    Previsualizar ruta
                  </Button>

                  <div className="flex items-center justify-between gap-2 glass rounded-lg px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
                        {acceptsPassengers ? <Users className="w-3.5 h-3.5 shrink-0" /> : <Lock className="w-3.5 h-3.5 shrink-0" />}
                        Aceptar pasajeros
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {acceptsPassengers
                          ? 'Otros podrán verlo y pedir plaza.'
                          : 'Viaje solo para ti — nadie lo verá ni podrá pedir plaza.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={acceptsPassengers}
                      aria-label={acceptsPassengers ? 'Dejar de aceptar pasajeros' : 'Aceptar pasajeros'}
                      onClick={() => setAcceptsPassengers((v) => !v)}
                      className={cn(
                        'w-9 h-5 rounded-full transition-colors relative shrink-0',
                        acceptsPassengers ? 'bg-primary' : 'bg-muted-foreground/30',
                      )}
                    >
                      <span
                        className={cn(
                          'absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform',
                          acceptsPassengers ? 'translate-x-[18px]' : 'translate-x-0.5',
                        )}
                      />
                    </button>
                  </div>

                  <div className="flex gap-2 pt-1">
                    <Button variant="ghost" className="flex-1" onClick={resetForm} disabled={saving}>
                      Cancelar
                    </Button>
                    <Button
                      variant="driver"
                      className="flex-1"
                      onClick={handleSave}
                      disabled={saving || !destination || (repeatMode === 'weekly' ? days.length === 0 : !onceAt)}
                    >
                      {editing ? 'Guardar cambios' : 'Guardar'}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DrawerContent>

      {mapPickerTarget && (
        <Suspense fallback={null}>
          <MapLocationPicker
            isOpen={!!mapPickerTarget}
            onClose={closeMapPicker}
            onConfirm={(picked) => {
              if (mapPickerTarget === 'destination') setDestination(picked);
              else if (mapPickerTarget === 'origin') setOrigin(picked);
              else if (mapPickerTarget === 'stop') addStop(picked);
              closeMapPicker();
            }}
            initialCenter={currentLocation}
          />
        </Suspense>
      )}

      {showRoutePreview && destination && (
        <Suspense fallback={null}>
          <RoutePreviewMap
            isOpen={showRoutePreview}
            onClose={closeRoutePreview}
            origin={origin}
            stops={stops}
            destination={destination}
          />
        </Suspense>
      )}
    </Drawer>
  );
};

export default RecurringTripsSheet;
