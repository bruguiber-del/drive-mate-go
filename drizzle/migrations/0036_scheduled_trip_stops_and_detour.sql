alter table public.recurring_trips add column stops jsonb not null default '[]'::jsonb;
alter table public.trips add column stops jsonb not null default '[]'::jsonb;

alter table public.profiles
  add column accepts_detour_passengers boolean not null default false,
  add column max_detour_km numeric not null default 10;

alter table public.trip_passengers
  add column detour_km numeric not null default 0,
  add column route_distance_km numeric,
  add column matched_pickup_name text,
  add column matched_dropoff_name text;
