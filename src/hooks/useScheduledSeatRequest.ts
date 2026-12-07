import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { ScheduledRideCandidate } from '@/hooks/useScheduledRideSearch';
import type { SimulatedDriver } from '@/hooks/useDriverSimulation';

export type ScheduledSeatPhase = 'idle' | 'requesting' | 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'error';

interface RequestSeatOptions {
  passengerName: string;
  origin: { lat: number; lng: number; name: string };
  destination: { lat: number; lng: number; name: string };
}

/**
 * Lado pasajero: pide una plaza en un viaje programado/habitual encontrado
 * por useScheduledRideSearch y espera (sin límite de tiempo — aquí se
 * reserva con días de antelación, a diferencia de useRealDriverSearch) a
 * que el conductor la acepte o la rechace. También deja cancelarla.
 */
export function useScheduledSeatRequest() {
  const [phase, setPhase] = useState<ScheduledSeatPhase>('idle');
  const [tripPassengerId, setTripPassengerId] = useState<string | null>(null);
  const [tripId, setTripId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [acceptedPrice, setAcceptedPrice] = useState<number | null>(null);
  // El día del viaje, cuando el conductor activa modo conductor para ESTE
  // viaje concreto — la plaza ya estaba aceptada desde días antes, esto es
  // lo que de verdad arranca el seguimiento en vivo en el móvil del
  // pasajero (ver confirmRealMatch).
  const [tripStarted, setTripStarted] = useState<{ tripId: string; driver: SimulatedDriver } | null>(null);

  const requestSeat = useCallback(async (candidate: ScheduledRideCandidate, opts: RequestSeatOptions) => {
    setPhase('requesting');
    setError(null);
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
        throw new Error(result?.error ?? fnError?.message ?? 'No se pudo pedir la plaza');
      }
      setTripId(result.tripId ?? null);
      setTripPassengerId(result.tripPassengerId);
      setPhase('pending');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo pedir la plaza');
      setPhase('error');
    }
  }, []);

  // Escucha la respuesta del conductor (aceptar/rechazar) sin límite de
  // tiempo — a diferencia del emparejamiento en tiempo real, aquí el
  // conductor puede tardar días en contestar.
  useEffect(() => {
    if (phase !== 'pending' || !tripPassengerId) return;
    const channel = supabase
      .channel(`scheduled-seat-${tripPassengerId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'trip_passengers', filter: `id=eq.${tripPassengerId}` },
        (payload) => {
          const row = payload.new as { status: string; price: number | null };
          if (row.status === 'waiting_pickup') {
            setAcceptedPrice(row.price);
            setPhase('accepted');
          } else if (row.status === 'rejected') setPhase('rejected');
          else if (row.status === 'cancelled') setPhase('cancelled');
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [phase, tripPassengerId]);

  // El día del viaje: vigila la fila `trips` hasta que el conductor la
  // active — recién entonces arranca el seguimiento en vivo, nunca en el
  // momento de aceptar la reserva (que puede ser días antes).
  useEffect(() => {
    if (phase !== 'accepted' || !tripId) return;
    const channel = supabase
      .channel(`scheduled-trip-start-${tripId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'trips', filter: `id=eq.${tripId}` },
        async (payload) => {
          const row = payload.new as { status: string; driver_id: string };
          if (row.status !== 'active') return;
          const { data } = await supabase.functions.invoke('get-driver-profile', { body: { tripId } });
          const driverProfile = data ? { full_name: data.fullName, average_rating: data.averageRating } : null;
          const vehicle = data?.vehicle
            ? { brand: data.vehicle.brand, model: data.vehicle.model, license_plate: data.vehicle.licensePlate }
            : null;
          const price = acceptedPrice ?? 0;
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
          setTripStarted({ tripId, driver });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [phase, tripId, acceptedPrice]);

  // Cancela la propia reserva — pierde la fianza si ya la había (ver
  // stripe-charge-deposit), pero nada más se encarga de eso: la fianza ya
  // cobrada se queda como está, solo se marca la fila.
  const cancel = useCallback(async () => {
    if (!tripPassengerId) return;
    const { error: updateErr } = await supabase
      .from('trip_passengers')
      .update({ status: 'cancelled' })
      .eq('id', tripPassengerId);
    if (!updateErr) setPhase('cancelled');
  }, [tripPassengerId]);

  const reset = useCallback(() => {
    setPhase('idle');
    setTripPassengerId(null);
    setTripId(null);
    setError(null);
    setAcceptedPrice(null);
    setTripStarted(null);
  }, []);

  return { phase, tripId, tripPassengerId, error, tripStarted, requestSeat, cancel, reset };
}
