// Pure GeoJSON builders used by MapView's route/alert layers.

export const ROUTE_COLOR = 'hsl(199, 89%, 48%)';

/** Morado: tramo que se recorre hasta la parada que añades desde el buscador. */
export const ROUTE_BEFORE_STOP_COLOR = 'hsl(280, 70%, 55%)';

/** Nearest route vertex to a point — used to split the route at a stop. */
export const nearestCoordIndex = (coords: [number, number][], point: { lat: number; lng: number }): number => {
  let best = 0;
  let bestD = Infinity;
  coords.forEach(([lat, lng], i) => {
    const d = (lat - point.lat) ** 2 + (lng - point.lng) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
};

/** Un tramo [inicio, fin) de la ruta (índices de coords) que hay que
 *  pintar del color de un radar en vez del azul/morado normal — los 2km
 *  antes de un radar puntual, o el recorrido completo de un radar de
 *  tramo. Si dos rangos se solapan, gana el que viene después en la
 *  lista (en la práctica casi nunca se solapan). */
export interface RouteWarnRange {
  range: [number, number];
  kind: 'radar' | 'radar_tramo';
}

/** Per-segment features con el nivel de tráfico, si el tramo va antes
 *  (phase 'before') o después (phase 'after') del índice de corte, y si
 *  cae dentro de algún `warnRanges` (aviso de radar próximo, o radar de
 *  tramo completo) — en ese caso `warn` lleva el tipo de radar, para
 *  pintarlo de su color en vez del azul/morado normal. */
export const toRouteGeoJSON = (
  coords: [number, number][],
  congestion?: string[],
  splitIndex: number | null = null,
  warnRanges: RouteWarnRange[] = [],
): GeoJSON.FeatureCollection<GeoJSON.LineString> => {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (let i = 0; i < coords.length - 1; i++) {
    let warn: 'radar' | 'radar_tramo' | 'none' = 'none';
    for (const w of warnRanges) {
      if (i >= w.range[0] && i < w.range[1]) warn = w.kind;
    }
    features.push({
      type: 'Feature',
      properties: {
        congestion: congestion?.[i] ?? 'unknown',
        phase: splitIndex != null && i < splitIndex ? 'before' : 'after',
        warn,
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [coords[i][1], coords[i][0]],
          [coords[i + 1][1], coords[i + 1][0]],
        ],
      },
    });
  }
  return { type: 'FeatureCollection', features };
};

/** Borde de tráfico: verde = mucho tráfico fluyendo, rojo = retención. */
export const TRAFFIC_BORDER_COLOR_EXPR: any = [
  'match',
  ['get', 'congestion'],
  'heavy', 'hsl(142, 71%, 45%)',
  'hsl(0, 84%, 55%)',
];
export const TRAFFIC_BORDER_FILTER: any = ['in', ['get', 'congestion'], ['literal', ['heavy', 'severe']]];
