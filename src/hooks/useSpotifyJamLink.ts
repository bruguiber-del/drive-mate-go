import { useCallback, useSyncExternalStore } from 'react';

export const SPOTIFY_JAM_LINK_STORAGE_KEY = 'vimatch_spotify_jam_link';

function readStored(): string {
  try {
    return localStorage.getItem(SPOTIFY_JAM_LINK_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

// Estado compartido a nivel de módulo (no por componente) — el botón
// flotante y la entrada "Música" del menú montan cada uno su propio
// SpotifyJamSheet a la vez, y antes cada uno leía localStorage solo una
// vez al montarse: escribir el enlace en uno no se veía en el otro hasta
// recargar la app. Con useSyncExternalStore todas las instancias
// comparten el mismo valor y se repintan juntas al cambiar.
let currentValue = readStored();
const listeners = new Set<() => void>();

function setStoredValue(value: string) {
  currentValue = value;
  try {
    if (value) localStorage.setItem(SPOTIFY_JAM_LINK_STORAGE_KEY, value);
    else localStorage.removeItem(SPOTIFY_JAM_LINK_STORAGE_KEY);
  } catch {
    /* almacenamiento no disponible — el enlace sigue funcionando en memoria */
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Enlace del Jam de Spotify guardado en este dispositivo — se puede
 *  poner en cualquier momento, sin depender de tener un viaje activo. En
 *  cuanto se activa el modo conductor (useTripLifecycle.ensureActiveTrip
 *  lee esta misma clave) se copia solo al nuevo viaje, así los avisos a
 *  los pasajeros ya funcionan desde el primero que se suba. */
export function useSpotifyJamLink() {
  const jamLink = useSyncExternalStore(subscribe, () => currentValue);
  const setJamLink = useCallback((value: string) => setStoredValue(value), []);
  return [jamLink, setJamLink] as const;
}
