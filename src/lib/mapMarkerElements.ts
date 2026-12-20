// Pure DOM-element builders for MapView's Mapbox markers. Each function
// takes plain data and returns a detached <div>, with no Mapbox/React
// dependency, so the markup itself can be unit tested without a live map.

import { ROUTE_COLOR } from './mapGeoJSON';

export const WAYPOINT_COLORS: Record<string, string> = {
  meeting_point: 'hsl(280, 70%, 55%)',
  pickup: 'hsl(24, 95%, 53%)',          // 🟧 Naranja — Parada 1 / Recogida
  dropoff: 'hsl(142, 71%, 45%)',        // 🟩 Verde — Destino pasajero (bandera)
  // 🔴 Rojo — deliberadamente distinto del azul de ROUTE_COLOR (usado para
  // tu propio marcador y la línea de ruta): antes compartían el mismo azul
  // y el destino final se confundía con tu punto de ubicación.
  final_destination: 'hsl(4, 86%, 58%)',
  // 🔵 Cian — parada personal (gasolinera, súper...), un tono que no se usa
  // en ningún otro tipo de parada para que nunca se confunda con una
  // recogida/bajada de pasajero.
  errand: 'hsl(190, 80%, 42%)',
};

export const WAYPOINT_LABELS: Record<string, string> = {
  meeting_point: 'Punto de encuentro',
  pickup: 'Parada 1 — Recogida',
  dropoff: 'Destino pasajero',
  final_destination: 'Destino',
  errand: 'Parada',
};

export const WAYPOINT_ICONS: Record<string, string> = {
  meeting_point:
    '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 4.5a2.5 2.5 0 010 5 2.5 2.5 0 010-5z"/>',
  // Person icon for pickup (Parada 1)
  pickup:
    '<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>',
  // Flag icon for dropoff
  dropoff: '<path d="M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z"/>',
  final_destination: '<path d="M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z"/>',
  // Mismo pin genérico que meeting_point — el color cian ya lo distingue
  // como parada personal sin arriesgar un icono nuevo mal formado.
  errand:
    '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 4.5a2.5 2.5 0 010 5 2.5 2.5 0 010-5z"/>',
};

