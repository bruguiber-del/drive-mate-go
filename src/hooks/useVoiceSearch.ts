import { useCallback, useRef, useState } from 'react';
import { SpeechRecognition } from '@capgo/capacitor-speech-recognition';

/**
 * Búsqueda de destino por voz — plugin nativo (no la Web Speech API del
 * navegador, poco fiable dentro del WKWebView de la app empaquetada con
 * Capacitor) elegido a propósito por el usuario para esta función.
 *
 * Transcripción en vivo (partialResults) en vez de esperar a un único
 * resultado final: en el propio dispositivo, esperar "isFinal" podía
 * quedarse colgado sin fin si el reconocedor no detectaba el silencio
 * por su cuenta — con esto el campo se va rellenando mientras se habla,
 * y basta con tocar otra vez el micro para quedarse con lo último oído.
 */
export function useVoiceSearch() {
  const [isListening, setIsListening] = useState(false);
  const listenerHandleRef = useRef<{ remove: () => void } | null>(null);

  const removeListener = useCallback(() => {
    listenerHandleRef.current?.remove();
    listenerHandleRef.current = null;
  }, []);

  const startListening = useCallback(async (onPartialText: (text: string) => void, onError: (message: string) => void) => {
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

      removeListener();
      listenerHandleRef.current = await SpeechRecognition.addListener('partialResults', (event) => {
        const text = event.matches?.[0]?.trim();
        if (text) onPartialText(text);
      });

      setIsListening(true);
      await SpeechRecognition.start({
        language: 'es-ES',
        partialResults: true,
        popup: false,
      });
    } catch (err) {
      setIsListening(false);
      removeListener();
      // Se enseña el detalle real del fallo — un mensaje genérico no
      // deja saber en qué paso concreto falla en un dispositivo real.
      const code = (err as { code?: string })?.code;
      const message = (err as { message?: string })?.message;
      const detail = [code, message].filter(Boolean).join(': ');
      onError(detail ? `No se pudo escuchar (${detail})` : 'No se pudo escuchar — inténtalo de nuevo.');
    }
  }, [removeListener]);

  const stopListening = useCallback(() => {
    SpeechRecognition.stop().catch(() => { /* noop */ });
    removeListener();
    setIsListening(false);
  }, [removeListener]);

  return { isListening, startListening, stopListening };
}
