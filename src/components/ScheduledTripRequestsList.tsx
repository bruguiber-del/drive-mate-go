import { useEffect } from 'react';
import { Check, X, Loader2, RefreshCw, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { usePendingScheduledRequests } from '@/hooks/usePendingScheduledRequests';

function formatScheduledAt(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Solicitudes de plaza (pendientes o ya aceptadas, con fianza cobrada) de
 * los propios viajes programados del conductor — se muestra dentro de
 * "Programar viaje" (RecurringTripsSheet), no es tiempo real: se recarga al
 * abrir y tras cada acción.
 */
const ScheduledTripRequestsList = () => {
  const { toast } = useToast();
  const { trips, loading, busyId, reload, accept, reject, cancelTrip } = usePendingScheduledRequests();

  useEffect(() => {
    reload();
  }, [reload]);

  if (!loading && trips.length === 0) return null;

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          Solicitudes de plaza
        </p>
        <Button variant="ghost" size="icon-sm" className="h-6 w-6" onClick={() => reload()} aria-label="Actualizar solicitudes">
          <RefreshCw className="w-3.5 h-3.5 text-muted-foreground" />
        </Button>
      </div>
      <div className="space-y-2">
        {trips.map((t) => (
          <div key={t.tripId} className="glass rounded-xl p-3">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground truncate">{t.destinationName}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{formatScheduledAt(t.scheduledAt)}</p>
              </div>
              {t.requests.some((r) => r.status === 'waiting_pickup') && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-destructive shrink-0"
                  disabled={busyId === t.tripId}
                  onClick={async () => {
                    const result = await cancelTrip(t.tripId);
                    if (!result.ok) {
                      toast({ title: 'No se pudo cancelar', description: result.error, variant: 'destructive', duration: 3500 });
                    } else {
                      toast({ title: 'Viaje cancelado', description: 'Se ha devuelto la fianza a los pasajeros', duration: 2500 });
                    }
                  }}
                >
                  {busyId === t.tripId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5 mr-1" />}
                  Cancelar viaje
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              {t.requests.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2 bg-muted/40 rounded-lg px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground truncate">{r.passengerName}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {r.originName ?? 'Su ubicación'} → {r.destinationName ?? t.destinationName}
                    </p>
                    {r.detourKm > 0 && (
                      <p className="text-[11px] text-amber-500 truncate">
                        Desvío: +{r.detourKm.toFixed(1)}km
                        {r.matchedPickupName ? ` · recogida en ${r.matchedPickupName}` : ''}
                      </p>
                    )}
                    {r.status === 'waiting_pickup' && (
                      <p className="text-[11px] text-primary mt-0.5">Plaza confirmada</p>
                    )}
                  </div>
                  {r.status === 'requested' && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="h-7 w-7"
                        disabled={busyId === r.id}
                        onClick={async () => {
                          const result = await accept(r);
                          if (!result.ok) {
                            toast({ title: 'No se pudo aceptar', description: result.error, variant: 'destructive', duration: 3500 });
                          }
                        }}
                        aria-label="Aceptar"
                      >
                        {busyId === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 text-primary" />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="h-7 w-7"
                        disabled={busyId === r.id}
                        onClick={() => reject(r.id)}
                        aria-label="Rechazar"
                      >
                        <X className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default ScheduledTripRequestsList;
