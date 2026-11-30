import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Music, X, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { useSpotifyConnection } from '@/hooks/useSpotifyConnection';

/** Botón redondo (mismo lenguaje visual que RoadAlertButton) para compartir
 *  la música del viaje — solo aparece con Spotify ya conectado (Mi Perfil).
 *  Spotify no tiene ninguna forma pública de crear ni leer un Jam: esto no
 *  "crea" nada, solo reenvía con un toque el enlace que el propio Spotify
 *  ya generó (su botón de compartir, dentro del Jam) a quien vaya en el
 *  coche. */
const SpotifyJamButton = () => {
  const { toast } = useToast();
  const { profile, loading } = useSpotifyConnection();
  const [open, setOpen] = useState(false);
  const [jamLink, setJamLink] = useState('');

  if (loading || !profile) return null;

  const handleShare = async () => {
    const link = jamLink.trim();
    if (!link) return;
    const shareText = `Únete a la música del viaje en Spotify: ${link}`;
    try {
      if (navigator.share) {
        await navigator.share({ text: shareText });
        setOpen(false);
        return;
      }
    } catch {
      /* el usuario canceló el share nativo — no es un fallo real */
    }
    try {
      await navigator.clipboard.writeText(shareText);
      toast({ title: 'Copiado — pégalo donde quieras mandarlo', duration: 2000 });
    } catch {
      toast({ title: 'No se pudo copiar', duration: 2000 });
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Compartir música del viaje (Spotify Jam)"
        className="relative w-16 h-16 rounded-full flex flex-col items-center justify-center shrink-0 border-4 border-success bg-card shadow-lg pointer-events-auto transition-colors"
      >
        <Music className="w-6 h-6 text-success" />
        <span className="text-[9px] font-bold leading-none mt-1 text-success">Jam</span>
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
                <h3 className="text-lg font-bold text-foreground">Música del viaje</h3>
                <button onClick={() => setOpen(false)} aria-label="Cerrar">
                  <X className="w-5 h-5 text-muted-foreground" />
                </button>
              </div>
              <p className="text-sm text-muted-foreground mb-3">
                Crea un Jam en Spotify, copia su enlace de invitación (el botón de
                compartir de Spotify) y pégalo aquí para mandárselo a quien vaya contigo.
              </p>
              <div className="flex items-center gap-2">
                <Input
                  value={jamLink}
                  onChange={(e) => setJamLink(e.target.value)}
                  placeholder="Pega aquí el enlace del Jam"
                  className="flex-1"
                />
                <Button type="button" variant="outline" size="icon" disabled={!jamLink.trim()} onClick={handleShare} aria-label="Compartir enlace del Jam">
                  <Share2 className="w-4 h-4" />
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export default SpotifyJamButton;
