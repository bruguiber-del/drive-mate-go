import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { SimulatedDriver } from '@/hooks/useDriverSimulation';

/**
 * Vigila UNA fila de trip_passengers ya creada (por enlace de invitación,
 * no por la búsqueda normal) hasta que el conductor la acepte o la
 * rechace — misma idea que el "esperar respuesta" de useRealDriverSearch,
 * pero sin volver a crear la petición (esta ya existe, la creó
 * trip-invite-join). Al aceptar, construye el mismo SimulatedDriver con
 * datos reales para que driverSim/trip.confirmRealMatch funcionen igual.
 */
export function useJoinedTripWatcher(pendingRowId: string | null, onMatched: (tripId: string, driver: SimulatedDriver) => void) {
  const [rejected, setRejected] = useState(false);

  const resolveMatch = useCallback(async (tripId: string, passengerPriceEur: number | null) => {
    const { data: trip } = await supabase.from('trips').select('driver_id').eq('id', tripId).maybeSingle();
    if (!trip) return;
    const { data } = await supabase.functions.invoke('get-driver-profile', { body: { tripId } });
    const driverProfile = data ? { full_name: data.fullName, average_rating: data.averageRating } : null;
    const vehicle = data?.vehicle
      ? { brand: data.vehicle.brand, model: data.vehicle.model, license_plate: data.vehicle.licensePlate }
      : null;
    const price = passengerPriceEur ?? 0;
    const driver: SimulatedDriver = {
      id: trip.driver_id,
      name: driverProfile?.full_name ?? 'Conductor',
      gender: 'men',
      rating: driverProfile?.average_rating ?? 5,
      vehicle: { brand: vehicle?.brand ?? '', model: vehicle?.model ?? '', color: '', licensePlate: vehicle?.license_plate ?? '' },
      etaMinutes: 5,
      distanceLabel: '',
      pickupDistanceMeters: 0,
      basePrice: price,
      commission: 0,
      totalPrice: price,
      acceptsPets: true,
      hasChildSeat: true,
      doorToDoor: true,
    };
    onMatched(tripId, driver);
  }, [onMatched]);

  useEffect(() => {
    if (!pendingRowId) return;
    setRejected(false);
    const channel = supabase
      .channel(`request-status-${pendingRowId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'trip_passengers', filter: `id=eq.${pendingRowId}` },
        (payload) => {
          const row = payload.new as { status: string; trip_id: string; price: number | null };
          if (row.status === 'waiting_pickup') resolveMatch(row.trip_id, row.price);
          else if (row.status === 'rejected') setRejected(true);
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [pendingRowId, resolveMatch]);

  return { rejected };
}
