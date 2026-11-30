import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { supabase } from '@/integrations/supabase/client';

/** Mismo esquema propio (registrado en Info.plist) que ya usa el login con
 *  Google, con otra ruta — Spotify tampoco puede "recargar" esta pantalla
 *  dentro de la app nativa, vuelve abriendo la app por este esquema. */
const NATIVE_REDIRECT = 'app.vimatch.ios://spotify-callback';
const PKCE_VERIFIER_KEY = 'vimatch_spotify_pkce_verifier';
const PKCE_STATE_KEY = 'vimatch_spotify_pkce_state';

export interface SpotifyProfile {
  displayName: string;
  avatarUrl: string | null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes).slice(0, length);
}

/** PKCE: Spotify exige que el "code_verifier" original nunca viaje — solo
 *  su hash (S256), para que un code interceptado de camino no sirva de nada
 *  sin el verifier que se quedó en este dispositivo. */
async function codeChallengeFromVerifier(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

/** Conexión de Spotify (identidad, no reproducción) — basta con demostrar
 *  una vez que la cuenta existe; de ahí en adelante solo hace falta
 *  recordar el nombre/foto que se guardaron entonces (ver spotify-connect).
 *  "Compartir el Jam" (DriverSettingsSheet) no depende de este hook en
 *  absoluto: Spotify no tiene forma pública de crear o leer un Jam, así
 *  que esa parte solo reenvía el enlace que el propio Spotify ya generó. */
export function useSpotifyConnection() {
  const [profile, setProfile] = useState<SpotifyProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const exchangingRef = useRef(false);

  const loadStatus = useCallback(async () => {
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData?.user?.id;
    if (!userId) {
      setLoading(false);
      return;
    }
    const { data } = await supabase
      .from('spotify_connections')
      .select('display_name, avatar_url')
      .eq('user_id', userId)
      .maybeSingle();
    setProfile(data ? { displayName: data.display_name ?? 'tu cuenta de Spotify', avatarUrl: data.avatar_url } : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const completeExchange = useCallback(async (code: string, state: string, redirectUri: string) => {
    if (exchangingRef.current) return;
    exchangingRef.current = true;
    setConnecting(true);
    try {
      const savedState = sessionStorage.getItem(PKCE_STATE_KEY);
      const codeVerifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
      sessionStorage.removeItem(PKCE_STATE_KEY);
      sessionStorage.removeItem(PKCE_VERIFIER_KEY);
      if (!codeVerifier || !savedState || savedState !== state) {
        return { ok: false as const, message: 'La respuesta de Spotify no coincide con el intento de conexión — inténtalo de nuevo.' };
      }
      const { data, error } = await supabase.functions.invoke('spotify-connect', {
        body: { code, codeVerifier, redirectUri },
      });
      const result = data as { displayName?: string; avatarUrl?: string | null; error?: string } | null;
      if (error || !result || result.error) {
        return { ok: false as const, message: result?.error ?? 'No se pudo conectar con Spotify.' };
      }
      setProfile({ displayName: result.displayName ?? 'tu cuenta de Spotify', avatarUrl: result.avatarUrl ?? null });
      return { ok: true as const };
    } finally {
      exchangingRef.current = false;
      setConnecting(false);
    }
  }, []);

  // Vuelta de Spotify dentro de la app nativa.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let urlHandle: { remove: () => void } | undefined;
    let finishedHandle: { remove: () => void } | undefined;

    CapacitorApp.addListener('appUrlOpen', async ({ url }) => {
      if (!url.startsWith(NATIVE_REDIRECT)) return;
      Browser.close().catch(() => { /* puede que ya estuviera cerrado */ });
      const params = new URL(url).searchParams;
      const code = params.get('code');
      const state = params.get('state');
      if (code && state) await completeExchange(code, state, NATIVE_REDIRECT);
    }).then((h) => { urlHandle = h; });

    // Si el usuario cierra el navegador sin llegar a completar el login
    // (cancelar, volver atrás), esto es lo único que avisa de que ya no
    // hay nada en marcha — si no, el botón se quedaría en "Conectando..."
    // para siempre.
    Browser.addListener('browserFinished', () => setConnecting(false)).then((h) => { finishedHandle = h; });

    return () => {
      urlHandle?.remove();
      finishedHandle?.remove();
    };
  }, [completeExchange]);

  const connect = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined;
    if (!clientId) {
      return { ok: false, message: 'Spotify todavía no está configurado en la app.' };
    }
    setConnecting(true);
    try {
      const isNative = Capacitor.isNativePlatform();
      const redirectUri = isNative ? NATIVE_REDIRECT : `${window.location.origin}/spotify-callback`;
      const verifier = randomString(96);
      const state = randomString(32);
      const challenge = await codeChallengeFromVerifier(verifier);
      sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
      sessionStorage.setItem(PKCE_STATE_KEY, state);

      const authorizeUrl = `https://accounts.spotify.com/authorize?${new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        code_challenge_method: 'S256',
        code_challenge: challenge,
        state,
        scope: 'user-read-private user-read-email',
      }).toString()}`;

      if (isNative) {
        await Browser.open({ url: authorizeUrl });
      } else {
        window.location.href = authorizeUrl;
      }
      return { ok: true };
    } catch {
      setConnecting(false);
      return { ok: false, message: 'No se pudo abrir Spotify.' };
    }
  }, []);

  const disconnect = useCallback(async () => {
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData?.user?.id;
    if (!userId) return;
    await supabase.from('spotify_connections').delete().eq('user_id', userId);
    setProfile(null);
  }, []);

  return { profile, loading, connecting, connect, disconnect, completeExchange };
}
