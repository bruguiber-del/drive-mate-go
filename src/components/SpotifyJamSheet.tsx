import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Send, Loader2, Music, Share2, Copy } from 'lucide-react';
import { Clipboard } from '@capacitor/clipboard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { useSpotifyConnection } from '@/hooks/useSpotifyConnection';
import { useSpotifyJamLink } from '@/hooks/useSpotifyJamLink';
import { supabase } from '@/integrations/supabase/client';

interface SpotifyJamSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Viaje activo — si lo hay, guardar también avisa ya mismo a quien va
   *  contigo. Sin viaje activo el enlace se guarda igual en este
   *  dispositivo (useSpotifyJamLink) y se aplica solo al primer viaje
   *  que actives después (ver useTripLifecycle.ensureActiveTrip). */
  tripId?: string | null;
}

/** Contenido compartido del panel de música del viaje — lo abren tanto el
 *  botón flotante (SpotifyJamButton, sobre el mapa) como la entrada
 *  "Música" del menú lateral, así que vive aparte en vez de duplicarse. */
const SpotifyJamSheet = ({ isOpen, onClose, tripId }: SpotifyJamSheetProps) => {
  const { toast } = useToast();
  const { profile, connecting, connect, disconnect } = useSpotifyConnection();
  const [jamLink, setJamLink] = useSpotifyJamLink();
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  // El enlace ya guardado para ESTE viaje — aparte de jamLink (lo que hay
  // escrito en el campo para guardar/actualizar), para que un pasajero que
  // abre Música vea el enlace que ya puso el conductor, no un campo vacío.
  const [tripLink, setTripLink] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !tripId) {
      setTripLink(null);
      return;
    }
    supabase
      .from('trips')
      .select('spotify_jam_link')
      .eq('id', tripId)
      .maybeSingle()
      .then(({ data }) => setTripLink(data?.spotify_jam_link ?? null));
  }, [isOpen, tripId]);

  const currentLink = tripId ? tripLink : jamLink.trim() || null;

  const handleCopyLink = async () => {
    if (!currentLink) return;
    try {
      // navigator.clipboard.writeText no es fiable dentro del WebView nativo
      // de iOS (a veces ni existe) — este plugin sí funciona ahí y cae a la
      // misma API web cuando se ejecuta en el navegador normal.
      await Clipboard.write({ string: currentLink });
      toast({ title: 'Enlace copiado', duration: 1500 });
    } catch {
      toast({ title: 'No se pudo copiar', duration: 2000 });
    }
  };

  const handleShareLink = async () => {
    if (!currentLink) return;
    try {
      if (navigator.share) {
        await navigator.share({ text: currentLink, url: currentLink });
        return;
      }
    } catch {
      return; // el usuario canceló el share nativo — no es un fallo real
    }
    handleCopyLink();
  };

  const handleConnect = async () => {
    const result = await connect();
    if (!result.ok) {
      toast({ title: 'No se pudo conectar con Spotify', description: result.message, duration: 3000 });
    }
  };

  const handleSwitchAccount = async () => {
    setSwitching(true);
    try {
      await disconnect();
      toast({ title: 'Spotify desconectado', description: 'Conecta la cuenta que quieras usar ahora.', duration: 2500 });
    } finally {
      setSwitching(false);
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
        onClose();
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

      setTripLink(link);
      toast({
        title: 'Enlace guardado',
        description: passengerIds.length > 0
          ? 'Avisado a quien ya va contigo — a quien se suba después se le manda solo.'
          : 'A quien se suba a partir de ahora se le manda solo.',
        duration: 3000,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] flex items-end justify-center"
        >
          <div className="absolute inset-0 bg-background/90 backdrop-blur-md" onClick={onClose} />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            className="relative w-full max-w-sm glass-strong rounded-t-3xl p-6 pb-8"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-foreground">Música del viaje</h3>
              <button onClick={onClose} aria-label="Cerrar">
                <X className="w-5 h-5 text-muted-foreground" />
              </button>
            </div>
            {profile ? (
              <>
                <div className="glass rounded-xl p-3 flex items-center gap-3 mb-3">
                  <div className="w-9 h-9 rounded-lg bg-success/20 flex items-center justify-center shrink-0">
                    {profile.avatarUrl ? (
                      <img src={profile.avatarUrl} alt="" className="w-9 h-9 rounded-lg object-cover" />
                    ) : (
                      <Music className="w-4 h-4 text-success" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{profile.displayName}</p>
                    <p className="text-xs text-muted-foreground">Cuenta de Spotify conectada</p>
                  </div>
                  <Button size="sm" variant="ghost" disabled={switching} onClick={handleSwitchAccount}>
                    {switching ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Desconectar'}
                  </Button>
                </div>
                {currentLink && (
                  <div className="glass rounded-xl p-3 mb-3">
                    <p className="text-xs text-muted-foreground mb-1.5">Enlace del Jam de este viaje</p>
                    <div className="flex items-center gap-2">
                      <p className="flex-1 min-w-0 text-sm text-foreground truncate bg-muted rounded-lg px-3 py-2">
                        {currentLink}
                      </p>
                      <Button type="button" variant="outline" size="icon" onClick={handleCopyLink} aria-label="Copiar enlace">
                        <Copy className="w-4 h-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" onClick={handleShareLink} aria-label="Compartir enlace">
                        <Share2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                )}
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
                <Button type="button" className="w-full" disabled={connecting} onClick={handleConnect}>
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  Conectar Spotify
                </Button>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default SpotifyJamSheet;
