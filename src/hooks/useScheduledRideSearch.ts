import { useCallback, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface ScheduledRideCandidate {
  kind: 'scheduled' | 'recurring';
  id: string;
  recurringTripId: string | null;
  driverName: string;
  driverRating: number;
  originName: string | null;
  destinationName: string;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number;
  destinationLng: number;
  departureAt: string;
  estimatedPriceCents: number;
}

/**
 * Lado pasajero: viajes programados (puntuales o la próxima ocurrencia de
 * uno habitual) que coinciden con el trayecto buscado — a diferencia de
 * useRealDriverSearch, esto no es tiempo real: busca viajes con días de
 * antelación, filtrados por origen/destino en vez de por posición en vivo.
 */
export function useScheduledRideSearch() {
  const [rides, setRides] = useState<ScheduledRideCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (origin: { lat: number; lng: number }, destination: { lat: number; lng: number }) => {
      setLoading(true);
      setError(null);
      try {
        const { data, error: fnError } = await supabase.functions.invoke('search-scheduled-trips', {
          body: {
            originLat: origin.lat,
            originLng: origin.lng,
            destLat: destination.lat,
            destLng: destination.lng,
          },
        });
        if (fnError) throw new Error(fnError.message || 'No se pudieron buscar viajes programados');
        setRides((data as { trips: ScheduledRideCandidate[] })?.trips ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudieron buscar viajes programados');
        setRides([]);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const clear = useCallback(() => {
    setRides([]);
    setError(null);
  }, []);

  return { rides, loading, error, search, clear };
}
