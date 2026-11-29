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
  code text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  creator_driver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'closed')),
  created_at timestamptz not null default now()
);

grant select on public.group_trips to authenticated;
grant all on public.group_trips to service_role;

alter table public.group_trips enable row level security;

create table public.group_trip_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_trips(id) on delete cascade,
  trip_id uuid not null unique references public.trips(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now()
);

grant select, delete on public.group_trip_members to authenticated;
grant all on public.group_trip_members to service_role;

alter table public.group_trip_members enable row level security;

create or replace function public.is_group_trip_member(p_group_id uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.group_trip_members m
    where m.group_id = p_group_id and m.driver_id = p_user
  )
$$;

revoke execute on function public.is_group_trip_member(uuid, uuid) from public, anon;
grant execute on function public.is_group_trip_member(uuid, uuid) to authenticated, service_role;

create policy "los miembros del grupo ven su propio grupo"
  on public.group_trips for select to authenticated
  using (public.is_group_trip_member(id, auth.uid()));

create policy "los miembros ven a los demás miembros de su grupo"
  on public.group_trip_members for select to authenticated
  using (public.is_group_trip_member(group_id, auth.uid()));

create policy "un conductor sale de su grupo cuando quiera"
  on public.group_trip_members for delete to authenticated
  using (driver_id = auth.uid());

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