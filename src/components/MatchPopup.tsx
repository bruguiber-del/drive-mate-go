import { memo, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, Heart } from 'lucide-react';
import { OVERLAY_BOTTOM_PX, overlayBottom } from '@/lib/overlayLayout';

export interface MatchData {
  userName: string;
  detourMinutes: number;
  /** Km que el pasajero va a compartir contigo en el coche (su propio
   *  trayecto, recogida → destino) — no el desvío, que es aparte. */
  tripDistanceKm: number;
  /** Lo que recibe el conductor por este pasajero. */
  compensation: number;
  acceptsPets?: boolean;
  hasChildSeat?: boolean;
  /** Llegó por enlace de invitación o ya viene marcada como amiga — aquí no
   *  se acepta/rechaza el precio calculado, se decide uno amistoso. */
  isFriend?: boolean;
  /** Sugerencia de la app (coste real repartido, sin comisión) para esta
   *  petición de amigo — editable antes de aceptar. */
  recommendedFriendTotal?: number;
}

interface MatchPopupProps {
  isOpen: boolean;
  onAccept: () => void;
  onReject: () => void;
  matchData?: MatchData;
  /** Solo si isFriend: el conductor editó el total antes de aceptar (null =
   *  usar el recomendado tal cual). */
  onFriendTotalChange?: (euros: number | null) => void;
}

const defaultData: MatchData = {
  userName: 'María G.',
  detourMinutes: 3,
  tripDistanceKm: 4.2,
  compensation: 4.50,
  acceptsPets: true,
  hasChildSeat: false,
};

/** Etiqueta arriba (qué es: desvío, km o compensación), valor debajo en grande —
 *  mismo patrón que las chapas de recogida/bajada, para que aquí tampoco
 *  haga falta adivinar qué significa cada número por su posición. */
const statStack = (label: string, value: string) => (
  <span className="flex flex-col items-center leading-tight shrink-0">
    <span className="text-[9px] uppercase tracking-wide text-white/60 font-normal">{label}</span>
    <span className="text-sm font-bold">{value}</span>
  </span>
);

/** Chapa de solicitud nueva — desvío, km que vais a compartir, nombre y
 *  compensación, con aceptar y rechazar, igual que las chapas de
 *  recogida/bajada. Si viene marcada de amigo, en vez de la compensación
 *  calculada se enseña un total editable (sugerido por la app, sin
 *  comisión) — no es un toque para aceptar, hace falta el botón aparte. */
const MatchPopup = ({ isOpen, onAccept, onReject, matchData, onFriendTotalChange }: MatchPopupProps) => {
  const data = matchData || defaultData;
  const extrasText = [
    data.acceptsPets && 'lleva mascota',
    data.hasChildSeat && 'necesita silla para niños',
  ].filter(Boolean).join(' · ');

  const [friendInput, setFriendInput] = useState(() => (data.recommendedFriendTotal ?? 0).toFixed(2));
  useEffect(() => {
    // Solo al ABRIRSE con una petición de amigo nueva — nunca mientras se
    // escribe, o cada tecla se reformatearía a "X.00" y no dejaría teclear
    // decimales a medias (p. ej. "10.5").
    if (isOpen && data.isFriend) setFriendInput((data.recommendedFriendTotal ?? 0).toFixed(2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (data.isFriend) {
    return (
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.7, x: 20 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={{ type: 'spring', damping: 22, stiffness: 280 }}
            className="fixed right-3 z-40 pointer-events-none"
            style={{ bottom: overlayBottom(OVERLAY_BOTTOM_PX.acceptPill) }}
          >
            <div className="pointer-events-auto glass-strong rounded-2xl p-3 w-64 space-y-2 shadow-lg">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Heart className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="truncate">{data.userName}</span>
                <span className="text-muted-foreground font-normal">· amigo</span>
              </div>
              {extrasText && <p className="text-[10px] text-muted-foreground">{extrasText}</p>}
              <div className="flex items-center gap-2">
                <label className="text-[10px] uppercase tracking-wide text-muted-foreground shrink-0">Total</label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={data.recommendedFriendTotal}
                  step={0.5}
                  value={friendInput}
                  onChange={(e) => {
                    const parsed = Number.parseFloat(e.target.value);
                    // Nunca por encima de lo estimado — "amistoso" es como
                    // mucho el coste real, nunca más.
                    const max = data.recommendedFriendTotal ?? Infinity;
                    const clamped = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), max) : 0;
                    setFriendInput(clamped === parsed ? e.target.value : clamped.toFixed(2));
                    onFriendTotalChange?.(clamped);
                  }}
                  className="min-w-0 flex-1 px-2 py-1 rounded-lg bg-muted text-sm font-bold text-foreground text-right"
                />
                <span className="text-sm font-bold text-foreground shrink-0">€</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFriendInput('0.00');
                  onFriendTotalChange?.(0);
                }}
                className="text-[11px] font-medium text-primary"
              >
                Poner gratis
              </button>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  onClick={onAccept}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-full bg-success/80 text-white text-xs font-semibold"
                >
                  <Check className="w-4 h-4" />
                  Aceptar
                </button>
                <button
                  onClick={onReject}
                  className="w-8 h-8 rounded-full bg-foreground/30 text-white flex items-center justify-center shrink-0"
                  aria-label="Rechazar solicitud"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, scale: 0.7, x: 20 }}
          animate={{ opacity: 1, scale: 1, x: 0 }}
          exit={{ opacity: 0, scale: 0.7 }}
          transition={{ type: 'spring', damping: 22, stiffness: 280 }}
          className="fixed right-3 z-40 pointer-events-none"
          style={{ bottom: overlayBottom(OVERLAY_BOTTOM_PX.acceptPill) }}
        >
          <div className="pointer-events-auto flex items-center gap-1.5">
            <div className="flex flex-col items-center gap-0.5 min-w-0">
              {extrasText && (
                <span className="text-[10px] text-white whitespace-nowrap">{extrasText}</span>
              )}
              <button
                onClick={onAccept}
                className="flex items-center gap-1.5 pl-3 pr-3 py-2 rounded-full bg-success/80 backdrop-blur-md border border-success/60 shadow-lg text-white max-w-[72vw]"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span className="flex items-center gap-1.5 text-[11px] font-semibold min-w-0">
                  {statStack('Desvío', `+${data.detourMinutes} min`)}
                  <span className="text-white/40 shrink-0">·</span>
                  {statStack('Compartidos', `${data.tripDistanceKm.toFixed(1)} km`)}
                  <span className="text-white/40 shrink-0">·</span>
                  <span className="truncate">{data.userName}</span>
                  <span className="text-white/40 shrink-0">·</span>
                  {statStack('Compensación', `+${data.compensation.toFixed(2)}€`)}
                </span>
              </button>
            </div>
            <button
              onClick={onReject}
              className="w-8 h-8 rounded-full bg-foreground/30 backdrop-blur-md border border-foreground/30 shadow-lg text-white flex items-center justify-center shrink-0"
              aria-label="Rechazar solicitud"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default memo(MatchPopup);
