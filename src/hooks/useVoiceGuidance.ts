import { useCallback, useEffect, useRef } from 'react';
import type { RouteStep } from '@/hooks/useRouting';
import type { VoiceGuidanceLevel, VoiceSettings } from '@/hooks/useVoiceSettings';

const EARTH_R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

function distanceMeters(a: [number, number], b: [number, number]) {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(h));
}

interface Options {
  steps?: RouteStep[] | null;
  userLocation: [number, number] | null;
  /** Only speak while actually navigating */
  enabled: boolean;
  settings: VoiceSettings;
  setSettings: (update: VoiceSettings | ((prev: VoiceSettings) => VoiceSettings)) => void;
}

/**
 * Turn-by-turn voice guidance using the browser Web Speech API (es-ES).
 * El nivel (normal/poco hablador/solo alertas/sin voz) y la voz elegida
 * viven en useVoiceSettings, pasados aquí ya levantados a Index.tsx para
 * que el mismo ajuste se vea también desde Mi Perfil.
 */
export function useVoiceGuidance({ steps, userLocation, enabled, settings, setSettings }: Options) {
  const isMuted = settings.level === 'off';

  /** Último nivel activo (no "off"), para que silenciar/activar desde el
   *  botón rápido de la barra de navegación recuerde el nivel elegido en
   *  Ajustes en vez de volver siempre a "normal". */
  const lastActiveLevelRef = useRef<VoiceGuidanceLevel>(settings.level === 'off' ? 'normal' : settings.level);
  useEffect(() => {
    if (settings.level !== 'off') lastActiveLevelRef.current = settings.level;
  }, [settings.level]);

  /** Announcements already spoken, keyed by maneuver location + text */
  const spokenRef = useRef<Set<string>>(new Set());

  const cancelSpeech = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch { /* noop */ }
  }, []);

  /** Única puerta de salida hacia el altavoz: respeta el nivel elegido
   *  (nada si "sin voz"; solo lo marcado isAlert si "solo alertas") y la
   *  voz elegida en Ajustes, si hay una y sigue existiendo en este
   *  dispositivo. */
  const speak = useCallback((text: string, opts?: { isAlert?: boolean }) => {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (settings.level === 'off') return;
    if (settings.level === 'alerts_only' && !opts?.isAlert) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'es-ES';
    utter.rate = 1;
    if (settings.voiceName) {
      const voice = window.speechSynthesis.getVoices().find(v => v.name === settings.voiceName);
      if (voice) utter.voice = voice;
    }
    window.speechSynthesis.speak(utter);
  }, [settings.level, settings.voiceName]);

  const toggleMuted = useCallback(() => {
    setSettings(prev => {
      const nextLevel: VoiceGuidanceLevel = prev.level === 'off' ? lastActiveLevelRef.current : 'off';
      if (nextLevel === 'off') {
        try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
      } else {
        // First unmute doubles as the user gesture that unlocks audio.
        const u = new SpeechSynthesisUtterance('Guía por voz activada');
        u.lang = 'es-ES';
        try { window.speechSynthesis?.speak(u); } catch { /* noop */ }
      }
      return { ...prev, level: nextLevel };
    });
  }, [setSettings]);

  // Reset spoken announcements whenever the route changes or nav stops.
  useEffect(() => {
    spokenRef.current = new Set();
  }, [steps]);

  useEffect(() => {
    if (!enabled) {
      spokenRef.current = new Set();
      cancelSpeech();
    }
  }, [enabled, cancelSpeech]);

  // "Calienta" el motor de voz en cuanto arranca la navegación, en vez de
  // esperar al primer aviso real: en varios navegadores (sobre todo Chrome)
  // la lista de voces se carga de forma asíncrona, y la primerísima llamada
  // a speak() se queda esperando a que esa lista esté lista — lo que se
  // nota como un retraso justo en el aviso más importante, el primero.
  useEffect(() => {
    if (!enabled || isMuted || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (window.speechSynthesis.getVoices().length > 0) return;
    const onVoicesReady = () => window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener('voiceschanged', onVoicesReady);
    // Dispara la carga; en algunos navegadores basta con esta primera llamada.
    window.speechSynthesis.getVoices();
    return () => window.speechSynthesis.removeEventListener('voiceschanged', onVoicesReady);
  }, [enabled, isMuted]);

  // Compare distance to the upcoming maneuver against Mapbox's
  // distanceAlongGeometry thresholds and announce each one exactly once.
  useEffect(() => {
    if (!enabled || settings.level === 'off' || settings.level === 'alerts_only' || !userLocation || !steps?.length) return;

    // Nearest maneuver ahead: pick the closest step with voice instructions.
    let best: { step: RouteStep; dist: number } | null = null;
    for (const step of steps) {
      const loc = step.maneuver?.location;
      if (!loc || !step.voiceInstructions?.length) continue;
      const d = distanceMeters(userLocation, [loc[1], loc[0]]);
      if (!best || d < best.dist) best = { step, dist: d };
    }
    if (!best) return;

    const loc = best.step.maneuver.location;
    const key = `${loc[0].toFixed(5)},${loc[1].toFixed(5)}`;

    // Announce every threshold already crossed (farthest first), once each.
    const pending = (best.step.voiceInstructions ?? [])
      .filter(v => best!.dist <= v.distanceAlongGeometry)
      .sort((a, b) => b.distanceAlongGeometry - a.distanceAlongGeometry);

    // "Poco hablador": salta los avisos previos (p. ej. "gira a 500m") y
    // solo dice el último, el que de verdad hace falta justo antes de
    // girar — los de más lejos se quedan sin marcar como hablados, así
    // que si se pasa a "normal" a mitad de maniobra sí que se anuncian.
    const toSpeak = settings.level === 'quiet' ? pending.slice(-1) : pending;

    for (const v of toSpeak) {
      const id = `${key}|${v.distanceAlongGeometry}|${v.announcement}`;
      if (spokenRef.current.has(id)) continue;
      spokenRef.current.add(id);
      speak(v.announcement);
    }
  }, [userLocation, steps, enabled, settings.level, speak]);

  return { isMuted, toggleMuted, cancelSpeech, speak };
}
