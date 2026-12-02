import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, Volume2, VolumeX, X, Plus, Home, Briefcase } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import SearchBar from "@/components/SearchBar";
import type { TravelMode } from "@/hooks/useRouting";
import type { SavedPlace, SavedPlaceKind } from "@/hooks/useSavedPlaces";
import { SavedPlaceIcon } from "@/lib/savedPlaceIcons";
import { VOICE_LEVEL_LABELS, type VoiceGuidanceLevel, type VoiceSettings } from "@/hooks/useVoiceSettings";

const VOICE_LEVELS: VoiceGuidanceLevel[] = ['normal', 'quiet', 'alerts_only', 'off'];
const NO_VOICE_OPTION = '__default__';

const LONG_PRESS_MS = 400;
const MOVE_CANCEL_PX = 10;

/** Una chapa de sitio guardado en la fila rápida. Mantener pulsada (sin
 *  moverse) abre "Lugares guardados", donde ya se puede reordenar de
 *  verdad con flechas; un toque normal (soltar antes de los 400ms) la
 *  selecciona como siempre.
 *
 *  Arrastrar aquí mismo para reordenar NO es viable: en cuanto el dedo se
 *  mueve lo más mínimo (algo que pasa sin querer con cualquier mano real,
 *  a diferencia de un ratón), el propio navegador decide por su cuenta que
 *  es un gesto de scroll de la fila y se lo queda — ninguna lógica en JS
 *  puede ganarle esa carrera. Por eso se cancela el mantener-pulsado en
 *  cuanto hay el más mínimo movimiento (es justo lo que YA iba a pasar de
 *  todas formas) y se deja esa fila como lo que es: una fila que se
 *  desplaza con el dedo, no una lista que se reordena ahí mismo. */
