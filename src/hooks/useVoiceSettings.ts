import { useEffect, useState } from "react";

export type VoiceGuidanceLevel = "normal" | "quiet" | "alerts_only" | "off";

export interface VoiceSettings {
  level: VoiceGuidanceLevel;
  /** SpeechSynthesisVoice.name elegido, o null = la que decida el navegador. */
  voiceName: string | null;
}

const STORAGE_KEY = "vimatch_voice_settings";
const LEGACY_MUTED_KEY = "vimatch_voice_muted";

const LEVELS: VoiceGuidanceLevel[] = ["normal", "quiet", "alerts_only", "off"];

export const VOICE_LEVEL_LABELS: Record<VoiceGuidanceLevel, string> = {
  normal: "Normal",
  quiet: "Poco hablador",
  alerts_only: "Solo alertas",
  off: "Sin voz",
};

export const VOICE_LEVEL_DESCRIPTIONS: Record<VoiceGuidanceLevel, string> = {
  normal: "Todas las indicaciones de giro, con aviso previo",
  quiet: "Solo el aviso justo antes de cada maniobra",
  alerts_only: "Nada de giros — solo radares, policía y demás avisos",
  off: "Sin voz en absoluto",
};

const DEFAULTS: VoiceSettings = { level: "off", voiceName: null };

/** Lee los ajustes guardados sin confiar en ellos: cualquier campo inválido
 *  vuelve a su valor por defecto. Migra el interruptor binario antiguo
 *  (silenciado/activado) a "normal" la primera vez que se lee bajo esta
 *  nueva clave, para no resetear a quien ya lo tenía activado. */
function loadSettings(): VoiceSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (raw && typeof raw === "object") {
      return {
        level: LEVELS.includes(raw.level) ? raw.level : DEFAULTS.level,
        voiceName: typeof raw.voiceName === "string" ? raw.voiceName : DEFAULTS.voiceName,
      };
    }
  } catch {
    /* noop */
  }
  try {
    if (localStorage.getItem(LEGACY_MUTED_KEY) === "0") {
      return { ...DEFAULTS, level: "normal" };
    }
  } catch {
    /* noop */
  }
  return DEFAULTS;
}

/** Ajustes de guía por voz (nivel + tipo de voz), guardados en este
 *  dispositivo: sobreviven a recargas. */
export function useVoiceSettings() {
  const [settings, setSettings] = useState<VoiceSettings>(loadSettings);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* almacenamiento no disponible — los ajustes siguen funcionando en memoria */
    }
  }, [settings]);

  return [settings, setSettings] as const;
}
