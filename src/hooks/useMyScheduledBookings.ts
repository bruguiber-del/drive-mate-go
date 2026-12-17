import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { ScheduledRideCandidate } from '@/hooks/useScheduledRideSearch';
import type { SimulatedDriver } from '@/hooks/useDriverSimulation';
import { edgeFunctionErrorMessage } from '@/lib/edgeFunctionError';

export type BookingStatus = 'requested' | 'waiting_pickup' | 'rejected' | 'cancelled';

export interface MyScheduledBooking {
  tripPassengerId: string;
  tripId: string;
  status: BookingStatus;
  price: number | null;
  destinationName: string | null;
}

interface RequestSeatOptions {
  passengerName: string;
  origin: { lat: number; lng: number; name: string };
  destination: { lat: number; lng: number; name: string };
}

/**
 * Lado pasajero: TODAS las reservas programadas propias, vigiladas siempre
 * (montado en Index, no solo mientras "Programar viaje" está abierto) — a
 * diferencia del diseño anterior (useScheduledSeatRequest, vivía dentro del
 * panel que la hizo), una reserva puede aceptarse días después de pedirla,
 * y el pasajero habrá cerrado el sheet muchísimas veces antes de que
 * llegue ese momento. Expone pedir/cancelar plaza y avisa (onTripStarted)
 * en cuanto el conductor activa modo conductor para un viaje ya aceptado.
 */
export function useMyScheduledBookings(onTripStarted?: (tripId: string, driver: SimulatedDriver) => void) {
  const [bookings, setBookings] = useState<MyScheduledBooking[]>([]);
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  // Evita procesar dos veces el mismo "ya ha empezado" si el canal se
  // reconstruye (reload tras un cambio) mientras sigue en estado 'active'.
  const startedTripsRef = useRef<Set<string>>(new Set());

  const reload = useCallback(async () => {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData?.user?.id;
    if (!uid) {
      setBookings([]);
      return;
    }
    const { data } = await supabase
      .from('trip_passengers')
      .select('id, trip_id, status, price, destination_name')
      .eq('passenger_id', uid)
      .in('status', ['requested', 'waiting_pickup']);
    setBookings(
      (data ?? []).map((r) => ({
        tripPassengerId: r.id,
        tripId: r.trip_id,
        status: r.status as BookingStatus,
        price: r.price,
        destinationName: r.destination_name,
      })),
    );
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // Aceptación/rechazo en vivo mientras la app está abierta — filtro
  // estrecho de una sola columna, propio del usuario (mismo criterio de
  // privacidad ya usado en el resto del proyecto para Realtime).
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id;
      if (!uid || cancelled) return;
      channel = supabase
        .channel(`my-scheduled-bookings-${uid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'trip_passengers', filter: `passenger_id=eq.${uid}` },
          () => reload(),
        )
        .subscribe();
    })();
    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [reload]);

  // El día del viaje: por cada reserva ya aceptada, vigila su `trips.status`
  // hasta que el conductor active modo conductor para ESE viaje concreto —
  // recién entonces arranca el seguimiento en vivo, nunca al aceptar (que
  // puede ser días antes).
  useEffect(() => {
    const waiting = bookings.filter((b) => b.status === 'waiting_pickup' && !startedTripsRef.current.has(b.tripId));
    if (waiting.length === 0) return;
    const channels = waiting.map((b) =>
      supabase
        .channel(`scheduled-trip-start-${b.tripId}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'trips', filter: `id=eq.${b.tripId}` },
          async (payload) => {
            const row = payload.new as { status: string; driver_id: string };
            if (row.status !== 'active' || startedTripsRef.current.has(b.tripId)) return;
            startedTripsRef.current.add(b.tripId);
            const { data } = await supabase.functions.invoke('get-driver-profile', { body: { tripId: b.tripId } });
            const driverProfile = data ? { full_name: data.fullName, average_rating: data.averageRating } : null;
            const vehicle = data?.vehicle
              ? { brand: data.vehicle.brand, model: data.vehicle.model, license_plate: data.vehicle.licensePlate }
              : null;
            const price = b.price ?? 0;
            const driver: SimulatedDriver = {
              id: row.driver_id,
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
            onTripStarted?.(b.tripId, driver);
          },
        )
        .subscribe(),
    );
    return () => {
      channels.forEach((c) => supabase.removeChannel(c));
    };
  }, [bookings, onTripStarted]);

  const requestSeat = useCallback(
    async (candidate: ScheduledRideCandidate, opts: RequestSeatOptions) => {
      setRequesting(true);
      setRequestError(null);
      try {
        const { data, error: fnError } = await supabase.functions.invoke('request-scheduled-seat', {
          body: {
            kind: candidate.kind,
            id: candidate.id,
            occurrenceAt: candidate.kind === 'recurring' ? candidate.departureAt : undefined,
            passengerName: opts.passengerName,
            originName: opts.origin.name,
            originLat: opts.origin.lat,
            originLng: opts.origin.lng,
            destinationName: opts.destination.name,
            destinationLat: opts.destination.lat,
            destinationLng: opts.destination.lng,
          },
        });
        const result = data as { tripId?: string; tripPassengerId?: string; error?: string } | null;
        if (fnError || !result?.tripPassengerId) {
          throw new Error((await edgeFunctionErrorMessage(fnError, result)) ?? 'No se pudo pedir la plaza');
        }
        await reload();
        return { ok: true as const, tripPassengerId: result.tripPassengerId };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'No se pudo pedir la plaza';
        setRequestError(message);
        return { ok: false as const, error: message };
      } finally {
        setRequesting(false);
      }
    },
    [reload],
  );

  // Cancela la propia reserva — pierde la fianza si ya la había (ver
  // stripe-charge-deposit). Pasa por la función `cancel-scheduled-booking`
  // en vez de un .update() directo porque también avisa al conductor por
  // push (antes no se enteraba nunca, ni con la fianza ya cobrada).
  const cancel = useCallback(
    async (tripPassengerId: string) => {
      const { error } = await supabase.functions.invoke('cancel-scheduled-booking', {
        body: { tripPassengerId },
      });
      if (!error) await reload();
    },
    [reload],
  );

  return { bookings, requesting, requestError, requestSeat, cancel, reload };
}