const SavedPlaceChip = ({
  place,
  onSelect,
  onLongPress,
}: {
  place: SavedPlace;
  onSelect: (p: SavedPlace) => void;
  onLongPress: () => void;
}) => {
  const pressTimerRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedRef = useRef(false);

  const clearPressTimer = () => {
    if (pressTimerRef.current != null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  return (
    <button
      type="button"
      onPointerDown={(e: React.PointerEvent<HTMLButtonElement>) => {
        startRef.current = { x: e.clientX, y: e.clientY };
        longPressedRef.current = false;
        clearPressTimer();
        pressTimerRef.current = window.setTimeout(() => {
          pressTimerRef.current = null;
          longPressedRef.current = true;
          onLongPress();
        }, LONG_PRESS_MS);
      }}
      onPointerMove={(e: React.PointerEvent<HTMLButtonElement>) => {
        if (pressTimerRef.current == null || !startRef.current) return;
        if (Math.abs(e.clientX - startRef.current.x) > MOVE_CANCEL_PX || Math.abs(e.clientY - startRef.current.y) > MOVE_CANCEL_PX) {
          clearPressTimer();
        }
      }}
      onPointerUp={clearPressTimer}
      onPointerCancel={clearPressTimer}
      onClick={() => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        onSelect(place);
      }}
      className="shrink-0 flex items-center gap-1.5 pl-2 pr-3 py-1.5 rounded-full glass text-xs font-medium text-foreground select-none"
    >
      <SavedPlaceIcon place={place} className="w-3.5 h-3.5 text-primary shrink-0" />
      {place.label}
    </button>
  );
};

interface NavTopBarProps {
  onOpenMenu: () => void;
  onOpenSearch: () => void;
  destination: string;
  isNavigating: boolean;
  travelMode?: TravelMode;
  /** True while the Directions request for the current route is in flight. */
  isRouteLoading?: boolean;
  /** False until the first real GPS fix arrives. */
  hasKnownLocation?: boolean;
  voiceSettings: VoiceSettings;
  onVoiceSettingsChange: (update: VoiceSettings | ((prev: VoiceSettings) => VoiceSettings)) => void;
  onStopNavigation: () => void;
  /** Casa, trabajo y demás — fila de un solo toque bajo el buscador. */
  savedPlaces: SavedPlace[];
  onSelectSavedPlace: (place: SavedPlace) => void;
  onManageSavedPlaces: () => void;
  /** Casa/Trabajo sin guardar todavía — abre el formulario de Ajustes ya
   *  con ese tipo elegido, en vez de mandar a elegirlo otra vez a mano. */
  onAddSavedPlaceKind: (kind: SavedPlaceKind) => void;
}

/** Top bar: hamburger menu, the universal destination search bar, and — only
 * while navigating — the voice mute toggle and stop-navigation button. */
const NavTopBar = ({
  onOpenMenu,
  onOpenSearch,
  destination,
  isNavigating,
  travelMode = 'driving',
  isRouteLoading,
  hasKnownLocation = true,
  voiceSettings,
  onVoiceSettingsChange,
  onStopNavigation,
  savedPlaces,
  onSelectSavedPlace,
  onManageSavedPlaces,
  onAddSavedPlaceKind,
}: NavTopBarProps) => {
  const [showVoiceMenu, setShowVoiceMenu] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const isMuted = voiceSettings.level === 'off';

  // La lista de voces se carga de forma asíncrona en varios navegadores —
  // sin este listener, al abrir este menú por primera vez el desplegable
  // de voz aparecería vacío hasta recargar la página.
  useEffect(() => {
    if (!showVoiceMenu || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const es = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('es'));
      setVoices(es);
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
  }, [showVoiceMenu]);

  const voiceOptions: ComboboxOption[] = [
    { value: NO_VOICE_OPTION, label: 'La del sistema (predeterminada)' },
    ...voices.map((v) => ({ value: v.name, label: v.name.replace(/\s*\(.*\)$/, '') })),
  ];

  const handleTestVoice = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const utter = new SpeechSynthesisUtterance('Así suena esta voz en VIMATCH.');
    utter.lang = 'es-ES';
    if (voiceSettings.voiceName) {
      const voice = window.speechSynthesis.getVoices().find((v) => v.name === voiceSettings.voiceName);
      if (voice) utter.voice = voice;
    }
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    } catch { /* noop */ }
  };
  const homePlace = savedPlaces.find((p) => p.kind === 'home') ?? null;
  const workPlace = savedPlaces.find((p) => p.kind === 'work') ?? null;
  // Casa, Trabajo y el resto, todos en una sola fila reordenable — ya no
  // van fijos primero: el orden lo decide quien reordene (aquí o en
  // Ajustes, mismo campo "position" para los dos sitios).
  const orderedPlaces = [...savedPlaces].sort((a, b) => a.position - b.position);
  // Descompone la espera en dos fases con nombre, en vez de un "Navegando..."
  // fijo mientras no hay nada que ver todavía — así se nota qué está pasando.
  const statusText = !isNavigating
    ? undefined
    : !hasKnownLocation
      ? 'Obteniendo tu ubicación...'
      : isRouteLoading
        ? 'Calculando ruta...'
        : undefined;

  return (
    <div
      className="absolute top-0 left-0 right-0 p-3 pointer-events-none"
      // "safe-area-inset-top" no es una clase real (ni de Tailwind ni
      // definida en el proyecto) — nunca ha aplicado nada. Sin este padding,
      // en una app instalada en pantalla de inicio (sin la barra de Safari
      // empujando el contenido hacia abajo) el botón de menú queda pegado
      // bajo la barra de estado/notch, en la zona que iOS reserva para sus
      // propios gestos, así que los toques ahí no le llegan a la app.
      style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)' }}
    >
      {/* Sin animación de entrada a propósito: es un control que SIEMPRE
          tiene que estar disponible (el menú y el buscador), y una
          animación de montaje puede quedarse congelada a mitad — p. ej. si
          el navegador manda la pestaña a segundo plano justo entonces, al
          abrir un enlace externo (Stripe) en una pestaña nueva — dejando
          esto invisible (opacity:0) para siempre sin ningún aviso. */}
      <div className="flex items-center gap-2">
        <Button variant="glass" size="icon-sm" className="shrink-0 pointer-events-auto" onClick={onOpenMenu}>
          <Menu className="w-4 h-4" />
        </Button>

        <div className="flex-1 min-w-0 pointer-events-auto">
          <SearchBar
            onClick={() => !isNavigating && onOpenSearch()}
            destination={destination}
            isNavigating={isNavigating}
            travelMode={travelMode}
            statusText={statusText}
          />
        </div>

        {isNavigating && (
          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            <Button
              variant="glass"
              size="icon-sm"
              className="shrink-0"
              onClick={() => setShowVoiceMenu(true)}
              aria-label="Indicaciones por voz"
            >
              {isMuted ? (
                <VolumeX className="w-4 h-4 text-muted-foreground" />
              ) : (
                <Volume2 className="w-4 h-4 text-primary" />
              )}
            </Button>
            <Button className="shrink-0" variant="destructive" size="icon-sm" onClick={onStopNavigation}>
              <X className="w-4 h-4" />
            </Button>
          </div>
        )}
      </div>

      {/* Casa, trabajo y demás, justo debajo del buscador sin llegar a
          tocarlo — un solo toque para ir directo, visible nada más entrar
          a la app, a petición explícita del usuario. Casa y Trabajo salen
          SIEMPRE, aunque no se hayan guardado todavía (en gris, invitando
          a configurarlos con un toque) — pero solo mientras no haya
          ningún sitio guardado de verdad: en cuanto exista uno (aunque
          sea "otro", no Casa ni Trabajo), esta fila deja de insistir con
          la invitación de lo que falta. Solo antes de navegar, igual que
          el propio buscador. */}
      {!isNavigating && (
        <div className="pointer-events-auto flex gap-2 mt-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {/* Casa/Trabajo sin guardar todavía: invitan a configurarlos, fijos
              delante — no hay nada real que reordenar hasta que existan. */}
          {!homePlace && savedPlaces.length === 0 && (
            <button
              type="button"
              onClick={() => onAddSavedPlaceKind('home')}
              className="shrink-0 flex items-center gap-1.5 pl-2 pr-3 py-1.5 rounded-full text-xs font-medium border border-dashed border-muted-foreground/40 text-muted-foreground"
            >
              <Home className="w-3.5 h-3.5 shrink-0" />
              Casa
            </button>
          )}
          {!workPlace && savedPlaces.length === 0 && (
            <button
              type="button"
              onClick={() => onAddSavedPlaceKind('work')}
              className="shrink-0 flex items-center gap-1.5 pl-2 pr-3 py-1.5 rounded-full text-xs font-medium border border-dashed border-muted-foreground/40 text-muted-foreground"
            >
              <Briefcase className="w-3.5 h-3.5 shrink-0" />
              Trabajo
            </button>
          )}
          {orderedPlaces.map((p) => (
            <SavedPlaceChip key={p.id} place={p} onSelect={onSelectSavedPlace} onLongPress={onManageSavedPlaces} />
          ))}
          <button
            type="button"
            onClick={onManageSavedPlaces}
            aria-label="Añadir sitio guardado"
            className="shrink-0 flex items-center justify-center w-7 h-7 rounded-full glass"
          >
            <Plus className="w-3.5 h-3.5 text-muted-foreground" />
          </button>
        </div>
      )}

      <AnimatePresence>
        {showVoiceMenu && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-end justify-center pointer-events-auto"
          >
            <div className="absolute inset-0 bg-background/90 backdrop-blur-md" onClick={() => setShowVoiceMenu(false)} />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              className="relative w-full max-w-sm glass-strong rounded-t-3xl p-6 pb-8"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-foreground">Indicaciones por voz</h3>
                <button onClick={() => setShowVoiceMenu(false)} aria-label="Cerrar">
                  <X className="w-5 h-5 text-muted-foreground" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                {VOICE_LEVELS.map((level) => (
                  <Button
                    key={level}
                    type="button"
                    variant={voiceSettings.level === level ? 'default' : 'outline'}
                    onClick={() => onVoiceSettingsChange((prev) => ({ ...prev, level }))}
                  >
                    {VOICE_LEVEL_LABELS[level]}
                  </Button>
                ))}
              </div>

              {voiceSettings.level !== 'off' && (
                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <Combobox
                      options={voiceOptions}
                      value={voiceSettings.voiceName ?? NO_VOICE_OPTION}
                      onChange={(value) => onVoiceSettingsChange((prev) => ({ ...prev, voiceName: value === NO_VOICE_OPTION ? null : value }))}
                      placeholder="Voz"
                      searchPlaceholder="Buscar voz..."
                      emptyText="No se encontraron voces en español."
                    />
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={handleTestVoice}>
                    Probar
                  </Button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default NavTopBar;
