import { useState } from 'react';
import { Loader2, X, Clock, MapPin, LocateFixed, ChevronDown, ChevronUp, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useToast } from '@/components/ui/use-toast';
import { MAPBOX_TOKEN } from '@/lib/mapboxConfig';
import PlacePicker, { type PickedPlace } from '@/components/PlacePicker';
import { useScheduledRideSearch, type ScheduledRideCandidate } from '@/hooks/useScheduledRideSearch';
import type { useMyScheduledBookings } from '@/hooks/useMyScheduledBookings';

interface ScheduledRideSearchPanelProps {
  currentLocation?: [number, number] | null;
  passengerName: string;
  myBookings: ReturnType<typeof useMyScheduledBookings>;
}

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
 */
const ScheduledRideSearchPanel = ({ currentLocation, passengerName, myBookings }: ScheduledRideSearchPanelProps) => {
  const { toast } = useToast();
  const { rides, loading, error, search } = useScheduledRideSearch();

  const [origin, setOrigin] = useState<PickedPlace | null>(null);
  const [locatingOrigin, setLocatingOrigin] = useState(false);
  const [destination, setDestination] = useState<PickedPlace | null>(null);
  const [desiredAt, setDesiredAt] = useState(defaultDesiredValue());
  const [showSettings, setShowSettings] = useState(false);
  const [toleranceMinutes, setToleranceMinutes] = useState(60);
  const [includeDetour, setIncludeDetour] = useState(true);
  const [searched, setSearched] = useState(false);
  const [requestedId, setRequestedId] = useState<string | null>(null);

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
    setRequestedId(null);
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
    setRequestedId(result.tripPassengerId);
  };

  const requestedBooking = requestedId ? myBookings.bookings.find((b) => b.tripPassengerId === requestedId) : null;

  return (
    <div className="space-y-3">
      <div>
        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
          Origen
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full justify-start mb-2"
          disabled={locatingOrigin}
          onClick={handleUseCurrentLocation}
        >
          {locatingOrigin ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <LocateFixed className="w-4 h-4 mr-1.5" />}
          Usar mi ubicación actual
        </Button>
        <PlacePicker placeholder="¿Desde dónde sales?" initialValue={origin?.name ?? ''} onSelect={setOrigin} userLocation={currentLocation} />
      </div>

      <div>
        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
          <MapPin className="w-3.5 h-3.5" />
          Destino
        </label>
        <PlacePicker placeholder="¿A dónde vas?" initialValue={destination?.name ?? ''} onSelect={setDestination} userLocation={currentLocation} />
      </div>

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

      {error && <p className="text-xs text-destructive">{error}</p>}

      {requestedBooking && (
        <div className="glass-strong rounded-xl px-3 py-2.5 flex items-center gap-2">
          {(requestedBooking.status === 'requested') && <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />}
          <p className="text-xs text-foreground flex-1">
            {requestedBooking.status === 'requested' && 'Esperando a que el conductor acepte…'}
            {requestedBooking.status === 'waiting_pickup' && 'Plaza confirmada — te avisaremos el día del viaje'}
            {requestedBooking.status === 'rejected' && 'El conductor no ha aceptado esta vez'}
            {requestedBooking.status === 'cancelled' && 'Reserva cancelada'}
          </p>
          {(requestedBooking.status === 'requested' || requestedBooking.status === 'waiting_pickup') && (
            <Button variant="ghost" size="sm" className="h-6 text-[11px] px-2 shrink-0" onClick={() => myBookings.cancel(requestedBooking.tripPassengerId)}>
              Cancelar
            </Button>
          )}
          {(requestedBooking.status === 'rejected' || requestedBooking.status === 'cancelled') && (
            <Button variant="ghost" size="icon-sm" className="h-6 w-6 shrink-0" onClick={() => setRequestedId(null)} aria-label="Cerrar">
              <X className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      )}

      {searched && !loading && rides.length === 0 && (
        <p className="text-xs text-muted-foreground text-center py-2">No hay viajes que coincidan con esa ruta y horario.</p>
      )}

      {rides.length > 0 && (
        <div className="space-y-1.5">
          {rides.map((r) => (
            <div key={`${r.kind}-${r.id}-${r.departureAt}`} className="glass-strong rounded-xl p-2.5 flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-foreground truncate">{r.driverName}</p>
                <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3 shrink-0" />
                  {formatDepartureAt(r.departureAt)} · {(r.estimatedPriceCents / 100).toFixed(2)}€
                </p>
                {r.detourKm > 0 && (
                  <p className="text-[11px] text-amber-500 truncate">
                    Desvío +{r.detourKm.toFixed(1)}km
                    {r.matchedPickupName ? ` · recogida en ${r.matchedPickupName}` : ''}
                    {r.matchedDropoffName ? ` · te deja en ${r.matchedDropoffName}` : ''}
                  </p>
                )}
              </div>
              <Button variant="driver" size="sm" className="h-7 text-[11px] px-2.5 shrink-0" disabled={myBookings.requesting} onClick={() => handleRequest(r)}>
                Pedir plaza
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default ScheduledRideSearchPanel;