export const buildMarkerEl = (color: string, iconPath: string, label?: string, dashed = false) => {
  const el = document.createElement('div');
  el.style.pointerEvents = 'auto';
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;align-items:center;${dashed ? 'opacity:0.85;' : ''}">
      <div style="
        width:34px;height:34px;border-radius:9999px;
        display:flex;align-items:center;justify-content:center;
        background:${color};
        box-shadow:0 4px 14px rgba(0,0,0,0.4);
        ${dashed ? 'border:2px dashed white;' : 'border:2px solid white;'}
      ">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="white">${iconPath}</svg>
      </div>
      ${
        label
          ? `<span data-marker-label style="
              margin-top:4px;font-size:10px;font-weight:600;
              padding:2px 8px;border-radius:9999px;color:white;
              background:${color};white-space:nowrap;
              box-shadow:0 2px 6px rgba(0,0,0,0.3);
            ">${label}</span>`
          : ''
      }
    </div>`;
  return el;
};

/** Tamaño (px) del cono de brújula — bastante más grande que el punto en
 *  sí para que se note como un "foco" alrededor, no como un adorno pegado. */
const COMPASS_CONE_SIZE = 140;

// Siempre una flecha orientable, navegando o no — antes, sin ruta activa,
// era un punto plano sin ninguna dirección; ahora que el rumbo puede venir
// de la brújula del dispositivo (útil incluso parado), tiene sentido
// enseñarlo también en reposo. La rotación en grados (heading) ya viene
// resuelta desde fuera: brújula > GPS > "apunta al destino".
//
// `compassRotation` es DISTINTO de `heading`: la flecha de arriba sigue el
// rumbo combinado (GPS/brújula/ruta) para saber hacia dónde VAS, pero el
// cono de luz (como en Google Maps) tiene que seguir SOLO la brújula real
// del móvil — hacia dónde estás físicamente orientado tú, que puede ser
// justo el contrario si llevas el móvil al revés o te das la vuelta parado.
// null cuando no hay lectura de brújula todavía (sin permiso o sin sensor):
// en ese caso no se dibuja ningún cono, mejor que enseñar uno con un rumbo
// inventado.
export const buildUserMarkerEl = (showRoute: boolean, heading: number, compassRotation: number | null) => {
  const el = document.createElement('div');
  el.style.pointerEvents = 'none';
  el.innerHTML = `
    <div style="position:relative;width:${COMPASS_CONE_SIZE}px;height:${COMPASS_CONE_SIZE}px;display:flex;align-items:center;justify-content:center;">
      <div data-cone style="
        position:absolute;top:0;left:0;width:${COMPASS_CONE_SIZE}px;height:${COMPASS_CONE_SIZE}px;
        transform: rotate(${compassRotation ?? 0}deg);
        transform-origin:center;transition: transform 0.2s linear;
        display:${compassRotation == null ? 'none' : 'block'};
      ">
        <svg width="${COMPASS_CONE_SIZE}" height="${COMPASS_CONE_SIZE}" viewBox="-70 -70 140 140" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="userCompassConeGrad" cx="0" cy="0" r="70" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="${ROUTE_COLOR}" stop-opacity="0.55"/>
              <stop offset="100%" stop-color="${ROUTE_COLOR}" stop-opacity="0"/>
            </radialGradient>
          </defs>
          <path d="M0,0 L-35,-62 A70,70 0 0,1 35,-62 Z" fill="url(#userCompassConeGrad)"/>
        </svg>
      </div>
      <div data-wrapper style="transform: rotate(${heading}deg); transition: transform 0.15s linear;">
        <div style="
          width:${showRoute ? 30 : 26}px;height:${showRoute ? 30 : 26}px;border-radius:9999px;
          background:${ROUTE_COLOR};border:2px solid white;
          box-shadow:0 4px 12px rgba(0,0,0,0.5);
          display:flex;align-items:center;justify-content:center;
        ">
          <svg width="${showRoute ? 16 : 14}" height="${showRoute ? 16 : 14}" viewBox="0 0 24 24" fill="white">
            <path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/>
          </svg>
        </div>
      </div>
    </div>`;
  return el;
};

// Aviso de carretera (policía, accidente...) — un solo icono genérico
// (triángulo de aviso) para estos tipos; el texto del label ya distingue
// de cuál se trata, sin tener que dibujar un SVG por tipo. Los radares
// llevan icono y color propios (ver más abajo) para que se noten de un
// vistazo, sin tener que leer la etiqueta.
const ROAD_ALERT_COLOR = 'hsl(38, 92%, 50%)';
const WARNING_ICON_PATH = '<path d="M12 2L1 21h22L12 2zm0 15h-2v-2h2v2zm0-4h-2V9h2v4z"/>';

export const buildRoadAlertMarkerEl = (label: string) => buildMarkerEl(ROAD_ALERT_COLOR, WARNING_ICON_PATH, label);

// Cámara de radar — cuerpo + objetivo, reconocible como "radar" sin tener
// que leer la etiqueta (antes se usaba el mismo triángulo genérico que
// policía/obras/atasco para todo).
const RADAR_CAMERA_ICON_PATH =
  '<path d="M4 8a2 2 0 012-2h2.5l1-1.5h5l1 1.5H18a2 2 0 012 2v9a2 2 0 01-2 2H6a2 2 0 01-2-2V8z"/>' +
  '<circle cx="12" cy="13" r="3.2" fill="hsl(38,92%,50%)"/>';

// Radar puntual (fijo) — rojo, el color que más se asocia a "cámara de
// velocidad" y que lo distingue de un radar de tramo a simple vista.
// Exportado: MapView también lo usa para colorear la ruta en los últimos
// metros antes de llegar a uno (mismo color que el propio marcador, en
// vez de un amarillo genérico sin relación).
export const RADAR_POINT_COLOR = 'hsl(355, 78%, 52%)';
// Radar de tramo (control de velocidad media en un recorrido) — morado,
// para no confundirlo con el radar puntual aunque el mapa esté en modo
// nocturno; el km de recorrido ya viene en la propia etiqueta. Exportado
// por el mismo motivo que RADAR_POINT_COLOR.
export const RADAR_TRAMO_COLOR = 'hsl(265, 65%, 58%)';

export const buildRadarMarkerEl = (isTramo: boolean, label: string) =>
  buildMarkerEl(isTramo ? RADAR_TRAMO_COLOR : RADAR_POINT_COLOR, RADAR_CAMERA_ICON_PATH, label);

// Mismo azul que el botón "Viaje en grupo" (--accent) — para que el coche
// de un compañero de grupo se note de un vistazo que no es ni tu propio
// conductor (verde) ni una parada tuya (naranja/verde/rojo/cian de arriba).
const GROUP_PEER_COLOR = 'hsl(199, 89%, 48%)';
const CAR_ICON_PATH =
  '<path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/>';

/** Coche de un compañero de "viaje en grupo" — mismo tamaño/forma que
 *  buildMarkerEl, con el icono de coche en vez de un pin. */
export const buildGroupPeerCarMarkerEl = (label?: string) => buildMarkerEl(GROUP_PEER_COLOR, CAR_ICON_PATH, label);

/** Próxima parada o destino de un compañero de grupo — mismo pin de
 *  bandera que un destino propio, pero en el azul de grupo, para que se
 *  vea que es SU parada, no la tuya. */
export const buildGroupPeerStopMarkerEl = (label?: string) =>
  buildMarkerEl(GROUP_PEER_COLOR, WAYPOINT_ICONS.final_destination, label, true);

export const buildDriverMarkerEl = () => {
  const el = document.createElement('div');
  el.innerHTML = `
    <div style="
      width:40px;height:40px;border-radius:9999px;
      background:hsl(142,71%,45%);border:3px solid white;
      box-shadow:0 4px 14px rgba(0,0,0,0.5);
      display:flex;align-items:center;justify-content:center;
    ">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
        <path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/>
      </svg>
    </div>`;
  return el;
};
