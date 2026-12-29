import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { X, MapPin, Loader2 } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { MAPBOX_TOKEN, MAPBOX_STYLE } from '@/lib/mapboxConfig';
import type { PickedPlace } from '@/components/PlacePicker';

mapboxgl.accessToken = MAPBOX_TOKEN;

interface MapLocationPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (place: PickedPlace) => void;
  /** Centro inicial [lat, lng] — tu ubicación real si se conoce. */
  initialCenter?: [number, number] | null;
}

/** Mapa aparte (sin rutas, sin GPS en vivo) solo para mover y elegir un
 *  punto a mano — con un chinche fijo en el centro de la pantalla y el
 *  propio mapa moviéndose debajo, igual que Uber/Google Maps al elegir
 *  una dirección en el mapa en vez de buscarla por texto. */
const MapLocationPicker = ({ isOpen, onClose, onConfirm, initialCenter }: MapLocationPickerProps) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const [resolving, setResolving] = useState(false);

  // initialCenter es tu ubicación GPS en vivo — se sigue actualizando sola
  // mientras este selector está abierto (te muevas o no, por el ruido
  // normal del GPS). Si entrara en las deps del efecto de abajo, cada
  // actualización destruía y volvía a crear el mapa de Mapbox entero una y
  // otra vez, sin darle tiempo nunca a cargar ni una tesela — el mapa se
  // veía permanentemente en negro. Con esta ref se usa el valor que haya
  // AL ABRIR como punto de partida, pero no se vuelve a tocar el mapa si
  // cambia después.
  const initialCenterRef = useRef(initialCenter);
  useEffect(() => {
    initialCenterRef.current = initialCenter;
  }, [initialCenter]);

  useEffect(() => {
    if (!isOpen || !mapContainer.current || map.current) return;
    const start = initialCenterRef.current;
    const center: [number, number] = start
      ? [start[1], start[0]]
      : [-0.4087, 42.1401];
    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: MAPBOX_STYLE,
      center,
      zoom: 16,
      attributionControl: false,
    });
    map.current.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');

    // DEBUG TEMPORAL — el ResizeObserver no arregló nada, así que el alto 0
    // no era un instante inicial: parece permanente. Volcamos toda la
    // cadena de contenedores (de mapContainer hacia arriba hasta <body>)
    // para ver en qué nivel exacto se pierde la altura.
    setTimeout(() => {
      const lines: string[] = [];
      lines.push('innerHeight: ' + window.innerHeight);
      let el: HTMLElement | null = mapContainer.current;
      let i = 0;
      while (el && i < 8) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        lines.push(
          `[${i}] <${el.tagName.toLowerCase()} class="${el.className.toString().slice(0, 40)}"> ` +
          `rect(h=${r.height},w=${r.width}) pos=${cs.position} h=${cs.height} top=${cs.top} bottom=${cs.bottom}`
        );
        el = el.parentElement;
        i += 1;
      }
      window.alert(lines.join('\n'));
    }, 800);

    // Justo al abrir (portal recién montado a pantalla completa), el
    // contenedor puede medir alto 0 durante un instante — confirmado en
    // dispositivo con getBoundingClientRect() dando height:0 pese a un
    // ancho correcto. Un único resize() en el siguiente frame se queda
    // con ESE 0 grabado para siempre: sin otro resize posterior, Mapbox
    // no vuelve a medir por su cuenta. Con ResizeObserver se le avisa
    // cada vez que el contenedor cambia de tamaño de verdad, así que en
    // cuanto el alto se asienta al real, el mapa se redibuja ya bien.
    const resizeObserver = new ResizeObserver(() => map.current?.resize());
    resizeObserver.observe(mapContainer.current);

    return () => {
      resizeObserver.disconnect();
      map.current?.remove();
      map.current = null;
    };
  }, [isOpen]);

  const handleConfirm = async () => {
    if (!map.current) return;
    const { lat, lng } = map.current.getCenter();
    setResolving(true);
    try {
      const params = new URLSearchParams({ access_token: MAPBOX_TOKEN, language: 'es', limit: '1' });
      const res = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?${params.toString()}`);
      const data = await res.json();
      const name = data?.features?.[0]?.place_name ?? 'Punto marcado en el mapa';
      onConfirm({ name, lat, lng });
    } catch {
      onConfirm({ name: 'Punto marcado en el mapa', lat, lng });
    } finally {
      setResolving(false);
    }
  };

  if (!isOpen) return null;

  // Portal directo a <body>: este selector se abre casi siempre desde
  // dentro de un Drawer (p. ej. "Lugares guardados"), y la propia app vive
  // metida en un marco con transform:translateZ(0) (ver Index.tsx) para
  // centrarla en pantallas anchas — un position:fixed normal, anidado ahí
  // dentro, se queda atado a ese marco/Drawer en vez de a la pantalla real,
  // y acaba recortado o por detrás de lo que esté encima. Con el portal,
  // este div es un hijo directo de <body>: ningún contenedor de por medio
  // le afecta, y siempre ocupa la pantalla real entera por encima de todo.
  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] bg-background"
    >
      <div ref={mapContainer} className="absolute inset-0" />

      {/* Chinche fijo en el centro — el mapa se mueve debajo, el punto que
          cuenta es siempre el centro exacto de la pantalla. */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ marginBottom: '2rem' }}>
        <MapPin className="w-9 h-9 text-primary drop-shadow-lg" fill="currentColor" />
      </div>

      <div
        className="absolute left-0 right-0 flex items-center justify-between px-3"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)' }}
      >
        <Button variant="glass" size="icon-sm" onClick={onClose} aria-label="Cancelar">
          <X className="w-4 h-4" />
        </Button>
        <div className="glass-strong rounded-full px-3 py-1.5 text-xs font-medium text-foreground">
          Mueve el mapa para elegir el sitio
        </div>
        <div className="w-8" />
      </div>

      <div
        className="absolute left-3 right-3"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}
      >
        <Button className="w-full shadow-float" size="lg" onClick={handleConfirm} disabled={resolving}>
          {resolving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
          Confirmar este sitio
        </Button>
      </div>
    </motion.div>,
    document.body,
  );
};

export default MapLocationPicker;
