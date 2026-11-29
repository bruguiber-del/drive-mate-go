/** Alturas (px desde el borde inferior) de los controles flotantes del mapa.
 *  Un solo sitio donde ajustarlas: las columnas de cada esquina dependen unas
 *  de otras (p. ej. las chapas de pasajero no deben tapar el zoom). */
export const OVERLAY_BOTTOM_PX = {
  // 20 -> 60: la insignia "Powered by Netlify" que añaden los planes
  // gratuitos tapaba el botón de centrar/zoom en esa esquina.
  /** Modo conductor/pasajero (izquierda) y zoom/centrar (derecha). */
  cornerControls: 60,
  /** Lupa de añadir parada (izquierda), justo encima del velocímetro (que a
   *  su vez ya está encima de los modos conductor/pasajero — ver
   *  BottomActionBar). 130 se quedaba tapado detrás del modo conductor en
   *  cuanto el velocímetro pasó a formar parte de esa misma columna; luego,
   *  al meter ahí mismo una fila más (el botón de "Viaje en grupo", encima
   *  de Modo conductor), esa columna volvió a crecer y 255 se quedaba
   *  corto otra vez — +56 por la fila nueva (altura del botón + el hueco
   *  entre filas). */
  addStopButton: 311,
  /** Chapas de recogida/bajada de pasajeros (derecha), encima del zoom. */
  stopPills: 160,
  /** Total "Compensado" centrado abajo. */
  compensatedBadge: 70,
  /** Chapa de aceptar solicitud de pasajero (derecha). */
  acceptPill: 320,
} as const;

/** Altura respetando la zona segura del móvil (muesca, barra de inicio). */
export const overlayBottom = (px: number): string =>
  `calc(env(safe-area-inset-bottom, 0px) + ${px}px)`;

/** Igual que overlayBottom() pero para avisos anclados arriba — sin esto,
 *  en el notch/isla dinámica de iPhone (que ya empuja la barra superior
 *  hacia abajo) estos avisos se quedaban con el mismo margen fijo de
 *  siempre y acababan solapados con la barra. */
export const overlayTop = (px: number): string =>
  `calc(env(safe-area-inset-top, 0px) + ${px}px)`;
