import { useState, lazy, Suspense } from 'react';
import { Loader2, Clock, MapPin, LocateFixed, ChevronDown, ChevronUp, Search, ArrowLeft, ArrowRight, Star, User, CheckCircle2, Map as MapIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { useToast } from '@/components/ui/use-toast';
import { MAPBOX_TOKEN } from '@/lib/mapboxConfig';
import PlacePicker, { type PickedPlace } from '@/components/PlacePicker';
const MapLocationPicker = lazy(() => import('@/components/MapLocationPicker'));
import { useScheduledRideSearch, type ScheduledRideCandidate } from '@/hooks/useScheduledRideSearch';
import type { useMyScheduledBookings, MyScheduledBooking } from '@/hooks/useMyScheduledBookings';

interface ScheduledRideSearchPanelProps {
  currentLocation?: [number, number] | null;
  passengerName: string;
  myBookings: ReturnType<typeof useMyScheduledBookings>;
}

type Step = 'search' | 'results' | 'requests';

function toLocalDatetimeValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultDesiredValue(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() + 30, 0, 0);
  return toLocalDatetimeValue(d);
}

function formatDepartureAt(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);
  const time = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 0) return `Hoy · ${time}`;
  if (diffDays === 1) return `Mañana · ${time}`;
  return `${d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} · ${time}`;
}

function bookingStatusLabel(status: MyScheduledBooking['status']): string {
  switch (status) {
    case 'requested':
      return 'Esperando a que el conductor acepte…';
    case 'waiting_pickup':
      return 'Plaza confirmada — te avisaremos el día del viaje';
    case 'rejected':
      return 'El conductor no ha aceptado esta vez';
    case 'cancelled':
      return 'Reserva cancelada';
    default:
      return '';
  }
}

const TOLERANCE_OPTIONS = [
  { value: 30, label: '±30 min' },
  { value: 60, label: '±1 h' },
  { value: 120, label: '±2 h' },
];

/**
 * Lado pasajero de "Programar viaje": busca a petición expresa (fecha/hora
 * elegidas, no automático) viajes programados/habituales que coincidan con
 * la ruta Y el horario — a diferencia del buscador en vivo de conductores
 * cercanos, aquí se reserva con antelación, con fianza.
 *
 * Tres pantallas independientes (no todo apilado en un solo formulario):
 * 'search' (formulario), 'results' (lo que devuelve el botón Buscar) y
 * 'requests' (el estado de las plazas ya pedidas) — cada una sustituye a
 * la anterior en vez de amontonarse debajo.
 */
