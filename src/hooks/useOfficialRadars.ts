import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface OfficialRadar {
  id: string;
  lat: number;
  lng: number;
  maxspeedKmh: number | null;
}

/** Lo que de verdad se ve en el mapa ahora mismo — a diferencia de un radio
 *  fijo alrededor de tu posición, esto crece solo si alejas el zoom, que es
 *  justo lo que se pidió: "si hago pequeño el mapa, poder ver los radares
 *  donde están todos posicionados". */
export interface MapBoundsLike {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** Margen extra (fracción del tamaño visible) que se pide de más en cada
 *  consulta — así un paneo pequeño del mapa no obliga a preguntar a
 *  Overpass otra vez por una zona casi idéntica a la ya consultada. */
const BOUNDS_MARGIN_FACTOR = 0.3;

/** Tope de tamaño (en grados) de una sola consulta — alejar el zoom hasta
 *  ver medio país pediría miles de radares de golpe a un servicio gratuito
 *  y de poco serviría en el mapa; a partir de aquí se deja de ampliar la
 *  zona consultada (los radares ya cargados siguen viéndose igual). */
const MAX_QUERY_SPAN_DEG = 2;

/** Tope de tiempo entre dos consultas, aunque cambies de zoom o te muevas
 *  mucho más rápido que eso — para no abusar de un servicio público y
 *  gratuito. */
const MIN_MS_BETWEEN_FETCHES = 15_000;

/** Recorta unos bounds al tamaño máximo de consulta, centrados en el mismo
 *  punto — alejar el zoom más allá de esto no pide una zona más grande, se
 *  queda en el tope. */
function clampSpan(b: MapBoundsLike): MapBoundsLike {
  const latSpan = Math.min(b.north - b.south, MAX_QUERY_SPAN_DEG);
  const lngSpan = Math.min(b.east - b.west, MAX_QUERY_SPAN_DEG);
  const latCenter = (b.north + b.south) / 2;
  const lngCenter = (b.east + b.west) / 2;
  return {
    north: latCenter + latSpan / 2,
    south: latCenter - latSpan / 2,
    east: lngCenter + lngSpan / 2,
    west: lngCenter - lngSpan / 2,
  };
}

/** Los mismos bounds, ampliados un margen — la zona que de verdad se le
 *  pide a Overpass, para no tener que repetir la consulta por cada paneo
 *  pequeño dentro de lo ya traído. */
function padBounds(b: MapBoundsLike): MapBoundsLike {
  const latPad = (b.north - b.south) * BOUNDS_MARGIN_FACTOR;
  const lngPad = (b.east - b.west) * BOUNDS_MARGIN_FACTOR;
  return { north: b.north + latPad, south: b.south - latPad, east: b.east + lngPad, west: b.west - lngPad };
}

/** ¿La vista actual cabe sobradamente dentro de la última zona ya
 *  consultada? Si sí, no hace falta preguntar de nuevo a Overpass. */
function isComfortablyInside(current: MapBoundsLike, fetched: MapBoundsLike): boolean {
  return (
    current.north <= fetched.north &&
    current.south >= fetched.south &&
    current.east <= fetched.east &&
    current.west >= fetched.west
  );
}

/** null = la función de backend no pudo traer datos (Overpass caído...) —
 *  distinto de un array vacío, que significa "se preguntó de verdad y no
 *  hay radares en esta zona". Antes no se distinguía, así que un fallo
 *  total era indistinguible en pantalla de una zona sin radares.
 *
 *  La consulta a Overpass se hace en el backend (función `fetch-official-
 *  radars`), no directamente desde el móvil — igual que ya se hace con los
 *  precios de combustible, porque llamar a una API pública de terceros
 *  directamente desde el WebView de la app no es fiable (sin CORS). */
async function fetchOfficialRadars(bounds: MapBoundsLike): Promise<OfficialRadar[] | null> {
  try {
    const { data, error } = await supabase.functions.invoke('fetch-official-radars', {
      body: bounds,
    });
    if (error || !data || data.error) {
      console.warn('[radares] fetch-official-radars falló', error ?? data?.error);
      return null;
    }
    return Array.isArray(data.radars) ? data.radars : null;
  } catch (err) {
    console.warn('[radares] fetch-official-radars falló', err);
    return null;
  }
}

/**
 * Radares fijos "de base" — ya existentes en la carretera según
 * OpenStreetMap, visibles sin que ningún usuario de la app tenga que
 * reportarlos. Complementan (no sustituyen) los avisos que sí reporta la
 * gente desde la propia app para radares nuevos, policía, obras... Se
 * consultan según lo que de verdad se ve en el mapa (bounds), no un radio
 * fijo: al alejar el zoom se pide (y se enseña) una zona más grande.
 */
export type OfficialRadarsStatus = 'idle' | 'ok' | 'empty' | 'error';

export function useOfficialRadars(enabled: boolean, bounds: MapBoundsLike | null) {
  const [radars, setRadars] = useState<OfficialRadar[]>([]);
  // Para poder avisar en pantalla cuando Overpass falla de verdad (en vez
  // de quedarse mudo igual que si la zona simplemente no tuviera radares)
  // — sin esto, alguien probando la función no tenía forma de distinguir
  // "no hay radares aquí" de "no se ha podido comprobar".
  const [status, setStatus] = useState<OfficialRadarsStatus>('idle');
  const seenIdsRef = useRef<Set<string>>(new Set());
  const lastFetchBoundsRef = useRef<MapBoundsLike | null>(null);
  const lastFetchAtRef = useRef(0);
  const fetchingRef = useRef(false);

  const maybeFetch = useCallback(async (b: MapBoundsLike) => {
    if (fetchingRef.current) return;
    const now = Date.now();
    if (now - lastFetchAtRef.current < MIN_MS_BETWEEN_FETCHES) return;
    if (lastFetchBoundsRef.current && isComfortablyInside(b, lastFetchBoundsRef.current)) return;
    fetchingRef.current = true;
    const queryBounds = padBounds(clampSpan(b));
    lastFetchBoundsRef.current = queryBounds;
    lastFetchAtRef.current = now;
    try {
      const found = await fetchOfficialRadars(queryBounds);
      if (found === null) {
        setStatus('error');
      } else {
        setStatus(found.length ? 'ok' : 'empty');
        // Se ACUMULA en vez de reemplazar: al moverte o cambiar de zoom,
        // los radares ya vistos no deben desaparecer del mapa solo porque
        // ahora queden fuera de la zona de la última consulta.
        const fresh = found.filter((r) => !seenIdsRef.current.has(r.id));
        if (fresh.length) {
          fresh.forEach((r) => seenIdsRef.current.add(r.id));
          setRadars((prev) => [...prev, ...fresh]);
        }
      }
    } finally {
      fetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || !bounds) return;
    maybeFetch(bounds);
  }, [enabled, bounds, maybeFetch]);

  // Al desactivarse (mapa oculto) se limpia todo — al volver a activarse,
  // mejor pedir datos frescos que arrastrar los de una sesión anterior que
  // pudo quedar lejos de la zona nueva.
  useEffect(() => {
    if (!enabled) {
      seenIdsRef.current = new Set();
      lastFetchBoundsRef.current = null;
      setRadars([]);
      setStatus('idle');
    }
  }, [enabled]);

  return { radars, status };
}
