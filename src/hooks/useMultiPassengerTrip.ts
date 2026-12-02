import { useState, useCallback, useMemo } from 'react';
import {
  clusterPlannedStops,
  findOptimalStopOrder,
  type PlannedStop,
  type StopKind,
} from '@/lib/multiStopPlanning';
import type { SimulatedPassenger } from '@/hooks/usePassengerSimulation';
import { calculatePrice } from '@/lib/priceCalculator';

export type PassengerTripStatus = 'waiting_pickup' | 'in_car';

export interface TrackedPassenger {
  passenger: SimulatedPassenger;
  status: PassengerTripStatus;
}

/** El reparto (coste / (pasajeros+1)) depende de cuántos van en el coche EN
 *  ESE MOMENTO — así que si sube o baja alguien, el precio de TODOS los
 *  demás tiene que recalcularse con la nueva ocupación, no quedarse
 *  congelado con el que tenían al emparejar. Antes el precio nunca se
 *  tocaba después de aceptarlo.
 *
 *  Los pasajeros marcados `isFriend` SIGUEN contando en `passengerCount`
 *  (para que el reparto de los demás, de pago normal, sea el real), pero su
 *  propio precio no sale de la fórmula: la fórmula solo sirve aquí para
 *  calcular `recommendedFriendTotal` (una sugerencia, la suma de lo que
 *  costaría de verdad llevarlos sin margen de VIMATCH), y el precio final
 *  que de verdad pagan es `friendTotalOverride` (lo que decida el
 *  conductor, incluido 0 = gratis) repartido a partes iguales entre todos
 *  los amigos del coche — sin comisión. */
function recomputeCompensation(
  entries: Record<string, TrackedPassenger>,
  friendTotalOverride: number | null,
): { entries: Record<string, TrackedPassenger>; recommendedFriendTotal: number; appliedFriendTotalOverride: number | null } {
  const passengerCount = Math.min(4, Math.max(1, Object.keys(entries).length)) as 1 | 2 | 3 | 4;
  const pricingById: Record<string, ReturnType<typeof calculatePrice>> = {};
  const friendIds: string[] = [];

  for (const [id, tracked] of Object.entries(entries)) {
    const p = tracked.passenger;
    pricingById[id] = calculatePrice({
      distanceKm: p.tripDistanceKm,
      detourKm: p.detourKm,
      passengerCount,
      traffic: 'normal',
      costPerKm: p.costPerKm,
      hasPet: p.acceptsPets,
      hasChildSeat: p.hasChildSeat,
    });
    if (p.isFriend) friendIds.push(id);
  }

  const recommendedFriendTotal = friendIds.reduce((sum, id) => sum + pricingById[id].basePrice, 0);
  // Nunca por encima de lo estimado (sin comisión) — "amistoso" es cobrar
  // como mucho el coste real, nunca más; de 0 (gratis) a ese máximo, sin
  // límite por abajo.
  const appliedFriendTotalOverride = friendTotalOverride == null
    ? null
    : Math.min(Math.max(0, friendTotalOverride), recommendedFriendTotal);
  const effectiveFriendTotal = appliedFriendTotalOverride ?? recommendedFriendTotal;
  const perFriendShare = friendIds.length > 0 ? effectiveFriendTotal / friendIds.length : 0;

  const next: Record<string, TrackedPassenger> = {};
  for (const [id, tracked] of Object.entries(entries)) {
    const p = tracked.passenger;
    const pricing = pricingById[id];
    const isFriend = p.isFriend ?? false;
    next[id] = {
      ...tracked,
      passenger: {
        ...p,
        compensation: isFriend ? perFriendShare : pricing.driverIncome,
        receipt: {
          passengerPrice: isFriend ? perFriendShare : pricing.passengerPrice,
          totalCost: pricing.totalCost,
          occupants: passengerCount + 1,
          tripShare: pricing.tripShare,
          detourCharge: pricing.detourCharge,
          extrasSurcharge: pricing.extrasSurcharge,
          commissionAmount: isFriend ? 0 : pricing.commissionAmount,
          driverCommissionShare: isFriend ? 0 : pricing.driverCommissionShare,
          stripeFeeShare: isFriend ? 0 : pricing.stripeFeeShare,
          driverStripeFeeShare: isFriend ? 0 : pricing.driverStripeFeeShare,
        },
      },
    };
  }
  return { entries: next, recommendedFriendTotal, appliedFriendTotalOverride };
}

interface UseMultiPassengerTripOptions {
  /** Plazas del vehículo activo — límite duro de pasajeros simultáneos. */
  seats: number;
}

/**
 * Lleva la cuenta de varios pasajeros a bordo a la vez (hasta `seats`),
 * calcula el orden de paradas restante con multiStopPlanning, y libera la
 * plaza en el momento exacto en que se confirma la bajada de cada uno —
 * no al terminar el viaje completo — para que pueda entrar otra solicitud
 * de inmediato, incluso en la misma parada.
 */
