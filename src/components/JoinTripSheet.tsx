import { useState, useCallback } from 'react';
import { Heart, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';

interface JoinTripSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Ubicación real para mandar como origen al unirse — sin esto no se
   *  puede verificar que encajas en la ruta del conductor. */
  userLocation?: [number, number] | null;
  /** La petición queda 'requested', igual que una búsqueda normal — hay que
   *  esperar a que el conductor la acepte. Se pasa el id de esa fila para
   *  poder vigilarla (useJoinedTripWatcher) hasta que responda. */
  onJoined: (tripPassengerId: string, driverName: string) => void;
}

/** Teclear el código que te pasó un conductor — se une directamente a SU
 *  coche, sin pasar por la búsqueda de conductor cercano. */
const JoinTripSheet = ({ isOpen, onClose, userLocation, onJoined }: JoinTripSheetProps) => {
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleJoin = useCallback(async () => {
    if (code.trim().length < 6) {
      toast({ title: 'El código tiene 6 letras/números', duration: 2000 });
      return;
    }
    if (!userLocation) {
      toast({ title: 'Esperando tu ubicación GPS', description: 'Inténtalo de nuevo en unos segundos', duration: 2500 });
      return;
    }
    setLoading(true);
    try {
      const [lat, lng] = userLocation;
      const { data, error } = await supabase.functions.invoke('trip-invite-join', {
        body: { code: code.trim().toUpperCase(), originLat: lat, originLng: lng, originName: 'Mi ubicación actual' },
      });
      const result = data as { tripPassengerId?: string; driverName?: string; error?: string } | null;
      if (error || !result?.tripPassengerId) {
        toast({ title: 'No se pudo unir', description: result?.error ?? 'Código no válido', duration: 3000 });
        return;
      }
      toast({ title: `Petición enviada a ${result.driverName ?? 'el conductor'}`, description: 'Espera a que te acepte', duration: 2500 });
      onJoined(result.tripPassengerId, result.driverName ?? 'el conductor');
      setCode('');
      onClose();
    } finally {
      setLoading(false);
    }
  }, [code, userLocation, toast, onJoined, onClose]);

  return (
    <Drawer open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="max-h-[70vh] bg-background border-border">
        <div className="px-4 pb-6">
          <DrawerHeader className="px-0 pt-2 pb-3">
            <DrawerTitle className="text-lg font-bold text-foreground flex items-center gap-2">
              <Heart className="w-5 h-5 text-primary" />
              Unirme a un viaje
            </DrawerTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Escribe el código de 6 caracteres que te pasó tu conductor.
            </p>
          </DrawerHeader>

          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 6))}
            placeholder="ABC123"
            autoCapitalize="characters"
            className="text-center text-2xl font-bold tracking-[0.3em] py-6 mb-3"
          />

          <Button className="w-full" disabled={loading} onClick={handleJoin}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Unirme'}
          </Button>
        </div>
      </DrawerContent>
    </Drawer>
  );
};

export default JoinTripSheet;
