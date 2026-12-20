import { Radar } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RADAR_POINT_COLOR } from '@/lib/mapMarkerElements';

interface RadarsToggleProps {
  /** true = se ven TODOS los radares de la zona visible (para planear
   *  ruta); false (por defecto) = solo los que están cerca de ti o en la
   *  ruta seleccionada — los avisos de voz/pantalla saltan igual en
   *  ambos casos. */
  showAll: boolean;
  onToggle: () => void;
}

/** Mismo lenguaje visual que SpotifyJamButton/RoadAlertButton (botón
 *  redondo, icono + etiqueta diminuta debajo) — colocado justo encima del
 *  de Jam, a petición del usuario, con el mismo hueco (gap-2 del
 *  contenedor) que separa Jam de Avisar. */
const RadarsToggle = ({ showAll, onToggle }: RadarsToggleProps) => {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label="Mostrar todos los radares de la zona"
      className={cn(
        "relative w-16 h-16 rounded-full flex flex-col items-center justify-center shrink-0 border-4 bg-card shadow-lg pointer-events-auto transition-colors",
        !showAll && "border-border"
      )}
      style={showAll ? { borderColor: RADAR_POINT_COLOR } : undefined}
    >
      <Radar className={cn("w-6 h-6", !showAll && "text-muted-foreground")} style={showAll ? { color: RADAR_POINT_COLOR } : undefined} />
      <span
        className={cn("text-[9px] font-bold leading-none mt-1", !showAll && "text-muted-foreground")}
        style={showAll ? { color: RADAR_POINT_COLOR } : undefined}
      >
        {showAll ? 'Todos' : 'Radares'}
      </span>
    </button>
  );
};

export default RadarsToggle;
