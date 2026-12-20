import { useEffect, useState } from 'react';
import { Users, MapPinned, ShieldCheck, Radar } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

const SEEN_KEY = 'vimatch_onboarding_seen_v1';

const STEPS = [
  {
    icon: Users,
    title: 'Conductor o pasajero',
    description:
      'En "Programar viaje" eliges si vas a llevar gente (conductor) o buscas plaza (pasajero). Puedes ser las dos cosas con la misma cuenta.',
  },
  {
    icon: MapPinned,
    title: 'Paradas y desvíos',
    description:
      'Añade paradas intermedias a tu ruta habitual. Si un pasajero te pide un pequeño desvío, solo paga los km extra que de verdad conduces — nunca más.',
  },
  {
    icon: ShieldCheck,
    title: 'Fianza de reserva',
    description:
      'Al aceptar una reserva con antelación se cobra una pequeña fianza para confirmarla de verdad. Si el conductor cancela, se devuelve entera; si cancela el pasajero, no.',
  },
  {
    icon: Radar,
    title: 'Avisos en la carretera',
    description:
      'VIMATCH te avisa de radares (oficiales y reportados por otros conductores), policía, obras y atascos mientras navegas — como en cualquier otro navegador.',
  },
] as const;

interface OnboardingTourProps {
  /** Solo se muestra cuando esto es true (normalmente: ya ha iniciado
   *  sesión) — antes de eso no tiene sentido explicar la app. */
  enabled: boolean;
}

/**
 * Explicación guiada de 4 pasos la primera vez que alguien abre la app ya
 * con sesión iniciada — antes no había ninguna introducción: quien
 * entraba por primera vez se encontraba el selector conductor/pasajero,
 * las paradas, el desvío pagado y la fianza sin que nada se lo explicara.
 * Se guarda en este dispositivo (no en la cuenta) que ya se ha visto, para
 * no repetirla en cada sesión.
 */
const OnboardingTour = ({ enabled }: OnboardingTourProps) => {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    if (localStorage.getItem(SEEN_KEY)) return;
    setOpen(true);
  }, [enabled]);

  const finish = () => {
    localStorage.setItem(SEEN_KEY, '1');
    setOpen(false);
  };

  const current = STEPS[step];
  const Icon = current.icon;
  const isLast = step === STEPS.length - 1;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) finish(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="items-center text-center">
          <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
            <Icon className="h-7 w-7 text-primary" />
          </div>
          <DialogTitle>{current.title}</DialogTitle>
          <DialogDescription>{current.description}</DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-center gap-1.5 py-2">
          {STEPS.map((_, i) => (
            <span
              key={i}
              className={cn(
                'h-1.5 w-1.5 rounded-full transition-colors',
                i === step ? 'bg-primary' : 'bg-muted-foreground/30',
              )}
            />
          ))}
        </div>

        <DialogFooter className="flex-row gap-2 sm:justify-between">
          <Button variant="ghost" onClick={finish} className="text-muted-foreground">
            Saltar
          </Button>
          <Button onClick={() => (isLast ? finish() : setStep((s) => s + 1))}>
            {isLast ? 'Entendido' : 'Siguiente'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default OnboardingTour;
