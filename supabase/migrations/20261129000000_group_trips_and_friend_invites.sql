-- Dos cosas relacionadas pero independientes:
--
-- 1) Enlace de invitación a un amigo: un conductor comparte un código corto
--    de SU viaje y quien lo recibe se une directamente como pasajero suyo,
--    sin pasar por la búsqueda de conductor cercano. Entra por el mismo
--    camino que ya existe (trip_passengers con status='requested', recogido
--    en tiempo real por el conductor) — solo cambia cómo se crea esa fila y
--    que viene marcada is_friend=true, para que el conductor pueda ponerle
--    un precio amistoso en vez del calculado.
--
-- 2) Viaje en grupo: varios coches (cada uno con su propio viaje real, su
--    propio emparejamiento, su propio cobro Stripe) viajando juntos y
--    viéndose entre sí en el mapa — posición en vivo, próxima parada y
--    destino. group_trips es el grupo en sí (con su propio código para
--    unirse); group_trip_members ata cada trips.id de verdad a un grupo.

alter table public.trips
  add column if not exists invite_code text unique,
  add column if not exists next_stop_lat double precision,
  add column if not exists next_stop_lng double precision,
  add column if not exists next_stop_name text;

alter table public.trips
  add constraint trips_invite_code_format check (invite_code ~ '^[A-Z2-9]{6}$');

alter table public.trip_passengers
  add column if not exists is_friend boolean not null default false;

create table public.group_trips (
  id uuid primary key default gen_random_uuid(),
  -- Sin 0/O/1/I/L para que no haya confusión al leerlo o escribirlo a mano.
  code text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  creator_driver_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'closed')),
  created_at timestamptz not null default now()
);

create table public.group_trip_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_trips(id) on delete cascade,
  -- Un viaje real (trips.id) pertenece como mucho a un grupo a la vez.
  trip_id uuid not null unique references public.trips(id) on delete cascade,
  driver_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now()
);

alter table public.group_trips enable row level security;
alter table public.group_trip_members enable row level security;

-- Mismo motivo que passenger_has_active_request (20261102120000): una
-- política de SELECT que se mira a sí misma a través de una función
-- SECURITY DEFINER, para no repetir el error de recursión 42P17 que ya dio
-- esa otra tabla con una política auto-referenciada directamente.
create or replace function public.is_group_trip_member(p_group_id uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.group_trip_members m
    where m.group_id = p_group_id and m.driver_id = p_user
  )
$$;

grant execute on function public.is_group_trip_member(uuid, uuid) to authenticated;

-- Solo los miembros ven su propio grupo — nadie puede "buscar" un grupo por
-- código vía RLS; eso solo lo hacen las Edge Functions con el cliente de
-- servicio, que comprueban el código ellas mismas antes de dejar unirse.
create policy "los miembros del grupo ven su propio grupo"
  on public.group_trips for select to authenticated
  using (public.is_group_trip_member(id, auth.uid()));

create policy "los miembros ven a los demás miembros de su grupo"
  on public.group_trip_members for select to authenticated
  using (public.is_group_trip_member(group_id, auth.uid()));

-- Salir del grupo no mueve dinero ni necesita comprobar nada más que "es tu
-- propia fila" — no hace falta una Edge Function para esto, igual que el
-- borrado de saved_places ya es directo.
create policy "un conductor sale de su grupo cuando quiera"
  on public.group_trip_members for delete to authenticated
  using (driver_id = auth.uid());

-- Sin política de INSERT en ninguna de las dos tablas: crear un grupo y
-- unirse por código los hacen las Edge Functions group-trip-create y
-- group-trip-join con el cliente de servicio, comprobando antes que el
-- trip_id que se quiere apuntar es de verdad tuyo — así nadie puede
-- insertarse a mano en group_trip_members señalando el trip_id de otro.

-- driver_locations solo dejaba ver la ubicación a quien participaba en ESE
-- viaje concreto (su conductor o sus propios pasajeros) — un compañero de
-- viaje en grupo, en otro coche, nunca encajaba ahí. Se añade una tercera
-- condición: también se ve si el viaje pertenece a un grupo del que tú
-- también eres miembro (con tu propio viaje, no el mismo).
drop policy if exists "Trip participants can view locations" on public.driver_locations;
create policy "Trip participants can view locations"
  on public.driver_locations for select to authenticated
  using (
    exists (
      select 1 from public.trips t
      where t.id = driver_locations.trip_id
        and (
          t.driver_id = auth.uid()
          or t.passenger_id = auth.uid()
          or exists (
            select 1 from public.trip_passengers tp
            where tp.trip_id = t.id and tp.passenger_id = auth.uid()
          )
        )
    )
    or exists (
      select 1 from public.group_trip_members gm
      where gm.trip_id = driver_locations.trip_id
        and public.is_group_trip_member(gm.group_id, auth.uid())
    )
  );
