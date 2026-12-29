// Avisos de carretera estilo Waze — qué tipos existen, cómo se llaman, y
// cuánto dura cada uno antes de caducar solo si nadie lo confirma. Un
// radar fijo dura más que un atasco, que cambia en minutos.
export type RoadAlertKind = 'radar' | 'radar_tramo' | 'policia' | 'accidente' | 'obstaculo' | 'obra' | 'atasco';

export const ROAD_ALERT_KINDS: RoadAlertKind[] = ['radar', 'radar_tramo', 'policia', 'accidente', 'obstaculo', 'obra', 'atasco'];

export const ROAD_ALERT_LABEL: Record<RoadAlertKind, string> = {
  radar: 'Radar',
  radar_tramo: 'Radar de tramo',
  policia: 'Policía',
  accidente: 'Accidente',
  obstaculo: 'Obstáculo',
  obra: 'Obras',
  atasco: 'Atasco',
};

/** Cuánto dura cada tipo (segundos) antes de caducar solo si nadie lo
 *  confirma — un atasco cambia en minutos, unas obras duran días. Un radar
 *  de tramo suele ser una instalación fija, no algo puntual que alguien
 *  retire pronto, así que dura incluso más que las obras. */
export const ROAD_ALERT_DEFAULT_DURATION_S: Record<RoadAlertKind, number> = {
  radar: 3 * 60 * 60,
  radar_tramo: 24 * 60 * 60,
  policia: 2 * 60 * 60,
  accidente: 4 * 60 * 60,
  obstaculo: 4 * 60 * 60,
  obra: 12 * 60 * 60,
  atasco: 60 * 60,
};

/** Cuánto se alarga al confirmar "sigue ahí" — la mitad de su duración
 *  normal, no otra vez entera (si ya llevaba un rato puesto, es más
 *  probable que esté a punto de irse que recién llegado). */
export const ROAD_ALERT_CONFIRM_EXTEND_S: Record<RoadAlertKind, number> = {
  radar: (3 * 60 * 60) / 2,
  radar_tramo: (24 * 60 * 60) / 2,
  policia: (2 * 60 * 60) / 2,
  accidente: (4 * 60 * 60) / 2,
  obstaculo: (4 * 60 * 60) / 2,
  obra: (12 * 60 * 60) / 2,
  atasco: (60 * 60) / 2,
};

/** Por debajo de esto no merece la pena avisar en voz/pantalla de un aviso
 *  próximo — más lejos, se enseña en el mapa pero sin interrumpir. Un radar
 *  (puntual o de tramo) avisa con más antelación que el resto: a esa
 *  distancia ya no da tiempo a frenar con calma si el aviso llega tarde. */
export const ROAD_ALERT_WARN_DISTANCE_M: Record<RoadAlertKind, number> = {
  radar: 2000,
  radar_tramo: 2000,
  policia: 600,
  accidente: 600,
  obstaculo: 600,
  obra: 600,
  atasco: 600,
};

/** Por defecto (botón de radares en "Off") solo se enseñan en el mapa los
 *  radares que están cerca de ti o en la ruta seleccionada — no todos los
 *  de la zona visible, que puede ser mucho más grande que por donde vas a
 *  pasar de verdad. Esto NO afecta a los avisos de voz/pantalla (esos
 *  saltan igual estés donde estés) ni al coloreado de la ruta — solo a
 *  qué radares se dibujan como marcador en el mapa.
 *
 *  El radio cambia según el tipo de vía (ver HIGHWAY_MIN_LIMIT_KMH): en
 *  poblado, con calles cortas y radares frecuentes, 500m de más sería
 *  saturar el mapa de marcadores sin necesidad — en autovía/autopista se
 *  va mucho más rápido, así que interesa verlo exactamente desde donde ya
 *  salta el aviso (mismo radio que ROAD_ALERT_WARN_DISTANCE_M.radar), no
 *  antes ni después. */
export const RADAR_NEARBY_RADIUS_POBLADO_M = 500;

/** Por debajo de este límite de velocidad (el de la vía, no el que lleves
 *  tú — viene de la propia ruta de Mapbox) se considera poblado/ciudad;
 *  a partir de aquí, autovía/autopista. 90 km/h dentro de España separa
 *  bien una vía rápida de una convencional o urbana. */
export const HIGHWAY_MIN_LIMIT_KMH = 90;

/** Más margen que el que usa el coloreado de ruta (pensado para saber EN
 *  QUÉ PUNTO exacto de la ruta estás) — aquí solo hace falta saber si un
 *  radar es relevante para el trayecto que vas a hacer, así que un radar
 *  a un par de calles de la ruta también cuenta como "en la ruta". */
export const RADAR_ON_ROUTE_RADIUS_M = 300;

/** Rango razonable (km) para la duración de un radar de tramo al
 *  reportarlo — evita que alguien meta un número absurdo por error. */
export const RADAR_TRAMO_KM_RANGE = { min: 1, max: 30, default: 3 } as const;

/** Confirmaciones ("sigue ahí") que necesita un radar NUEVO reportado por
 *  un usuario antes de enseñarse a los demás — así una sola persona no
 *  puede inventarse un radar que no existe. Mientras no llega a este
 *  número solo lo ve quien lo reportó (para que sepa que se guardó). No
 *  afecta a los radares "de base" (ya existentes en OpenStreetMap) ni al
 *  resto de tipos de aviso (policía, obras...), que se siguen enseñando
 *  en cuanto se reportan. */
export const RADAR_TRUST_CONFIRMATIONS = 2;
