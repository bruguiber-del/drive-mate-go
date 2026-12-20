-- Los radares fijos oficiales (OpenStreetMap) se guardan ahora en esta
-- tabla en vez de pedirse a Overpass en directo desde el móvil mientras se
-- conduce: los espejos públicos de Overpass son gratuitos pero nada
-- fiables (caídos, con límites o con su propia base de datos rota en el
-- momento de escribir esto), así que depender de ellos EN DIRECTO durante
-- la conducción daba el error "No se pudieron comprobar los radares de la
-- zona". Un cron en segundo plano (ver refresh-official-radars) los
-- actualiza cada pocas horas; el móvil solo lee esta tabla, que es tan
-- fiable como el resto de la app.

create table if not exists public.official_radars (
  id text primary key,
  lat double precision not null,
  lng double precision not null,
  maxspeed_kmh integer,
  updated_at timestamptz not null default now()
);

create index if not exists official_radars_lat_lng_idx on public.official_radars (lat, lng);

alter table public.official_radars enable row level security;

-- Dato público y no sensible (ubicación de radares fijos, igual que los
-- avisos de carretera) — solo el cron (service role, que salta RLS)
-- escribe.
create policy "Anyone can view official radars"
  on public.official_radars for select
  using (true);
