import { useState, useCallback } from 'react';
import { Share2, Copy, Loader2, LogOut, Car } from 'lucide-react';
import { Clipboard } from '@capacitor/clipboard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';
import type { GroupTripPeer } from '@/hooks/useGroupTripPeers';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';

interface GroupTripSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Tu propio viaje activo — hace falta para crear/unirte a un grupo. */
  tripId: string | null;
  groupId: string | null;
  groupCode: string | null;
  peers: GroupTripPeer[];
  onGroupCreated: (groupId: string, code: string) => void;
  onGroupJoined: (groupId: string) => void;
  onLeaveGroup: () => void;
}

/** Crear/unirse a un "viaje en grupo" (varios coches viéndose entre sí) y
 *  gestionar el que ya tienes — mismo patrón de hoja que SavedPlacesSheet. */
const GroupTripSheet = ({ isOpen, onClose, tripId, groupId, groupCode, peers, onGroupCreated, onGroupJoined, onLeaveGroup }: GroupTripSheetProps) => {
  const { toast } = useToast();
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleCreate = useCallback(async () => {
    if (!tripId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('group-trip-create', { body: { tripId } });
      const result = data as { groupId?: string; code?: string; error?: string } | null;
      if (error || !result?.groupId || !result.code) {
        toast({ title: 'No se pudo crear el grupo', description: result?.error ?? 'Inténtalo de nuevo', duration: 3000 });
        return;
      }
      onGroupCreated(result.groupId, result.code);
    } finally {
      setLoading(false);
    }
  }, [tripId, onGroupCreated, toast]);

  const handleJoin = useCallback(async () => {
    if (!tripId || joinCode.trim().length < 6) {
      toast({ title: 'El código tiene 6 letras/números', duration: 2000 });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('group-trip-join', {
        body: { tripId, code: joinCode.trim().toUpperCase() },
      });
      const result = data as { groupId?: string; error?: string } | null;
      if (error || !result?.groupId) {
        toast({ title: 'No se pudo unir al grupo', description: result?.error ?? 'Código no válido', duration: 3000 });
        return;
      }
      setJoinCode('');
      onGroupJoined(result.groupId);
    } finally {
      setLoading(false);
    }
  }, [tripId, joinCode, onGroupJoined, toast]);

  const shareText = groupCode
    ? `Únete a mi viaje en grupo en VIMATCH — código ${groupCode}. Ábrelo en la app, en "Viaje en grupo" → "Unirme con código".`
    : '';

  const handleShare = useCallback(async () => {
    if (!groupCode) return;
    try {
      if (navigator.share) {
        await navigator.share({ text: shareText });
        return;
      }
    } catch {
      /* canceló el share nativo */
    }
    try {
      await Clipboard.write({ string: shareText });
      toast({ title: 'Copiado — pégalo donde quieras mandarlo', duration: 2000 });
    } catch {
      toast({ title: 'No se pudo copiar', duration: 2000 });
    }
  }, [groupCode, shareText, toast]);

  return (
    <Drawer open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="max-h-[80vh] bg-background border-border">
        <div className="overflow-y-auto px-4 pb-6">
          <DrawerHeader className="px-0 pt-2 pb-3">
            <DrawerTitle className="text-lg font-bold text-foreground">Viaje en grupo</DrawerTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Varios coches viajando juntos — veis la posición, la próxima parada y el destino de los demás.
            </p>
          </DrawerHeader>

          {!groupId ? (
            <div className="space-y-4">
              <Button type="button" className="w-full" disabled={loading || !tripId} onClick={handleCreate}>
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Crear grupo'}
              </Button>

              <div className="flex items-center gap-2">
                <div className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">o</span>
                <div className="h-px flex-1 bg-border" />
              </div>

              <div className="space-y-2">
                <Input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 6))}
                  placeholder="Código de 6 caracteres"
                  className="text-center text-xl font-bold tracking-[0.3em] py-5"
                />
                <Button type="button" variant="outline" className="w-full" disabled={loading} onClick={handleJoin}>
                  Unirme con código
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {groupCode && (
                <div className="glass rounded-xl p-3">
                  <p className="text-xs text-muted-foreground mb-1.5">Código del grupo — compártelo para que se sume otro coche</p>
                  <div className="flex items-center gap-2">
                    <p className="flex-1 text-center text-xl font-bold tracking-[0.3em] text-foreground bg-muted rounded-lg py-2">
                      {groupCode}
                    </p>
                    <Button type="button" variant="outline" size="icon" onClick={handleShare} aria-label="Compartir código">
                      <Share2 className="w-4 h-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => Clipboard.write({ string: groupCode }).then(() => toast({ title: 'Código copiado', duration: 1500 }))}
                      aria-label="Copiar código"
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              )}

              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                  Coches del grupo {peers.length > 0 && `(${peers.length})`}
                </p>
                {peers.length === 0 ? (
                  <p className="text-sm text-muted-foreground px-1">Todavía no se ha unido ningún otro coche.</p>
                ) : (
                  <div className="space-y-2">
                    {peers.map((peer) => (
                      <div key={peer.tripId} className="glass rounded-xl p-3 flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-accent/15 flex items-center justify-center shrink-0">
                          <Car className="w-4 h-4 text-accent" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground truncate">
                            {peer.nextStop?.name ?? peer.destination?.name ?? 'En camino'}
                          </p>
                          {peer.freeSeats != null && (
                            <p className="text-xs text-muted-foreground">{peer.freeSeats} plazas libres</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <Button type="button" variant="ghost" className="w-full text-destructive" onClick={onLeaveGroup}>
                <LogOut className="w-4 h-4 mr-1.5" />
                Salir del grupo
              </Button>
            </div>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
};

export default GroupTripSheet;
