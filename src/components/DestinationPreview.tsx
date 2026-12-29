import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { X, Navigation, Share2 } from 'lucide-react';
import { Clipboard } from '@capacitor/clipboard';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { MAPBOX_TOKEN, MAPBOX_STYLE } from '@/lib/mapboxConfig';

mapboxgl.accessToken = MAPBOX_TOKEN;

export interface PreviewPlace {
  name: string;
  lat: number;
  lng: number;
}

interface DestinationPreviewProps {
  place: PreviewPlace | null;
  onClose: () => void;
  onGo: (place: PreviewPlace) => void;
}

/** Entre buscar y navegar — un pin fijo en el sitio elegido para
 *  comprobar que es el correcto antes de ir, o compartirlo sin más.
 *  Mapa aparte (sin ruta ni GPS en vivo), mismo patrón que
 *  MapLocationPicker, pero con el pin anclado al punto real (no al
 *  centro de la pantalla) — aquí el usuario puede mover el mapa para
 *  mirar alrededor sin que el pin se desplace con él. */
const DestinationPreview = ({ place, onClose, onGo }: DestinationPreviewProps) => {
  const { toast } = useToast();
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const marker = useRef<mapboxgl.Marker | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!place || !mapContainer.current || map.current) return;
    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: MAPBOX_STYLE,
      center: [place.lng, place.lat],
      zoom: 15,
      attributionControl: false,
    });
    map.current.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    marker.current = new mapboxgl.Marker({ color: 'hsl(199, 89%, 48%)' })
      .setLngLat([place.lng, place.lat])
      .addTo(map.current);
    requestAnimationFrame(() => map.current?.resize());

    return () => {
      marker.current?.remove();
      marker.current = null;
      map.current?.remove();
      map.current = null;
    };
  }, [place]);

  const handleShare = async () => {
    if (!place) return;
    setSharing(true);
    try {
      const vimatchUrl = `https://vimatch-app.pages.dev/go?lat=${place.lat}&lng=${place.lng}&name=${encodeURIComponent(place.name)}`;
      const shareText = `${place.name}\n${vimatchUrl}`;
      try {
        if (navigator.share) {
          await navigator.share({ text: shareText });
          return;
        }
      } catch {
        /* el usuario canceló el share nativo — no es un fallo real */
      }
      try {
        await Clipboard.write({ string: shareText });
        toast({ title: 'Copiado — pégalo donde quieras mandarlo', duration: 2000 });
      } catch {
        toast({ title: 'No se pudo copiar', duration: 2000 });
      }
    } finally {
      setSharing(false);
    }
  };

  if (!place) return null;

  // Portal a <body>: la app vive dentro de un marco con transform (ver
  // Index.tsx) que ataría este position:fixed a ese marco en vez de a la
  // pantalla real — mismo arreglo que en MapLocationPicker.tsx.
  return createPortal(
    <div
      data-fullscreen-map-overlay="true"
      // pointer-events-auto por si acaso: ver el mismo arreglo en
      // MapLocationPicker.tsx/RoutePreviewMap.tsx (Radix puede poner
      // pointer-events:none en <body> entero mientras hay algún Drawer/
      // Dialog modal abierto en la app, y este div lo heredaría al vivir
      // fuera de ese árbol).
      className="pointer-events-auto fixed inset-0 z-[70] bg-background animate-in fade-in duration-150"
    >
      {/* style en línea necesario: mapbox-gl.css le mete su propia clase
          "mapboxgl-map" (position:relative) a este div en cuanto se crea
          el mapa, y con la misma especificidad que "absolute" gana quien
          cargue después en el CSS — sin esto, el div medía 0 de alto
          (confirmado en MapLocationPicker, mismo patrón) y nunca se veía
          ninguna tesela. */}
      <div
        ref={mapContainer}
        className="absolute inset-0"
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />

      <div
        className="absolute left-0 right-0 flex items-center px-3"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)' }}
      >
        <Button variant="glass" size="icon-sm" onClick={onClose} aria-label="Cerrar">
          <X className="w-4 h-4" />
        </Button>
      </div>

      <div
        className="absolute left-3 right-3 glass-strong rounded-2xl p-4"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}
      >
        <p className="font-semibold text-foreground mb-3 line-clamp-2">{place.name}</p>
        <div className="flex items-center gap-2">
          <Button className="flex-1 shadow-float" size="lg" onClick={() => onGo(place)}>
            <Navigation className="w-4 h-4 mr-1.5" />
            Ir
          </Button>
          <Button variant="outline" size="lg" disabled={sharing} onClick={handleShare} aria-label="Compartir este sitio">
            <Share2 className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default DestinationPreview;
