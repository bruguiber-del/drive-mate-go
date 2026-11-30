import { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import {
  VOICE_LEVEL_DESCRIPTIONS,
  VOICE_LEVEL_LABELS,
  type VoiceGuidanceLevel,
  type VoiceSettings,
} from '@/hooks/useVoiceSettings';

const LEVELS: VoiceGuidanceLevel[] = ['normal', 'quiet', 'alerts_only', 'off'];
const NO_VOICE_OPTION = '__default__';

interface VoiceGuidanceCardProps {
  settings: VoiceSettings;
  onChange: (update: VoiceSettings | ((prev: VoiceSettings) => VoiceSettings)) => void;
}

/** Nivel de indicaciones habladas y voz a usar — antes era un único
 *  interruptor silenciado/activado accesible solo desde la barra de
 *  navegación; ahora vive también aquí, con más opciones. */
const VoiceGuidanceCard = ({ settings, onChange }: VoiceGuidanceCardProps) => {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  // La lista de voces se carga de forma asíncrona en varios navegadores —
  // sin este listener, al abrir esta tarjeta por primera vez el
  // desplegable aparecería vacío hasta recargar la página.
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const es = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('es'));
      setVoices(es);
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
  }, []);

  const voiceOptions: ComboboxOption[] = [
    { value: NO_VOICE_OPTION, label: 'La del sistema (predeterminada)' },
    ...voices.map((v) => ({ value: v.name, label: v.name.replace(/\s*\(.*\)$/, '') })),
  ];

  const handleTestVoice = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const utter = new SpeechSynthesisUtterance('Así suena esta voz en VIMATCH.');
    utter.lang = 'es-ES';
    if (settings.voiceName) {
      const voice = window.speechSynthesis.getVoices().find((v) => v.name === settings.voiceName);
      if (voice) utter.voice = voice;
    }
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    } catch { /* noop */ }
  };

  return (
    <div className="glass rounded-xl p-4 space-y-3 mb-3">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 bg-muted">
          <Volume2 className="w-5 h-5 text-muted-foreground" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-foreground">Indicaciones por voz</p>
          <p className="text-sm text-muted-foreground">{VOICE_LEVEL_DESCRIPTIONS[settings.level]}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {LEVELS.map((level) => (
          <Button
            key={level}
            type="button"
            size="sm"
            variant={settings.level === level ? 'default' : 'outline'}
            onClick={() => onChange((prev) => ({ ...prev, level }))}
          >
            {VOICE_LEVEL_LABELS[level]}
          </Button>
        ))}
      </div>

      {settings.level !== 'off' && (
        <div className="flex items-center gap-2 pt-1">
          <div className="flex-1">
            <Combobox
              options={voiceOptions}
              value={settings.voiceName ?? NO_VOICE_OPTION}
              onChange={(value) => onChange((prev) => ({ ...prev, voiceName: value === NO_VOICE_OPTION ? null : value }))}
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
    </div>
  );
};

export default VoiceGuidanceCard;
