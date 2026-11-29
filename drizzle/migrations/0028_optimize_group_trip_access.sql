create index group_trips_creator_driver_id_idx on public.group_trips (creator_driver_id);
create index group_trip_members_group_id_idx on public.group_trip_members (group_id);
create index group_trip_members_driver_id_group_id_idx on public.group_trip_members (driver_id, group_id);

drop policy if exists "los miembros del grupo ven su propio grupo" on public.group_trips;
create policy "los miembros del grupo ven su propio grupo"
  on public.group_trips for select to authenticated
  using (public.is_group_trip_member(id, (select auth.uid())));

drop policy if exists "los miembros ven a los demás miembros de su grupo" on public.group_trip_members;
create policy "los miembros ven a los demás miembros de su grupo"
  on public.group_trip_members for select to authenticated
  using (public.is_group_trip_member(group_id, (select auth.uid())));

drop policy if exists "un conductor sale de su grupo cuando quiera" on public.group_trip_members;
create policy "un conductor sale de su grupo cuando quiera"
  on public.group_trip_members for delete to authenticated
  using (driver_id = (select auth.uid()));