import { useCallback, useRef, useState } from 'react';
import { SpeechRecognition } from '@capgo/capacitor-speech-recognition';

/**
 * Búsqueda de destino por voz — plugin nativo (no la Web Speech API del
 * navegador, poco fiable dentro del WKWebView de la app empaquetada con
 * Capacitor) elegido a propósito por el usuario para esta función.
 */
export function useVoiceSearch() {
  const [isListening, setIsListening] = useState(false);
  /** Evita un "No se entendió nada" tras pulsar parar a propósito. */
  const stoppedManuallyRef = useRef(false);

  const startListening = useCallback(async (onResult: (text: string) => void, onError: (message: string) => void) => {
    try {
      const { available } = await SpeechRecognition.available();
      if (!available) {
        onError('La búsqueda por voz no está disponible en este dispositivo.');
        return;
      }

      const { speechRecognition } = await SpeechRecognition.checkPermissions();
      if (speechRecognition !== 'granted') {
        const requested = await SpeechRecognition.requestPermissions();
        if (requested.speechRecognition !== 'granted') {
          onError('Necesitas conceder permiso de micrófono y voz para buscar hablando.');
          return;
        }
      }

      stoppedManuallyRef.current = false;
      setIsListening(true);
      const { matches } = await SpeechRecognition.start({
        language: 'es-ES',
        maxResults: 1,
        partialResults: false,
        popup: false,
      });
      setIsListening(false);
      const text = matches?.[0]?.trim();
      if (text) {
        onResult(text);
      } else if (!stoppedManuallyRef.current) {
        onError('No se entendió nada — inténtalo de nuevo.');
      }
    } catch (err) {
      setIsListening(false);
      if (!stoppedManuallyRef.current) {
        // Se enseña el detalle real del fallo — un mensaje genérico no
        // deja saber en qué paso concreto falla en un dispositivo real.
        const code = (err as { code?: string })?.code;
        const message = (err as { message?: string })?.message;
        const detail = [code, message].filter(Boolean).join(': ');
        onError(detail ? `No se pudo escuchar (${detail})` : 'No se pudo escuchar — inténtalo de nuevo.');
      }
    }
  }, []);

  const stopListening = useCallback(() => {
    stoppedManuallyRef.current = true;
    SpeechRecognition.stop().catch(() => { /* noop */ });
    setIsListening(false);
  }, []);

  return { isListening, startListening, stopListening };
}
