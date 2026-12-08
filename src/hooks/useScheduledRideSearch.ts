import { useCallback, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { edgeFunctionErrorMessage } from '@/lib/edgeFunctionError';

export interface ScheduledRideCandidate {
  kind: 'scheduled' | 'recurring';
  id: string;
  recurringTripId: string | null;
  driverName: string;
  driverAvatarUrl: string | null;
  driverRating: number;
  originName: string | null;
  destinationName: string;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number;
  destinationLng: number;
  departureAt: string;
  estimatedPriceCents: number;
  /** >0 si no caía en la ruta normal del conductor y se le cobra el km
   *  extra que le supone recogerte/dejarte — ver matchRoute en
   *  search-scheduled-trips. */
  detourKm: number;
  matchedPickupName: string | null;
  matchedDropoffName: string | null;
  /** true si el horario de este viaje cae dentro de la tolerancia buscada
   *  — ya no decide si aparece (search-scheduled-trips ya no excluye por
   *  hora), solo se usa para mostrarlo o no como "coincide en horario". */
  timeMatch: boolean;
}

export interface ScheduledRideSearchOptions {
  desiredAt: string;
  toleranceMinutes: number;
  includeDetour: boolean;
}

/**
 * Lado pasajero: viajes programados (puntuales o la próxima ocurrencia de
 * uno habitual) que coinciden con el trayecto Y el horario buscados — a
 * diferencia de useRealDriverSearch, esto no es tiempo real: se busca a
 * petición expresa (botón "Buscar"), no automáticamente.
 */
export function useScheduledRideSearch() {
  const [rides, setRides] = useState<ScheduledRideCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (
      origin: { lat: number; lng: number },
      destination: { lat: number; lng: number },
      opts: ScheduledRideSearchOptions,
    ) => {
      setLoading(true);
      setError(null);
      try {
        const { data, error: fnError } = await supabase.functions.invoke('search-scheduled-trips', {
          body: {
            originLat: origin.lat,
            originLng: origin.lng,
            destLat: destination.lat,
            destLng: destination.lng,
            desiredAt: opts.desiredAt,
            toleranceMinutes: opts.toleranceMinutes,
            includeDetour: opts.includeDetour,
          },
        });
        if (fnError) throw new Error((await edgeFunctionErrorMessage(fnError, data)) ?? 'No se pudieron buscar viajes programados');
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
