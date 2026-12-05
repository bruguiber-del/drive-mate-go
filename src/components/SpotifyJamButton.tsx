import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Music, X, Send, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { useSpotifyConnection } from '@/hooks/useSpotifyConnection';
import { useSpotifyJamLink } from '@/hooks/useSpotifyJamLink';
import { supabase } from '@/integrations/supabase/client';

interface SpotifyJamButtonProps {
  /** Viaje activo — si lo hay, guardar también avisa ya mismo a quien va
   *  contigo. Sin viaje activo el enlace se guarda igual en este
   *  dispositivo (useSpotifyJamLink) y se aplica solo al primer viaje
   *  que actives después (ver useTripLifecycle.ensureActiveTrip). */
  tripId?: string | null;
}

/** Botón redondo (mismo lenguaje visual que RoadAlertButton) para la
 *  música del viaje — siempre visible, aunque Spotify no esté conectado
 *  todavía: sin conexión, pulsarlo pide conectar en vez de abrir el campo
 *  del enlace (antes el botón entero desaparecía, lo que lo hacía
 *  invisible/imposible de descubrir para quien nunca había entrado a Mi
 *  Perfil). Spotify no tiene ninguna forma pública de crear ni leer un
 *  Jam: esto no "crea" nada, solo guarda el enlace que el propio Spotify
 *  ya generó (su botón de compartir, dentro del Jam) y avisa por push — a
 *  quien ya va contigo ahora mismo, y a quien se suba después (ver
 *  useTripLifecycle, que añade este mismo enlace al aviso de "viaje
 *  aceptado"). */
const SpotifyJamButton = ({ tripId }: SpotifyJamButtonProps) => {
  const { toast } = useToast();
  const { profile, loading, connecting, connect } = useSpotifyConnection();
  const [open, setOpen] = useState(false);
  const [jamLink, setJamLink] = useSpotifyJamLink();
  const [saving, setSaving] = useState(false);

  if (loading) return null;

  const handleConnect = async () => {
    const result = await connect();
    if (!result.ok) {
      toast({ title: 'No se pudo conectar con Spotify', description: result.message, duration: 3000 });
    }
  };

  const handleSave = async () => {
    const link = jamLink.trim();
    if (!link) return;
    setSaving(true);
    try {
      if (!tripId) {
        // Sin viaje activo todavía — ya se ha guardado en este
        // dispositivo (useSpotifyJamLink); se aplicará solo en cuanto
        // actives el modo conductor.
        toast({
          title: 'Enlace guardado',
          description: 'Se aplicará solo en cuanto actives el modo conductor.',
          duration: 3000,
        });
        setOpen(false);
        return;
      }

      const { error } = await supabase.from('trips').update({ spotify_jam_link: link }).eq('id', tripId);
      if (error) {
        toast({ title: 'No se pudo guardar el enlace', description: error.message, duration: 3000 });
        return;
      }

      // A quien YA va contigo ahora mismo — a quien se suba después se le
      // manda solo, en cuanto el conductor le acepta (useTripLifecycle).
      const { data: passengers } = await supabase
        .from('trip_passengers')
        .select('passenger_id')
        .eq('trip_id', tripId)
        .in('status', ['waiting_pickup', 'picked_up']);
      const passengerIds = [...new Set((passengers ?? []).map((p) => p.passenger_id).filter(Boolean))];
      await Promise.allSettled(
        passengerIds.map((targetUserId) =>
          supabase.functions.invoke('send-push-notification', {
            body: {
              tripId,
              targetUserId,
              title: 'Música para el viaje',
              body: `Tu conductor ha compartido un Jam de Spotify: ${link}`,
              tag: 'spotify-jam',
            },
          }),
        ),
      );

      toast({
        title: 'Enlace guardado',
        description: passengerIds.length > 0
          ? 'Avisado a quien ya va contigo — a quien se suba después se le manda solo.'
          : 'A quien se suba a partir de ahora se le manda solo.',
        duration: 3000,
      });
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Música del viaje (Spotify Jam)"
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
              {profile ? (
                <>
                  <p className="text-sm text-muted-foreground mb-3">
                    Crea un Jam en Spotify, copia su enlace de invitación (el botón de
                    compartir de Spotify) y pégalo aquí — puedes hacerlo en cualquier
                    momento, no hace falta tener el modo conductor activo todavía.
                    Se manda solo a quien va contigo ahora y a quien se suba después.
                  </p>
                  <div className="flex items-center gap-2">
                    <Input
                      value={jamLink}
                      onChange={(e) => setJamLink(e.target.value)}
                      placeholder="Pega aquí el enlace del Jam"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={!jamLink.trim() || saving}
                      onClick={handleSave}
                      aria-label="Guardar y avisar a los pasajeros"
                    >
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground mb-3">
                    Conecta Spotify para poder usar esta función — así puedes compartir
                    la música del viaje con quien va contigo.
                  </p>
                  <Button
                    type="button"
                    className="w-full"
                    disabled={connecting}
                    onClick={handleConnect}
                  >
                    {connecting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                    Conectar Spotify
                  </Button>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export default SpotifyJamButton;
