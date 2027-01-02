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

/** null = no se pudo leer la tabla — distinto de un array vacío, que
 *  significa "se preguntó de verdad y no hay radares en esta zona".
 *
 *  Los radares se leen de public.official_radars, igual que cualquier
 *  otro dato de la app (misma fiabilidad que el resto de consultas a
 *  Supabase). Antes se pedían a Overpass EN DIRECTO desde el móvil en
 *  cada movimiento del mapa, pero los espejos públicos y gratuitos de
 *  Overpass no son fiables mientras conduces — ahora un cron en segundo
 *  plano (función refresh-official-radars) mantiene esta tabla
 *  actualizada cada pocas horas, así que el móvil nunca depende de
 *  Overpass en el momento. */
async function fetchOfficialRadars(bounds: MapBoundsLike): Promise<OfficialRadar[] | null> {
  try {
    const { data, error } = await supabase
      .from('official_radars')
      .select('id, lat, lng, maxspeed_kmh')
      .gte('lat', bounds.south)
      .lte('lat', bounds.north)
      .gte('lng', bounds.west)
      .lte('lng', bounds.east);
    if (error) {
      console.warn('[radares] lectura de official_radars falló', error);
      return null;
    }
    return (data ?? []).map((r) => ({ id: r.id, lat: r.lat, lng: r.lng, maxspeedKmh: r.maxspeed_kmh }));
  } catch (err) {
    console.warn('[radares] lectura de official_radars falló', err);
    return null;
  }
}

/** Tamaño de página de Supabase/PostgREST — por defecto corta cualquier
 *  select en 1000 filas, así que toda España (miles de radares) necesita
 *  pedirse en varias tandas con .range(), no de una vez. */
const PAGE_SIZE = 1000;

/** Toda la tabla, sin filtrar por zona — lo que se pide al activar "ver
 *  todos los radares": el usuario quiere verlos TODOS nada más encender el
 *  botón, no solo los que ya caían dentro de la zona visible del mapa. */
