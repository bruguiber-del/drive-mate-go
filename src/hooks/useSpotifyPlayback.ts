import { useCallback, useEffect, useRef, useState } from 'react';
import { Spotify, type PlayerState, type SpotifyErrorCode } from '@jacquesbeets/capacitor-spotify';

/** Distinto del de "Conectar Spotify" (identidad, Mi Perfil) — este es el
 *  propio flujo del plugin de App Remote, con su propia sesión y su
 *  propia Redirect URI registrada en el panel de Spotify. */
const REDIRECT_URI = 'app.vimatch.ios://spotify-playback-callback';

const ERROR_MESSAGES: Partial<Record<SpotifyErrorCode, string>> = {
  SPOTIFY_APP_NOT_INSTALLED: 'Instala la app de Spotify en este dispositivo para poder controlarla desde aquí.',
  PREMIUM_REQUIRED: 'Hace falta una cuenta de Spotify Premium para reproducir así.',
  USER_NOT_AUTHORIZED: 'Tu cuenta de Spotify no está en la lista de prueba de la app (máximo 5, se añade desde el panel de desarrolladores de Spotify).',
  AUTH_CANCELLED: '',
  NOT_CONNECTED: 'No hay conexión con Spotify ahora mismo.',
  CONNECTION_FAILED: 'No se pudo conectar con Spotify — abre la app de Spotify y reprodúce algo primero.',
};

function friendlyError(err: unknown): string {
  const code = (err as { code?: SpotifyErrorCode })?.code;
  if (code && code in ERROR_MESSAGES) {
    const message = ERROR_MESSAGES[code];
    if (message) return message;
  }
  // Código sin mensaje propio (o ninguno) — se enseña el detalle real en
  // vez de un genérico sin pistas, para poder saber qué está pasando de
  // verdad mientras se prueba esto por primera vez.
  const rawMessage = (err as { message?: string })?.message;
  const detail = [code, rawMessage].filter(Boolean).join(': ');
  return detail ? `No se pudo hablar con Spotify (${detail})` : 'No se pudo hablar con Spotify — inténtalo de nuevo.';
}

/** Control de reproducción real de Spotify (play/pausa/siguiente/atrás)
 *  vía el SDK "App Remote" — distinto de "Conectar Spotify" (solo
 *  identidad) y de "Compartir Jam" (solo reenvía un enlace): aquí sí se
 *  habla con la app de Spotify instalada en el propio dispositivo. */
export function useSpotifyPlayback() {
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [playerState, setPlayerState] = useState<PlayerState | null>(null);
  const [busy, setBusy] = useState(false);
  const initRef = useRef<Promise<void> | null>(null);

  const ensureInitialized = useCallback(async () => {
    if (!initRef.current) {
      const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined;
      if (!clientId) throw new Error('Spotify todavía no está configurado en la app.');
      initRef.current = Spotify.initialize({
        clientId,
        redirectUri: REDIRECT_URI,
        playerName: 'VIMATCH',
      });
    }
    await initRef.current;
    setReady(true);
  }, []);

  useEffect(() => {
    let stateHandle: { remove: () => void } | undefined;
    let connHandle: { remove: () => void } | undefined;
    Spotify.addListener('playerStateChanged', (state) => setPlayerState(state)).then((h) => { stateHandle = h; });
    Spotify.addListener('connectionStateChanged', (ev) => setConnected(ev.connected)).then((h) => { connHandle = h; });
    return () => {
      stateHandle?.remove();
      connHandle?.remove();
    };
  }, []);

  /** Autoriza (si hace falta) y conecta — un único paso para quien toca el
   *  botón por primera vez, sin tener que entender que son dos cosas. */
  const connect = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    setBusy(true);
    try {
      await ensureInitialized();
      try {
        await Spotify.getAccessToken();
      } catch {
        await Spotify.authorize();
      }
      await Spotify.connect({ playUri: '' });
      setConnected(true);
      try {
        setPlayerState(await Spotify.getPlayerState());
      } catch {
        /* puede que todavía no haya nada sonando — no es un fallo */
      }
      return { ok: true };
    } catch (err) {
      const message = friendlyError(err);
      return { ok: false, message };
    } finally {
      setBusy(false);
    }
  }, [ensureInitialized]);

  const run = useCallback(async (action: () => Promise<void>): Promise<{ ok: boolean; message?: string }> => {
    try {
      await action();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: friendlyError(err) };
    }
  }, []);

  const togglePlay = useCallback(() => run(() => Spotify.togglePlay()), [run]);
  const skipNext = useCallback(() => run(() => Spotify.skipNext()), [run]);
  const skipPrevious = useCallback(() => run(() => Spotify.skipPrevious()), [run]);

  return { ready, connected, playerState, busy, connect, togglePlay, skipNext, skipPrevious };
}
