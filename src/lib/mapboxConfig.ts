// Mapbox public access token (pk.*) — safe to commit, restricted by URL referrer in Mapbox dashboard.
export const MAPBOX_TOKEN =
  'pk.eyJ1IjoiYnJ1bm82MSIsImEiOiJjbWpoMzA3OGQxZThzM2dzaGFubXN6bnp0In0.46c8NI7GQHeC4WpsoPw9rQ';

// Dark standard style (more reliable than navigation-night-v1).
export const MAPBOX_STYLE = 'mapbox://styles/mapbox/dark-v11';

export type MapStyleId = 'standard' | 'satellite' | 'terrain';

// Tres tipos de mapa a elegir — "estándar" es justo MAPBOX_STYLE de arriba
// (no un estilo nuevo), para que lo que ya se ve hoy no cambie por defecto.
// "satellite-streets" en vez de "satellite" a secas: sin calles/nombres
// encima, una foto de satélite sola no sirve para navegar.
export const MAPBOX_STYLE_URLS: Record<MapStyleId, string> = {
  standard: MAPBOX_STYLE,
  satellite: 'mapbox://styles/mapbox/satellite-streets-v12',
  terrain: 'mapbox://styles/mapbox/outdoors-v12',
};

export const MAP_STYLE_LABELS: Record<MapStyleId, string> = {
  standard: 'Estándar',
  satellite: 'Satélite',
  terrain: 'Relieve',
};
