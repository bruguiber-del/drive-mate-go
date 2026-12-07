-- El conductor puede programar un viaje habitual o puntual solo para él
-- (sin compartir coche) en vez de abrirlo siempre a pasajeros — por
-- defecto true para no ocultar de golpe los viajes ya programados antes
-- de que existiera esta opción.
alter table public.recurring_trips
  add column accepts_passengers boolean not null default true;

alter table public.trips
  add column accepts_passengers boolean not null default true;
