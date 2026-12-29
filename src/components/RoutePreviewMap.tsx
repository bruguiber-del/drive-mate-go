import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { X, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MAPBOX_TOKEN, MAPBOX_STYLE } from '@/lib/mapboxConfig';
import { ROUTE_COLOR } from '@/lib/mapGeoJSON';
import { buildMarkerEl, WAYPOINT_COLORS, WAYPOINT_ICONS } from '@/lib/mapMarkerElements';
import { fetchRouteGeometry } from '@/lib/mapboxDirections';

mapboxgl.accessToken = MAPBOX_TOKEN;

export interface RoutePreviewPoint {
  lat: number;
  lng: number;
  name: string;
}

interface RoutePreviewMapProps {
  isOpen: boolean;
  onClose: () => void;
  /** null = "recojo donde esté", sin punto de origen fijo que dibujar. */
  origin: RoutePreviewPoint | null;
  stops: RoutePreviewPoint[];
  destination: RoutePreviewPoint;
}

const ROUTE_SOURCE_ID = 'route-preview-line';

/** Mapa aparte, de solo lectura, para ver de un vistazo la ruta completa
 *  (origen → paradas → destino) de un viaje antes de guardarlo — mismo
 *  patrón que MapLocationPicker/DestinationPreview (mapa suelto, sin GPS
 *  en vivo), pero aquí con un marcador por punto y la línea real de la
 *  ruta entre todos ellos (pedida una sola vez a Mapbox, no en bucle como
 *  la navegación en vivo). */
const RoutePreviewMap = ({ isOpen, onClose, origin, stops, destination }: RoutePreviewMapProps) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markers = useRef<mapboxgl.Marker[]>([]);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<{ distanceM: number; durationS: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !mapContainer.current || map.current) return;
    const points: RoutePreviewPoint[] = [...(origin ? [origin] : []), ...stops, destination];
    if (points.length < 1) return;

    setLoading(true);
    setSummary(null);
    setError(null);

    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: MAPBOX_STYLE,
      center: [points[0].lng, points[0].lat],
      zoom: 12,
      attributionControl: false,
    });
    map.current.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');

    map.current.on('load', async () => {
      const m = map.current;
      if (!m) return;

      points.forEach((p, i) => {
        const isOrigin = i === 0 && !!origin;
        const isDest = i === points.length - 1;
        const color = isOrigin ? WAYPOINT_COLORS.meeting_point : isDest ? WAYPOINT_COLORS.final_destination : WAYPOINT_COLORS.pickup;
        const icon = isOrigin ? WAYPOINT_ICONS.meeting_point : isDest ? WAYPOINT_ICONS.final_destination : WAYPOINT_ICONS.pickup;
        const label = isOrigin ? 'Origen' : isDest ? 'Destino' : `Parada ${origin ? i : i + 1}`;
        const marker = new mapboxgl.Marker({ element: buildMarkerEl(color, icon, label) })
          .setLngLat([p.lng, p.lat])
          .addTo(m);
        markers.current.push(marker);
      });

      if (points.length > 1) {
        const bounds = new mapboxgl.LngLatBounds();
        points.forEach((p) => bounds.extend([p.lng, p.lat]));
        m.fitBounds(bounds, { padding: 60, duration: 0 });
      }

      if (points.length >= 2) {
        const geometry = await fetchRouteGeometry(points);
        if (!map.current) return; // se cerró mientras llegaba la respuesta
        setLoading(false);
        if (!geometry) {
          setError('No se pudo calcular la ruta real — se enseñan solo los puntos.');
          return;
        }
        setSummary({ distanceM: geometry.distanceM, durationS: geometry.durationS });
        m.addSource(ROUTE_SOURCE_ID, {
          type: 'geojson',
          data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geometry.coordinates } },
        });
        m.addLayer({
          id: ROUTE_SOURCE_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': ROUTE_COLOR, 'line-width': 5 },
        });
        const lineBounds = new mapboxgl.LngLatBounds();
        geometry.coordinates.forEach((c) => lineBounds.extend(c as [number, number]));
        m.fitBounds(lineBounds, { padding: 60, duration: 300 });
      } else {
        setLoading(false);
      }
    });

    return () => {
      markers.current.forEach((mk) => mk.remove());
      markers.current = [];
      map.current?.remove();
      map.current = null;
    };
    // Los puntos se capturan tal cual están al abrir — como MapLocationPicker,
    // no hace falta recalcular si cambian mientras el mapa ya está abierto
    // (el usuario lo cierra y lo reabre si edita algo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  // Portal a <body>: se abre desde RecurringTripsSheet, un Drawer — ver el
  // mismo comentario y arreglo en MapLocationPicker.tsx. pointer-events-auto
  // por el mismo motivo (Radix pone pointer-events:none en <body> entero
  // mientras el Drawer está abierto, y este div lo hereda al vivir fuera
  // de su árbol).
  return createPortal(
    <div data-fullscreen-map-overlay="true" className="pointer-events-auto fixed inset-0 z-[70] bg-background animate-in fade-in duration-150">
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
        {loading ? (
          <p className="text-sm text-foreground flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Calculando ruta...
          </p>
        ) : summary ? (
          <p className="text-sm font-semibold text-foreground">
            {(summary.distanceM / 1000).toFixed(1)} km · {Math.round(summary.durationS / 60)} min
          </p>
        ) : error ? (
          <p className="text-xs text-muted-foreground">{error}</p>
        ) : null}
      </div>
    </div>,
    document.body,
  );
};

export default RoutePreviewMap;
