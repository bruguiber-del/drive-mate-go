import type { CapacitorConfig } from '@capacitor/cli';

// appId es provisional — fácil de cambiar más adelante, solo importa de
// verdad para publicar en la App Store (tiene que coincidir con el
// identificador que se registre en el portal de Apple Developer).
const config: CapacitorConfig = {
  appId: 'app.vimatch.ios',
  appName: 'Vimatch',
  webDir: 'dist',
  plugins: {
    // 'none': iOS no mueve ni redimensiona nada solo al abrir el teclado —
    // sin esto, su heurística nativa de "desplazar lo justo para que se vea
    // el campo" no sabe que el panel está con position:fixed y desplazaba
    // la página entera, dejando un hueco en blanco (bug reportado). Con
    // 'none', el desplazamiento del Drawer lo controla el propio código
    // (ver src/components/ui/drawer.tsx), con el alto real del teclado que
    // da este plugin.
    Keyboard: {
      resize: 'none',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
