import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, User, Car, Loader2, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { supabase } from '@/integrations/supabase/client';

export interface TripCompanionsTarget {
  id: string;
  role: 'driver' | 'passenger';
}

interface Companion {
  id: string;
  name: string;
  kind: 'conductor' | 'pasajero';
}

const MIN_LENGTH = 10;

/** Desde un viaje concreto del historial: con quién lo compartiste, con un
 *  botón de denunciar junto a cada uno — antes solo se podía denunciar
 *  "en general" desde Ayuda, sin apuntar a nadie en concreto salvo que el
 *  viaje estuviera activo en ese momento. */
const TripCompanionsSheet = ({ target, onClose }: { target: TripCompanionsTarget | null; onClose: () => void }) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [companions, setCompanions] = useState<Companion[]>([]);
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!target) {
      setCompanions([]);
      setReportingId(null);
      setDescription('');
      return;
    }
    setLoading(true);
    supabase.functions
      .invoke('get-trip-companions', { body: { tripId: target.id } })
      .then(({ data, error }) => {
        if (error || !data) {
          setCompanions([]);
          return;
        }
        const result = data as { driver?: { id: string; name: string }; passengers: { id: string; name: string }[] };
        const list: Companion[] = [];
        if (result.driver) list.push({ id: result.driver.id, name: result.driver.name, kind: 'conductor' });
        for (const p of result.passengers) list.push({ id: p.id, name: p.name, kind: 'pasajero' });
        setCompanions(list);
      })
      .finally(() => setLoading(false));
  }, [target]);

  const startReporting = (id: string) => {
    setReportingId(id);
    setDescription('');
  };

  const handleSendReport = async (companion: Companion) => {
    if (description.trim().length < MIN_LENGTH || !target) return;
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('submit-report', {
        body: {
          kind: companion.kind,
          description: description.trim(),
          tripId: target.id,
          reportedUserId: companion.id,
        },
      });
      if (error || !data?.ok) {
        toast({
          title: 'No se pudo enviar la denuncia',
          description: (data as { error?: string } | null)?.error ?? error?.message ?? 'Inténtalo de nuevo en un momento.',
          variant: 'destructive',
          duration: 3500,
        });
        return;
      }
      toast({ title: 'Denuncia enviada', description: 'Un admin la revisará lo antes posible.', duration: 3000 });
      setReportingId(null);
      setDescription('');
    } finally {
      setSending(false);
    }
  };

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] flex items-end justify-center"
        >
          <div className="absolute inset-0 bg-background/90 backdrop-blur-md" onClick={onClose} />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            className="relative w-full max-w-sm glass-strong rounded-t-3xl p-6 pb-8 max-h-[80vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-foreground">Quién iba contigo</h3>
              <button onClick={onClose} aria-label="Cerrar">
                <X className="w-5 h-5 text-muted-foreground" />
              </button>
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
              </div>
            ) : companions.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                {target.role === 'driver' ? 'Fuiste solo, sin pasajeros.' : 'No se ha podido cargar a los acompañantes.'}
              </p>
            ) : (
              <div className="space-y-3">
                {companions.map((companion) => (
                  <div key={companion.id} className="glass rounded-xl p-3 space-y-2">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-muted flex items-center justify-center shrink-0">
                        {companion.kind === 'conductor' ? (
                          <Car className="w-4 h-4 text-primary" />
                        ) : (
                          <User className="w-4 h-4 text-secondary" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-foreground truncate">{companion.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {companion.kind === 'conductor' ? 'Conductor' : 'Pasajero'}
                        </p>
                      </div>
                      {reportingId !== companion.id && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive shrink-0"
                          onClick={() => startReporting(companion.id)}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 mr-1" />
                          Denunciar
                        </Button>
                      )}
                    </div>

                    {reportingId === companion.id && (
                      <div className="space-y-2 pt-1">
                        <textarea
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          rows={3}
                          placeholder="Qué ha pasado (mín. 10 letras)..."
                          className="w-full text-sm px-3 py-2 rounded-lg bg-muted text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none"
                        />
                        <div className="flex gap-2">
                          <Button variant="ghost" size="sm" className="flex-1" onClick={() => setReportingId(null)} disabled={sending}>
                            Cancelar
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            className="flex-1"
                            disabled={description.trim().length < MIN_LENGTH || sending}
                            onClick={() => handleSendReport(companion)}
                          >
                            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Enviar denuncia'}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default TripCompanionsSheet;
