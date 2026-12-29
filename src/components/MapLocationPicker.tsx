import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { X, MapPin, Loader2, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MAPBOX_TOKEN, MAPBOX_STYLE_URLS, MAP_STYLE_LABELS, type MapStyleId } from '@/lib/mapboxConfig';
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
  // Mismo tipo de mapa que el usuario ya tenga elegido en la pantalla
  // principal (normal/claro/satélite/relieve) — el satélite en concreto
  // ayuda a ubicarse por el edificio/terreno real, no solo por calles.
  const [mapStyleId, setMapStyleId] = useState<MapStyleId>(
    () => (localStorage.getItem('vimatch_map_style') as MapStyleId | null) ?? 'standard',
  );
  const [styleFlash, setStyleFlash] = useState<string | null>(null);
  const styleFlashTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  // DEBUG TEMPORAL — para confirmar sin más rondas de capturas si quitar
  // framer-motion ha arreglado el arrastre: un texto en vivo (no bloquea
  // nada, a diferencia de un alert()) con el centro actual del mapa.
  const [liveCenterText, setLiveCenterText] = useState('');
  // setStyle() tarda un momento en cargar (pide de red el estilo nuevo
  // entero). Si se pulsa el botón otra vez ANTES de que termine (o antes
  // de que cargue el estilo inicial del mapa), mapbox-gl se queda a medio
  // cambiar y el mapa aparece pillado/congelado. Con esto, mientras hay un
  // cambio en curso solo se guarda el último que se haya pedido, y se
  // aplica en cuanto el anterior termine — nunca se solapan dos a la vez.
  const styleChangingRef = useRef(false);
  const pendingStyleIdRef = useRef<MapStyleId | null>(null);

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
      style: MAPBOX_STYLE_URLS[mapStyleId],
      center,
      zoom: 16,
      attributionControl: false,
    });
    map.current.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');

    // Mapbox no detecta solo que el contenedor haya cambiado de tamaño de
    // verdad (teclado, cambios de la barra de estado/safe-area, rotación...)
    // — si no se le avisa con resize(), su canvas interno se queda con un
    // tamaño desajustado del real y el mapa puede dejar de responder bien
    // al arrastre (puede dar la sensación de estar "pillado").
    const resizeObserver = new ResizeObserver(() => map.current?.resize());
    resizeObserver.observe(mapContainer.current);

    // Confirmado en dispositivo real: justo al abrir, el mapa no respondía
    // al arrastre (aunque se veía bien) hasta cambiar de tipo de mapa —
    // Mapbox calcula el tamaño/posición real del contenedor UNA VEZ, al
    // construirse, y si en ESE instante exacto el layout aún no se había
    // asentado del todo (recién montado el portal a <body>), sus gestos
    // de arrastre quedan calculados sobre coordenadas desajustadas; un
    // cambio de estilo fuerza por dentro un recálculo que lo corrige por
    // casualidad. Forzar un par de resize() explícitos, ya con el layout
    // asentado de verdad, corrige lo mismo sin depender de tocar el botón
    // de capas.
    requestAnimationFrame(() => map.current?.resize());
    setTimeout(() => map.current?.resize(), 300);

    // DEBUG TEMPORAL
    const updateLiveCenter = () => {
      const c = map.current?.getCenter();
      if (c) setLiveCenterText(`${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`);
    };
    map.current.on('move', updateLiveCenter);
    updateLiveCenter();

    // El primer estilo (con el que se crea el mapa, arriba) también tarda
    // en cargar — hasta que no termine, cualquier setStyle() de en medio
    // puede dejarlo pillado igual que uno solapado con otro.
    styleChangingRef.current = true;
    let initialSettled = false;
    const settleInitial = () => {
      if (initialSettled) return;
      initialSettled = true;
      styleChangingRef.current = false;
      applyPendingStyle();
    };
    map.current.once('load', settleInitial);
    setTimeout(settleInitial, 8000);

    return () => {
      resizeObserver.disconnect();
      map.current?.remove();
      map.current = null;
    };
    // mapStyleId no va en las deps a propósito: cambiarlo no debe destruir
    // y recrear el mapa (mismo motivo que initialCenterRef más arriba) —
    // handleCycleMapStyle llama a map.current.setStyle() directamente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const applyPendingStyle = () => {
    const pending = pendingStyleIdRef.current;
    if (!pending || !map.current) return;
    pendingStyleIdRef.current = null;
    styleChangingRef.current = true;
    map.current.setStyle(MAPBOX_STYLE_URLS[pending]);
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      styleChangingRef.current = false;
      applyPendingStyle();
    };
    map.current.once('style.load', settle);
    // Red de seguridad: sin red (o un estilo que no llega a cargar), el
    // evento 'style.load' puede no llegar nunca — sin esto, el botón se
    // quedaría bloqueado para siempre creyendo que aún hay un cambio en
    // curso.
    setTimeout(settle, 8000);
  };

  const handleCycleMapStyle = () => {
    const order: MapStyleId[] = ['standard', 'light', 'satellite', 'terrain'];
    // Si ya hay uno pendiente (varios toques seguidos antes de que el
    // primero termine), se avanza desde ESE, no desde mapStyleId — que
    // todavía no se habrá actualizado por los toques anteriores.
    const current = pendingStyleIdRef.current ?? mapStyleId;
    const next = order[(order.indexOf(current) + 1) % order.length];
    setMapStyleId(next);
    localStorage.setItem('vimatch_map_style', next);
    if (styleFlashTimeoutRef.current) clearTimeout(styleFlashTimeoutRef.current);
    setStyleFlash(MAP_STYLE_LABELS[next]);
    styleFlashTimeoutRef.current = setTimeout(() => setStyleFlash(null), 1500);

    if (styleChangingRef.current) {
      // Ya hay un cambio en curso (o el estilo inicial aún no ha cargado):
      // se guarda este para aplicarlo en cuanto termine, sin solaparlo.
      pendingStyleIdRef.current = next;
      return;
    }
    pendingStyleIdRef.current = next;
    applyPendingStyle();
  };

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
    <div
      data-fullscreen-map-overlay="true"
      // Antes: motion.div (framer-motion) con un simple fundido de
      // entrada. Quitado: un transform aplicado por JS justo al montar
      // (aunque sea solo para opacidad) puede dejar a WebKit con la
      // matriz de toques desincronizada un instante — encaja con el
      // síntoma visto en dispositivo (el mapa no respondía al arrastre
      // hasta forzar un recálculo cambiando de estilo). Con un div
      // normal no hay ningún transform de por medio que vigilar.
      //
      // pointer-events-auto es necesario, no decorativo: mientras el
      // Drawer (vaul/Radix) de "Lugares guardados"/"Viajes recurrentes"
      // está abierto, Radix pone "pointer-events: none" en <body> entero
      // y solo lo reactiva en el contenido DEL PROPIO panel (visto en su
      // código fuente, @radix-ui/react-dismissable-layer) — este div, al
      // vivir en un portal fuera de ese árbol, lo hereda de <body> salvo
      // que se reactive aquí. Encaja con el síntoma: el mapa se queda sin
      // responder al arrastre (depende de que los eventos de puntero
      // lleguen de verdad al lienzo) hasta que otra interacción (cambiar
      // de estilo) fuerza un recálculo por otra vía.
      className="pointer-events-auto fixed inset-0 z-[70] bg-background animate-in fade-in duration-150"
    >
      {/* El style en línea es necesario, no decorativo: mapbox-gl.css le
          añade a este div su propia clase "mapboxgl-map" en cuanto se crea
          el mapa, con position:relative — con la misma especificidad que
          la clase "absolute" de Tailwind, gana quien cargue después en el
          CSS final, y aquí ganaba Mapbox. Con position:relative (en vez de
          absolute) y sin contenido propio, el div medía 0 de alto SIEMPRE
          (inset-0 no "estira" nada si no es absolute/fixed/sticky) — por
          eso nunca se veía ninguna tesela, confirmado en dispositivo real.
          El style en línea gana siempre a cualquier clase, así que fuerza
          absolute pase lo que pase (mismo arreglo que ya tiene MapView). */}
      <div
        ref={mapContainer}
        className="absolute inset-0"
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />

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
          {styleFlash ? `Mapa: ${styleFlash}` : `DEBUG ${liveCenterText}`}
        </div>
        <Button variant="glass" size="icon-sm" onClick={handleCycleMapStyle} aria-label="Cambiar tipo de mapa">
          <Layers className="w-4 h-4" />
        </Button>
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
    </div>,
    document.body,
  );
};

export default MapLocationPicker;