async function fetchAllOfficialRadars(): Promise<OfficialRadar[] | null> {
  try {
    const all: OfficialRadar[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('official_radars')
        .select('id, lat, lng, maxspeed_kmh')
        .range(from, from + PAGE_SIZE - 1);
      if (error) {
        console.warn('[radares] lectura completa de official_radars falló', error);
        return null;
      }
      const page = data ?? [];
      all.push(...page.map((r) => ({ id: r.id, lat: r.lat, lng: r.lng, maxspeedKmh: r.maxspeed_kmh })));
      if (page.length < PAGE_SIZE) break;
    }
    return all;
  } catch (err) {
    console.warn('[radares] lectura completa de official_radars falló', err);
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

// DEBUG TEMPORAL — para ver EN PANTALLA (sin adivinar) cuántas consultas
// dispara un solo gesto de zoom y cuánto tarda cada una, mientras se
// investiga el aviso "los radares siguen tardando, ahora más que antes".
// Quitar junto con el resto de DEBUG TEMPORAL de este fichero.
export interface OfficialRadarsDebugInfo {
  fetchCount: number;
  lastFetchMs: number | null;
  lastFetchRows: number | null;
  fetching: boolean;
}

export function useOfficialRadars(enabled: boolean, bounds: MapBoundsLike | null, showAll = false) {
  const [radars, setRadars] = useState<OfficialRadar[]>([]);
  // Para poder avisar en pantalla cuando Overpass falla de verdad (en vez
  // de quedarse mudo igual que si la zona simplemente no tuviera radares)
  // — sin esto, alguien probando la función no tenía forma de distinguir
  // "no hay radares aquí" de "no se ha podido comprobar".
  const [status, setStatus] = useState<OfficialRadarsStatus>('idle');
  const [debugInfo, setDebugInfo] = useState<OfficialRadarsDebugInfo>({
    fetchCount: 0,
    lastFetchMs: null,
    lastFetchRows: null,
    fetching: false,
  });
  const seenIdsRef = useRef<Set<string>>(new Set());
  const lastFetchBoundsRef = useRef<MapBoundsLike | null>(null);
  const fetchingRef = useRef(false);
  const fetchedAllRef = useRef(false);

  const maybeFetch = useCallback(async (b: MapBoundsLike) => {
    if (fetchingRef.current) return;
    // Antes había también un tope de 15s entre consultas, pensado para
    // cuando esto pedía directamente a Overpass — ya no hace falta: los
    // radares salen de nuestra propia tabla (official_radars, mantenida
    // por un cron aparte), una consulta normal y barata a Supabase, y
    // mapBounds solo cambia en moveend/zoomend (al soltar el gesto), no
    // en cada frame. Con ese tope, alejar el zoom justo después de
    // activar el botón de radares se quedaba sin la zona nueva hasta que
    // pasaran esos 15s — reportado como "tardan en cargar los radares".
    if (lastFetchBoundsRef.current && isComfortablyInside(b, lastFetchBoundsRef.current)) return;
    fetchingRef.current = true;
    setDebugInfo((d) => ({ ...d, fetching: true }));
    const queryBounds = padBounds(clampSpan(b));
    lastFetchBoundsRef.current = queryBounds;
    const startedAt = performance.now();
    try {
      const found = await fetchOfficialRadars(queryBounds);
      const elapsedMs = Math.round(performance.now() - startedAt);
      if (found === null) {
        setStatus('error');
        setDebugInfo((d) => ({ ...d, fetchCount: d.fetchCount + 1, lastFetchMs: elapsedMs, lastFetchRows: null, fetching: false }));
      } else {
        setStatus(found.length ? 'ok' : 'empty');
        setDebugInfo((d) => ({ ...d, fetchCount: d.fetchCount + 1, lastFetchMs: elapsedMs, lastFetchRows: found.length, fetching: false }));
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
    if (!enabled || !bounds || showAll) return;
    maybeFetch(bounds);
  }, [enabled, bounds, showAll, maybeFetch]);

  // "Ver todos los radares": en vez de ir acumulando solo lo que cae dentro
  // de la zona visible (lo de arriba), se pide la tabla entera de golpe, una
  // sola vez por cada vez que se enciende el botón — es justo lo que se
  // pidió ("que aparezcan todos los radares de España" al activarlo), no
  // algo que dependa de a qué zona esté mirando el mapa en ese momento.
  useEffect(() => {
    if (!enabled || !showAll || fetchedAllRef.current) return;
    fetchedAllRef.current = true;
    fetchingRef.current = true;
    setDebugInfo((d) => ({ ...d, fetching: true }));
    const startedAt = performance.now();
    (async () => {
      const found = await fetchAllOfficialRadars();
      const elapsedMs = Math.round(performance.now() - startedAt);
      if (found === null) {
        setStatus('error');
        setDebugInfo((d) => ({ ...d, fetchCount: d.fetchCount + 1, lastFetchMs: elapsedMs, lastFetchRows: null, fetching: false }));
      } else {
        setStatus(found.length ? 'ok' : 'empty');
        setDebugInfo((d) => ({ ...d, fetchCount: d.fetchCount + 1, lastFetchMs: elapsedMs, lastFetchRows: found.length, fetching: false }));
        const fresh = found.filter((r) => !seenIdsRef.current.has(r.id));
        if (fresh.length) {
          fresh.forEach((r) => seenIdsRef.current.add(r.id));
          setRadars((prev) => [...prev, ...fresh]);
        }
      }
      fetchingRef.current = false;
    })();
  }, [enabled, showAll]);

  // Al desactivarse (mapa oculto) se limpia todo — al volver a activarse,
  // mejor pedir datos frescos que arrastrar los de una sesión anterior que
  // pudo quedar lejos de la zona nueva.
  useEffect(() => {
    if (!enabled) {
      seenIdsRef.current = new Set();
      lastFetchBoundsRef.current = null;
      fetchedAllRef.current = false;
      setRadars([]);
      setStatus('idle');
      setDebugInfo({ fetchCount: 0, lastFetchMs: null, lastFetchRows: null, fetching: false });
    }
  }, [enabled]);

  // Al apagar "ver todos" se permite que, si se vuelve a encender, se pida
  // otra vez de cero — por si el cron trajo radares nuevos mientras tanto.
  useEffect(() => {
    if (!showAll) fetchedAllRef.current = false;
  }, [showAll]);

  return { radars, status, debugInfo };
}