export function useMultiPassengerTrip({ seats }: UseMultiPassengerTripOptions) {
  const [tracked, setTracked] = useState<Record<string, TrackedPassenger>>({});
  // Total único a repartir entre TODOS los amigos del coche — null significa
  // "todavía no lo ha tocado el conductor, usa el recomendado".
  const [friendTotalOverride, setFriendTotalOverride] = useState<number | null>(null);
  const [recommendedFriendTotal, setRecommendedFriendTotal] = useState(0);

  const passengers = useMemo(() => Object.values(tracked), [tracked]);

  // Una plaza se reserva desde el momento de ACEPTAR, no solo al recoger de
  // verdad — si no, se podría comprometer el coche a más gente de la que
  // caben mientras van de camino a la primera recogida.
  const freeSeats = Math.max(0, seats - passengers.length);

  const acceptPassenger = useCallback(
    // `friendTotalForThisAccept`: si justo este pasajero es un amigo cuyo
    // total se editó en el propio popup de aceptar (antes de que exista
    // como tracked), hace falta pasarlo aquí mismo — llamar primero a
    // setFriendTotal y aceptar justo después no vale, porque el estado de
    // React no se actualiza a tiempo entre las dos llamadas (se seguiría
    // usando el friendTotalOverride de ANTES en este mismo acceptPassenger).
    (passenger: SimulatedPassenger, friendTotalForThisAccept?: number | null) => {
      setTracked((prev) => {
        if (Object.keys(prev).length >= seats) return prev;
        if (prev[passenger.id]) return prev;
        const withNew: Record<string, TrackedPassenger> = {
          ...prev,
          [passenger.id]: { passenger, status: 'waiting_pickup' },
        };
        const overrideToUse = friendTotalForThisAccept !== undefined ? friendTotalForThisAccept : friendTotalOverride;
        const result = recomputeCompensation(withNew, overrideToUse);
        setRecommendedFriendTotal(result.recommendedFriendTotal);
        // Se guarda el valor YA recortado (nunca por encima de lo
        // estimado), para que lo que se vea en el popup coincida con lo
        // que de verdad se va a cobrar.
        if (friendTotalForThisAccept !== undefined) setFriendTotalOverride(result.appliedFriendTotalOverride);
        return result.entries;
      });
    },
    [seats, friendTotalOverride],
  );

  /** El conductor pone (o borra, con null) el total amistoso a repartir
   *  entre los amigos que lleve ahora mismo en el coche. */
  const setFriendTotal = useCallback((euros: number | null) => {
    setTracked((prev) => {
      const result = recomputeCompensation(prev, euros);
      setRecommendedFriendTotal(result.recommendedFriendTotal);
      setFriendTotalOverride(result.appliedFriendTotalOverride);
      return result.entries;
    });
  }, []);

  /** Orden de paradas restante, recalculado cada vez que cambian los pasajeros. */
  const stops = useCallback(
    (driverPosition: { lat: number; lng: number } | null): PlannedStop[] => {
      if (passengers.length === 0) return [];

      const raw: Array<{ kind: StopKind; lat: number; lng: number; passengerId: string; passengerName: string }> = [];
      const alreadyPickedUp = new Set<string>();

      for (const { passenger, status } of passengers) {
        if (status === 'waiting_pickup') {
          raw.push({
            kind: 'pickup',
            lat: passenger.origin.lat,
            lng: passenger.origin.lng,
            passengerId: passenger.id,
            passengerName: passenger.name,
          });
        } else {
          alreadyPickedUp.add(passenger.id);
        }
        raw.push({
          kind: 'dropoff',
          lat: passenger.destination.lat,
          lng: passenger.destination.lng,
          passengerId: passenger.id,
          passengerName: passenger.name,
        });
      }

      const clustered = clusterPlannedStops(raw);
      if (!driverPosition) return clustered;
      return findOptimalStopOrder(driverPosition, clustered, alreadyPickedUp);
    },
    [passengers],
  );

  /** Marca como recogidos a todos los pasajeros que comparten esta parada. */
  const confirmPickup = useCallback((passengerIds: string[]) => {
    setTracked((prev) => {
      const next = { ...prev };
      for (const id of passengerIds) {
        if (next[id]) next[id] = { ...next[id], status: 'in_car' };
      }
      return next;
    });
  }, []);

  /** Baja a todos los pasajeros de esta parada — libera sus plazas ya mismo. */
  const confirmDropoff = useCallback(
    (passengerIds: string[]) => {
      setTracked((prev) => {
        const next = { ...prev };
        for (const id of passengerIds) delete next[id];
        const result = recomputeCompensation(next, friendTotalOverride);
        setRecommendedFriendTotal(result.recommendedFriendTotal);
        // Si el grupo de amigos se queda más pequeño, lo estimado baja —
        // si el total que había puesto el conductor ya no cabe dentro de
        // eso, se recorta también aquí para que nunca se quede por encima.
        setFriendTotalOverride(result.appliedFriendTotalOverride);
        return result.entries;
      });
    },
    [friendTotalOverride],
  );

  const reset = useCallback(() => {
    setTracked({});
    setFriendTotalOverride(null);
    setRecommendedFriendTotal(0);
  }, []);

  return {
    passengers,
    freeSeats,
    occupiedSeats: passengers.length,
    acceptPassenger,
    stops,
    confirmPickup,
    confirmDropoff,
    reset,
    /** Suma de lo que costaría de verdad (sin comisión) llevar a los amigos
     *  del coche ahora mismo — para enseñarlo como sugerencia editable. */
    recommendedFriendTotal,
    /** El total que de verdad se reparte entre los amigos — null si el
     *  conductor no lo ha tocado (se usa el recomendado). */
    friendTotalOverride,
    setFriendTotal,
  };
}
