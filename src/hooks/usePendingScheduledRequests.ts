import { useCallback, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { calculatePrice, reservationDepositCents } from '@/lib/priceCalculator';
import { haversineKm } from '@/lib/geo';
import { edgeFunctionErrorMessage } from '@/lib/edgeFunctionError';

export interface PendingScheduledRequest {
  id: string;
  passengerName: string;
  originName: string | null;
  destinationName: string | null;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number | null;
  destinationLng: number | null;
  status: string;
  /** Tramo real ya calculado al pedir plaza (punto de recogida/bajada más
   *  cercanos a lo largo de la ruta, paradas incluidas) — null solo en
   *  solicitudes antiguas de antes de este cálculo, con fallback abajo. */
  routeDistanceKm: number | null;
  /** Km extra pagados aparte si el origen/destino del pasajero no caía en
   *  la ruta normal del conductor (ver matchRoute en request-scheduled-seat). */
  detourKm: number;
  matchedPickupName: string | null;
  matchedDropoffName: string | null;
}

export interface ScheduledTripWithRequests {
  tripId: string;
  recurringTripId: string | null;
  originName: string | null;
  destinationName: string | null;
  scheduledAt: string | null;
  requests: PendingScheduledRequest[];
}

/**
 * Lado conductor: solicitudes de plaza (pendientes o ya aceptadas) de sus
 * propios viajes 'scheduled' — a diferencia de useIncomingRealRequests, no
 * hace falta estar circulando (no hay ruta real que medir todavía), así
 * que no es tiempo real: se recarga a mano al abrir la pantalla y tras
 * cada acción (el aviso de que hay una solicitud nueva llega por push).
 */
export function usePendingScheduledRequests() {
  const [trips, setTrips] = useState<ScheduledTripWithRequests[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id;
      if (!uid) {
        setTrips([]);
        return;
      }
      const { data: tripRows } = await supabase
        .from('trips')
        .select('id, recurring_trip_id, origin_name, destination_name, scheduled_at')
        .eq('driver_id', uid)
        .eq('status', 'scheduled')
        .order('scheduled_at', { ascending: true });
      const tripIds = (tripRows ?? []).map((t) => t.id);
      if (tripIds.length === 0) {
        setTrips([]);
        return;
      }
      const { data: requestRows } = await supabase
        .from('trip_passengers')
        .select('id, trip_id, passenger_name, origin_name, origin_lat, origin_lng, destination_name, destination_lat, destination_lng, status, route_distance_km, detour_km, matched_pickup_name, matched_dropoff_name')
        .in('trip_id', tripIds)
        .in('status', ['requested', 'waiting_pickup']);

      const byTrip = new Map<string, PendingScheduledRequest[]>();
      for (const r of requestRows ?? []) {
        const list = byTrip.get(r.trip_id) ?? [];
        list.push({
          id: r.id,
          passengerName: r.passenger_name ?? 'Pasajero',
          originName: r.origin_name,
          destinationName: r.destination_name,
          originLat: r.origin_lat,
          originLng: r.origin_lng,
          destinationLat: r.destination_lat,
          destinationLng: r.destination_lng,
          status: r.status,
          routeDistanceKm: r.route_distance_km,
          detourKm: r.detour_km ?? 0,
          matchedPickupName: r.matched_pickup_name,
          matchedDropoffName: r.matched_dropoff_name,
        });
        byTrip.set(r.trip_id, list);
      }

      setTrips(
        (tripRows ?? [])
          .map((t) => ({
            tripId: t.id,
            recurringTripId: t.recurring_trip_id,
            originName: t.origin_name,
            destinationName: t.destination_name,
            scheduledAt: t.scheduled_at,
            requests: byTrip.get(t.id) ?? [],
          }))
          .filter((t) => t.requests.length > 0),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const accept = useCallback(async (request: PendingScheduledRequest) => {
    setBusyId(request.id);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData?.user?.id;
      if (!uid) throw new Error('Inicia sesión');

      const { data: vehicleRows } = await supabase
        .from('vehicles')
        .select('cost_per_km')
        .eq('user_id', uid)
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(1);
      const costPerKm = vehicleRows?.[0]?.cost_per_km;

      const distanceKm =
        request.routeDistanceKm ??
        (request.originLat != null && request.originLng != null && request.destinationLat != null && request.destinationLng != null
          ? haversineKm(request.originLat, request.originLng, request.destinationLat, request.destinationLng)
          : 5);
      const estimate = calculatePrice({ distanceKm, detourKm: request.detourKm, passengerCount: 1, costPerKm });
      const estimatedPriceCents = Math.round(estimate.passengerPrice * 100);
      const depositAmountCents = reservationDepositCents(estimatedPriceCents);

      // El cambio de estado a 'waiting_pickup' lo hace la propia función
      // justo después de cobrar — en el mismo paso, no en una segunda
      // llamada aparte, para que cobro y aceptación no puedan desincronizarse
      // si el móvil pierde conexión justo entre medias.
      const { data, error } = await supabase.functions.invoke('stripe-charge-deposit', {
        body: { tripPassengerId: request.id, depositAmountCents, passengerPrice: estimate.passengerPrice },
      });
      const result = data as { paymentIntentId?: string; error?: string } | null;
      if (error || !result?.paymentIntentId) {
        throw new Error((await edgeFunctionErrorMessage(error, result)) ?? 'No se pudo cobrar la fianza');
      }

      await reload();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'No se pudo aceptar la reserva' };
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  const reject = useCallback(async (requestId: string) => {
    setBusyId(requestId);
    try {
      await supabase.from('trip_passengers').update({ status: 'rejected' }).eq('id', requestId);
      await reload();
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  const cancelTrip = useCallback(async (tripId: string) => {
    setBusyId(tripId);
    try {
      const { data, error } = await supabase.functions.invoke('cancel-scheduled-trip', { body: { tripId } });
      const result = data as { error?: string } | null;
      if (error || result?.error) {
        return { ok: false as const, error: (await edgeFunctionErrorMessage(error, result)) ?? 'No se pudo cancelar el viaje' };
      }
      await reload();
      return { ok: true as const };
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  return { trips, loading, busyId, reload, accept, reject, cancelTrip };
}
