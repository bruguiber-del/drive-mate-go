import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface GroupTripPeer {
  tripId: string;
  position: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number; name: string } | null;
  nextStop: { lat: number; lng: number; name: string } | null;
  freeSeats: number | null;
}

interface UseGroupTripPeersOptions {
  groupId: string | null;
  /** El propio trips.id de este coche — para no listarse a sí mismo entre
   *  los "compañeros". */
  ownTripId: string | null;
  enabled: boolean;
}

const POLL_INTERVAL_MS = 8000;

/**
 * Ve a los demás coches de un "viaje en grupo": su posición en vivo
 * (driver_locations, un canal realtime por coche — la política RLS ya
 * generalizada deja verlo si ambos sois miembros del mismo grupo), y su
 * destino/próxima parada (un sondeo a trips cada 8s, una sola consulta con
 * todos los compañeros a la vez — ninguna de las dos cosas cambia tan
 * rápido como para necesitar realtime).
 */
export function useGroupTripPeers({ groupId, ownTripId, enabled }: UseGroupTripPeersOptions) {
  const [peerTripIds, setPeerTripIds] = useState<string[]>([]);
  const [peers, setPeers] = useState<Record<string, GroupTripPeer>>({});

  // ── Lista de miembros del grupo (realtime) ─────────────────────────────
  useEffect(() => {
    if (!enabled || !groupId) {
      setPeerTripIds([]);
      setPeers({});
      return;
    }
    let cancelled = false;

    const loadMembers = async () => {
      const { data } = await supabase.from('group_trip_members').select('trip_id').eq('group_id', groupId);
      if (cancelled || !data) return;
      setPeerTripIds(data.map((m) => m.trip_id).filter((id) => id !== ownTripId));
    };
    loadMembers();

    const channel = supabase
      .channel(`group-members-${groupId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'group_trip_members', filter: `group_id=eq.${groupId}` },
        () => loadMembers(),
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [enabled, groupId, ownTripId]);

  // ── Destino + próxima parada de cada compañero, sondeado ───────────────
  useEffect(() => {
    if (!enabled || peerTripIds.length === 0) return;
    let cancelled = false;

    const poll = async () => {
      const { data } = await supabase
        .from('trips')
        .select('id, destination_lat, destination_lng, destination_name, next_stop_lat, next_stop_lng, next_stop_name, free_seats')
        .in('id', peerTripIds);
      if (cancelled || !data) return;
      setPeers((prev) => {
        const next = { ...prev };
        for (const row of data) {
          next[row.id] = {
            tripId: row.id,
            position: prev[row.id]?.position ?? null,
            destination:
              row.destination_lat != null && row.destination_lng != null
                ? { lat: row.destination_lat, lng: row.destination_lng, name: row.destination_name ?? 'Destino' }
                : null,
            nextStop:
              row.next_stop_lat != null && row.next_stop_lng != null
                ? { lat: row.next_stop_lat, lng: row.next_stop_lng, name: row.next_stop_name ?? 'Parada' }
                : null,
            freeSeats: row.free_seats,
          };
        }
        return next;
      });
    };
    poll();
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [enabled, peerTripIds]);

  // ── Posición en vivo de cada compañero: un canal por coche, igual que ya
  //    hace useDriverTracking para un solo viaje. ─────────────────────────
  useEffect(() => {
    if (!enabled || peerTripIds.length === 0) return;
    const channels = peerTripIds.map((peerTripId) =>
      supabase
        .channel(`group-peer-location-${peerTripId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'driver_locations', filter: `trip_id=eq.${peerTripId}` },
          (payload) => {
            const row = payload.new as { latitude: number; longitude: number };
            setPeers((prev) => {
              const existing = prev[peerTripId];
              if (!existing) return prev;
              return { ...prev, [peerTripId]: { ...existing, position: { lat: row.latitude, lng: row.longitude } } };
            });
          },
        )
        .subscribe(),
    );
    return () => {
      channels.forEach((c) => supabase.removeChannel(c));
    };
  }, [enabled, peerTripIds]);

  const peerList = peerTripIds.map((id) => peers[id]).filter((p): p is GroupTripPeer => !!p);
  return { peers: peerList };
}