const ScheduledRideSearchPanel = ({ currentLocation, passengerName, myBookings }: ScheduledRideSearchPanelProps) => {
  const { toast } = useToast();
  const { rides, loading, error, search } = useScheduledRideSearch();

  const [step, setStep] = useState<Step>(() => (myBookings.bookings.length > 0 ? 'requests' : 'search'));
  const [origin, setOrigin] = useState<PickedPlace | null>(null);
  const [locatingOrigin, setLocatingOrigin] = useState(false);
  const [destination, setDestination] = useState<PickedPlace | null>(null);
  const [desiredAt, setDesiredAt] = useState(defaultDesiredValue());
  const [showSettings, setShowSettings] = useState(false);
  const [toleranceMinutes, setToleranceMinutes] = useState(60);
  const [includeDetour, setIncludeDetour] = useState(true);
  const [searched, setSearched] = useState(false);
  const [mapPickerTarget, setMapPickerTarget] = useState<'origin' | 'destination' | null>(null);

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

  const handleSearch = () => {
    if (!origin || !destination) return;
    setSearched(true);
    setStep('results');
    search(origin, destination, {
      desiredAt: new Date(desiredAt).toISOString(),
      toleranceMinutes,
      includeDetour,
    });
  };

  const handleRequest = async (candidate: ScheduledRideCandidate) => {
    if (!origin || !destination) return;
    const result = await myBookings.requestSeat(candidate, { passengerName, origin, destination });
    if (!result.ok) {
      toast({ title: 'No se pudo pedir la plaza', description: result.error, variant: 'destructive', duration: 3500 });
      return;
    }
    setStep('requests');
  };

  if (step === 'requests') {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-foreground">Mis solicitudes</p>
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setStep('search')}>
            Buscar otro viaje
          </Button>
        </div>
        {myBookings.bookings.length === 0 && (
          <p className="text-xs text-muted-foreground text-center py-4">No tienes ninguna solicitud en curso.</p>
        )}
        {myBookings.bookings.map((b) => (
          <div key={b.tripPassengerId} className="glass-strong rounded-xl px-3 py-2.5 flex items-center gap-2">
            {b.status === 'requested' && <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-foreground truncate">{b.destinationName ?? 'Viaje programado'}</p>
              <p className="text-[11px] text-muted-foreground">{bookingStatusLabel(b.status)}</p>
            </div>
            {(b.status === 'requested' || b.status === 'waiting_pickup') && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[11px] px-2 shrink-0"
                onClick={() => myBookings.cancel(b.tripPassengerId)}
              >
                Cancelar
              </Button>
            )}
          </div>
        ))}
      </div>
    );
  }

  if (step === 'results') {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setStep('search')}
          className="flex items-center gap-1 text-xs text-muted-foreground"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Volver a buscar
        </button>

        {loading && (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="w-5 h-5 text-primary animate-spin" />
          </div>
        )}

        {error && <p className="text-xs text-destructive">{error}</p>}

        {searched && !loading && rides.length === 0 && !error && (
          <p className="text-xs text-muted-foreground text-center py-4">No hay viajes que coincidan con esa ruta y horario.</p>
        )}

        {!loading && rides.length > 0 && (
          <div className="space-y-2.5">
            {rides.map((r) => (
              <div key={`${r.kind}-${r.id}-${r.departureAt}`} className="glass-strong rounded-2xl p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar className="w-14 h-14 shrink-0">
                    {r.driverAvatarUrl && <AvatarImage src={r.driverAvatarUrl} alt={r.driverName} />}
                    <AvatarFallback className="bg-primary/20">
                      <User className="w-7 h-7 text-primary" />
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold text-foreground truncate">{r.driverName}</p>
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                      {r.driverRating.toFixed(1)}
                    </p>
                  </div>
                  <p className="text-lg font-bold text-foreground shrink-0">{(r.estimatedPriceCents / 100).toFixed(2)}€</p>
                </div>

                <div className="flex items-center gap-1.5 text-sm text-foreground">
                  <Clock className="w-4 h-4 shrink-0 text-muted-foreground" />
                  {formatDepartureAt(r.departureAt)}
                  {r.timeMatch ? (
                    <span className="flex items-center gap-1 text-[11px] text-success ml-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Coincide con tu horario
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground ml-1">Horario distinto al buscado</span>
                  )}
                </div>

                {r.detourKm > 0 && (
                  <p className="text-xs text-amber-500">
                    Desvío +{r.detourKm.toFixed(1)}km
                    {r.matchedPickupName ? ` · recogida en ${r.matchedPickupName}` : ''}
                    {r.matchedDropoffName ? ` · te deja en ${r.matchedDropoffName}` : ''}
                  </p>
                )}

                <Button
                  variant="driver"
                  className="w-full"
                  disabled={myBookings.requesting}
                  onClick={() => handleRequest(r)}
                >
                  Pedir plaza
                </Button>
              </div>
            ))}
          </div>
        )}

        {myBookings.bookings.length > 0 && (
          <button
            type="button"
            onClick={() => setStep('requests')}
            className="w-full flex items-center justify-between glass rounded-lg px-3 py-2 text-xs text-foreground"
          >
            <span>Ver mis solicitudes ({myBookings.bookings.length})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {myBookings.bookings.length > 0 && (
        <button
          type="button"
          onClick={() => setStep('requests')}
          className="w-full flex items-center justify-between glass rounded-lg px-3 py-2 text-xs text-foreground"
        >
          <span>Tienes {myBookings.bookings.length} solicitud(es) en curso</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      )}

      <div>
        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
          Origen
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
            {locatingOrigin ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <LocateFixed className="w-4 h-4 mr-1.5" />}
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
          placeholder="¿Desde dónde sales?"
          initialValue={origin?.name ?? ''}
          onSelect={setOrigin}
          userLocation={currentLocation}
          currentCoords={origin ? [origin.lat, origin.lng] : null}
        />
      </div>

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
      </div>

      {mapPickerTarget && (
        <Suspense fallback={null}>
          <MapLocationPicker
            isOpen={!!mapPickerTarget}
            onClose={() => setMapPickerTarget(null)}
            onConfirm={(picked) => {
              if (mapPickerTarget === 'origin') setOrigin(picked);
              else setDestination(picked);
              setMapPickerTarget(null);
            }}
            initialCenter={currentLocation}
          />
        </Suspense>
      )}

      <div>
        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
          <Clock className="w-3.5 h-3.5" />
          Fecha y hora deseadas
        </label>
        <input
          type="datetime-local"
          value={desiredAt}
          onChange={(e) => setDesiredAt(e.target.value)}
          className="w-full px-3 py-2.5 bg-muted rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      <button
        type="button"
        onClick={() => setShowSettings((v) => !v)}
        className="flex items-center gap-1 text-xs text-muted-foreground"
      >
        Ajustes de búsqueda
        {showSettings ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {showSettings && (
        <div className="glass rounded-lg p-3 space-y-3">
          <div>
            <p className="text-[11px] text-muted-foreground mb-1.5">Tolerancia horaria</p>
            <div className="flex gap-1.5 bg-muted/50 rounded-lg p-1">
              {TOLERANCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setToleranceMinutes(opt.value)}
                  className={cn(
                    'flex-1 py-1.5 rounded-md text-xs font-medium transition-colors',
                    toleranceMinutes === opt.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIncludeDetour((v) => !v)}
            className="w-full flex items-center justify-between gap-2"
          >
            <span className="text-[11px] text-foreground text-left">Incluir también viajes con desvío pagado</span>
            <span
              role="switch"
              aria-checked={includeDetour}
              className={cn('w-9 h-5 rounded-full transition-colors relative shrink-0', includeDetour ? 'bg-primary' : 'bg-muted-foreground/30')}
            >
              <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform', includeDetour ? 'translate-x-[18px]' : 'translate-x-0.5')} />
            </span>
          </button>
        </div>
      )}

      <Button variant="driver" className="w-full" disabled={!origin || !destination || loading} onClick={handleSearch}>
        {loading ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Search className="w-4 h-4 mr-1.5" />}
        Buscar
      </Button>
    </div>
  );
};

export default ScheduledRideSearchPanel;
