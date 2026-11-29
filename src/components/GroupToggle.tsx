import { motion } from 'framer-motion';
import { Car } from 'lucide-react';
import { cn } from '@/lib/utils';

interface GroupToggleProps {
  isGroup: boolean;
  onToggle: () => void;
}

/** Mismo patrón que DriverToggle/PassengerToggle — un tercer tono (accent,
 *  el azul ya usado en el resto de la app) para no repetir el verde del
 *  conductor ni el naranja del pasajero. En vez de un icono único, 3 coches
 *  superpuestos (lucide no trae uno de "varios coches" hecho), igual que
 *  Users ya se lee como "dos personas" para el pasajero. */
const GroupToggle = ({ isGroup, onToggle }: GroupToggleProps) => {
  return (
    <motion.button
      onClick={onToggle}
      className={cn(
        "relative flex items-center gap-2 px-3 py-2 rounded-full font-semibold transition-all duration-300",
        "border-2",
        isGroup
          ? "bg-accent/20 border-accent text-accent shadow-lg shadow-accent/30"
          : "bg-muted/50 border-border text-muted-foreground hover:bg-muted"
      )}
      whileTap={{ scale: 0.95 }}
    >
      <motion.div
        className={cn(
          "w-8 h-8 rounded-full flex items-center justify-center transition-colors",
          isGroup ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"
        )}
      >
        <div className="flex items-center -space-x-1.5">
          <Car className="w-3 h-3" />
          <Car className="w-3 h-3" />
          <Car className="w-3 h-3" />
        </div>
      </motion.div>

      <span className="text-xs font-bold pr-0.5">
        {isGroup ? 'En grupo' : 'Off'}
      </span>

      {isGroup && (
        <motion.div
          className="absolute -right-0.5 -top-0.5 w-3 h-3 bg-accent rounded-full"
          animate={{ scale: [1, 1.2, 1], opacity: [1, 0.7, 1] }}
          transition={{ duration: 2, repeat: Infinity }}
        />
      )}
    </motion.button>
  );
};

export default GroupToggle;
