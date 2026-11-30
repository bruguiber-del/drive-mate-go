import { useEffect, useState } from 'react';

export const SPOTIFY_JAM_LINK_STORAGE_KEY = 'vimatch_spotify_jam_link';

/** Enlace del Jam de Spotify guardado en este dispositivo — se puede
 *  poner en cualquier momento, sin depender de tener un viaje activo. En
 *  cuanto se activa el modo conductor (useTripLifecycle.ensureActiveTrip
 *  lee esta misma clave) se copia solo al nuevo viaje, así los avisos a
 *  los pasajeros ya funcionan desde el primero que se suba. */
export function useSpotifyJamLink() {
  const [jamLink, setJamLink] = useState<string>(() => {
    try {
      return localStorage.getItem(SPOTIFY_JAM_LINK_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    try {
      if (jamLink) localStorage.setItem(SPOTIFY_JAM_LINK_STORAGE_KEY, jamLink);
      else localStorage.removeItem(SPOTIFY_JAM_LINK_STORAGE_KEY);
    } catch {
      /* almacenamiento no disponible — el enlace sigue funcionando en memoria */
    }
  }, [jamLink]);

  return [jamLink, setJamLink] as const;
}
