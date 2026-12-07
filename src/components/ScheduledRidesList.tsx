import { useEffect } from 'react';
import { Loader2, X, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useScheduledRideSearch, type ScheduledRideCandidate } from '@/hooks/useScheduledRideSearch';
import { useScheduledSeatRequest } from '@/hooks/useScheduledSeatRequest';
import type { SimulatedDriver } from '@/hooks/useDriverSimulation';

interface ScheduledRidesListProps {
  enabled: boolean;
  origin: { lat: number; lng: number; name: string } | null;
  destination: { lat: number; lng: number; name: string } | null;
  passengerName: string;
  /** El día del viaje, cuando el conductor lo activa — arranca el mismo
   *  seguimiento en vivo que un emparejamiento normal. */
  onTripStarted: (tripId: string, driver: SimulatedDriver) => void;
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

/**
 * Viajes programados/habituales (BlaBlaCar-style) que coinciden con el
 * trayecto que el pasajero tiene puesto ahora — a diferencia de la
 * búsqueda en tiempo real, estos se reservan con antelación: pagan una
 * fianza al aceptarlos y esperan, sin límite de tiempo, a que llegue el día.
 */
const ScheduledRidesList = ({ enabled, origin, destination, passengerName, onTripStarted }: ScheduledRidesListProps) => {
  const { rides, loading, search, clear } = useScheduledRideSearch();
  const seat = useScheduledSeatRequest();

  useEffect(() => {
    if (enabled && origin && destination) {
      search(origin, destination);
    } else {
      clear();
    }
  }, [enabled, origin, destination, search, clear]);

  useEffect(() => {
    if (seat.tripStarted) {
      onTripStarted(seat.tripStarted.tripId, seat.tripStarted.driver);
      seat.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seat.tripStarted, onTripStarted, seat.reset]);

  if (!enabled) return null;

  const handleRequest = (candidate: ScheduledRideCandidate) => {
    if (!origin || !destination) return;
    seat.requestSeat(candidate, { passengerName, origin, destination });
  };

  if (seat.phase !== 'idle') {
    const labels: Record<string, string> = {
      requesting: 'Pidiendo la plaza…',
      pending: 'Esperando a que el conductor acepte…',
      accepted: 'Plaza confirmada — te avisaremos el día del viaje',
      rejected: 'El conductor no ha aceptado esta vez',
      cancelled: 'Reserva cancelada',
      error: seat.error ?? 'No se pudo pedir la plaza',
    };
    const showCancel = seat.phase === 'pending' || seat.phase === 'accepted';
    return (
      <div className="glass-strong rounded-xl px-3 py-2.5 flex items-center gap-2 pointer-events-auto max-w-sm mx-auto">
        {(seat.phase === 'requesting' || seat.phase === 'pending') && (
          <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
        )}
        <p className="text-xs text-foreground flex-1">{labels[seat.phase]}</p>
        {showCancel && (
          <Button variant="ghost" size="sm" className="h-6 text-[11px] px-2 shrink-0" onClick={() => seat.cancel()}>
            Cancelar
          </Button>
        )}
        {(seat.phase === 'rejected' || seat.phase === 'cancelled' || seat.phase === 'error') && (
          <Button variant="ghost" size="icon-sm" className="h-6 w-6 shrink-0" onClick={() => seat.reset()} aria-label="Cerrar">
            <X className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>
    );
  }

  if (!loading && rides.length === 0) return null;

  return (
    <div className="pointer-events-auto max-w-sm mx-auto space-y-1.5">
      {loading && rides.length === 0 && (
        <div className="glass-strong rounded-xl px-3 py-2 flex items-center gap-2">
          <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
          <p className="text-xs text-foreground">Buscando viajes programados…</p>
        </div>
      )}
      {rides.map((r) => (
        <div key={`${r.kind}-${r.id}-${r.departureAt}`} className="glass-strong rounded-xl p-2.5 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-foreground truncate">{r.driverName}</p>
            <p className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Clock className="w-3 h-3 shrink-0" />
              {formatDepartureAt(r.departureAt)} · {(r.estimatedPriceCents / 100).toFixed(2)}€
            </p>
          </div>
          <Button variant="driver" size="sm" className="h-7 text-[11px] px-2.5 shrink-0" onClick={() => handleRequest(r)}>
            Pedir plaza
          </Button>
        </div>
      ))}
    </div>
  );
};

export default ScheduledRidesList;
