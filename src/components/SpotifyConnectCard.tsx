import { Music, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useSpotifyConnection } from '@/hooks/useSpotifyConnection';

/** Conectar Spotify — solo identidad (ver useSpotifyConnection), para que
 *  "Compartir Jam" en el panel de conductor sepa que hay cuenta de Spotify
 *  antes de ofrecerlo. */
const SpotifyConnectCard = () => {
  const { toast } = useToast();
  const { profile, loading, connecting, connect, disconnect } = useSpotifyConnection();

  const handleConnect = async () => {
    const result = await connect();
    if (!result.ok) {
      toast({ title: 'No se pudo conectar Spotify', description: result.message, duration: 3500 });
    }
  };

  const handleDisconnect = async () => {
    await disconnect();
    toast({ title: 'Spotify desconectado', duration: 2000 });
  };

  if (loading) return null;

  return (
    <div className="glass rounded-xl p-4 flex items-center gap-3 mb-3">
      <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${profile ? 'bg-success/20' : 'bg-muted'}`}>
        {profile?.avatarUrl ? (
          <img src={profile.avatarUrl} alt="" className="w-10 h-10 rounded-lg object-cover" />
        ) : (
          <Music className={`w-5 h-5 ${profile ? 'text-success' : 'text-muted-foreground'}`} />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-medium text-foreground">Spotify</p>
        <p className="text-sm text-muted-foreground truncate">
          {profile ? `Conectado como ${profile.displayName}` : 'Conecta tu cuenta para compartir el Jam del viaje'}
        </p>
      </div>
      {profile ? (
        <Button size="sm" variant="ghost" onClick={handleDisconnect}>
          Desconectar
        </Button>
      ) : (
        <Button size="sm" disabled={connecting} onClick={handleConnect}>
          {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Conectar'}
        </Button>
      )}
    </div>
  );
};

export default SpotifyConnectCard;
