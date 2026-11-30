import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Disc3, X, SkipBack, SkipForward, Play, Pause, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useSpotifyPlayback } from '@/hooks/useSpotifyPlayback';

/** Botón redondo (mismo lenguaje visual que RoadAlertButton) para
 *  controlar la reproducción real de Spotify sin salir de VIMATCH —
 *  habla con la app de Spotify instalada vía su SDK "App Remote", no con
 *  un enlace ni con la cuenta conectada en Mi Perfil (son cosas
 *  independientes). */
const SpotifyPlaybackButton = () => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const { connected, playerState, busy, connect, togglePlay, skipNext, skipPrevious } = useSpotifyPlayback();

  const handleConnect = async () => {
    const result = await connect();
    if (!result.ok && result.message) {
      toast({ title: 'No se pudo conectar con Spotify', description: result.message, duration: 4000 });
    }
  };

  const handleAction = async (action: () => Promise<{ ok: boolean; message?: string }>) => {
    const result = await action();
    if (!result.ok && result.message) {
      toast({ title: 'Spotify', description: result.message, duration: 3000 });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Controlar la música de Spotify"
        className="relative w-16 h-16 rounded-full flex flex-col items-center justify-center shrink-0 border-4 border-success bg-card shadow-lg pointer-events-auto transition-colors"
      >
        <Disc3 className="w-6 h-6 text-success" />
        <span className="text-[9px] font-bold leading-none mt-1 text-success">Música</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-end justify-center"
          >
            <div className="absolute inset-0 bg-background/90 backdrop-blur-md" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              className="relative w-full max-w-sm glass-strong rounded-t-3xl p-6 pb-8"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-foreground">Música (Spotify)</h3>
                <button onClick={() => setOpen(false)} aria-label="Cerrar">
                  <X className="w-5 h-5 text-muted-foreground" />
                </button>
              </div>

              {!connected ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Controla la reproducción de Spotify sin salir de VIMATCH.
                    Necesita la app de Spotify instalada y tu cuenta en la
                    lista de prueba de VIMATCH.
                  </p>
                  <Button className="w-full" disabled={busy} onClick={handleConnect}>
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Conectar con Spotify'}
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="text-center">
                    <p className="font-semibold text-foreground truncate">
                      {playerState?.track?.name ?? 'Sin nada sonando ahora mismo'}
                    </p>
                    {playerState?.track?.artistName && (
                      <p className="text-sm text-muted-foreground truncate">{playerState.track.artistName}</p>
                    )}
                  </div>
                  <div className="flex items-center justify-center gap-6">
                    <button
                      type="button"
                      onClick={() => handleAction(skipPrevious)}
                      aria-label="Canción anterior"
                      className="w-12 h-12 rounded-full flex items-center justify-center bg-muted hover:bg-muted/70 transition-colors"
                    >
                      <SkipBack className="w-5 h-5 text-foreground" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAction(togglePlay)}
                      aria-label={playerState?.paused ? 'Reproducir' : 'Pausar'}
                      className="w-16 h-16 rounded-full flex items-center justify-center bg-success text-success-foreground shadow-lg"
                    >
                      {playerState?.paused ? <Play className="w-7 h-7 ml-0.5" /> : <Pause className="w-7 h-7" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAction(skipNext)}
                      aria-label="Siguiente canción"
                      className="w-12 h-12 rounded-full flex items-center justify-center bg-muted hover:bg-muted/70 transition-colors"
                    >
                      <SkipForward className="w-5 h-5 text-foreground" />
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export default SpotifyPlaybackButton;
