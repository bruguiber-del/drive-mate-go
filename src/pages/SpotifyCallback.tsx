import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSpotifyConnection } from '@/hooks/useSpotifyConnection';

/** Vuelta de Spotify en la versión web (en la app nativa vuelve por el
 *  esquema propio app.vimatch.ios://, gestionado en useSpotifyConnection).
 *  Esta página solo existe un instante: hace el canje y vuelve a "/". */
const SpotifyCallback = () => {
  const [params] = useSearchParams();
  const { completeExchange } = useSpotifyConnection();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const code = params.get('code');
    const state = params.get('state');
    const spotifyError = params.get('error');
    if (spotifyError) {
      setError('Spotify: ' + spotifyError);
      return;
    }
    if (!code || !state) {
      setError('Faltan datos en la respuesta de Spotify.');
      return;
    }
    completeExchange(code, state, `${window.location.origin}/spotify-callback`).then((result) => {
      if (!result?.ok) {
        setError(result?.message ?? 'No se pudo conectar con Spotify.');
        return;
      }
      window.location.replace('/');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background">
      <div className="max-w-sm text-center">
        {error ? (
          <>
            <h1 className="text-lg font-bold text-foreground mb-2">No se pudo conectar Spotify</h1>
            <p className="text-sm text-muted-foreground mb-4">{error}</p>
            <a href="/" className="text-sm text-primary underline">Volver a VIMATCH</a>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Conectando con Spotify…</p>
        )}
      </div>
    </main>
  );
};

export default SpotifyCallback;
