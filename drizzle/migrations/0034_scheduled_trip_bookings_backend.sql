alter table public.trips
  add column recurring_trip_id uuid references public.recurring_trips(id) on delete cascade;

create unique index trips_recurring_occurrence_unique
  on public.trips (recurring_trip_id, scheduled_at)
  where recurring_trip_id is not null;

alter table public.trip_passengers
  add column deposit_payment_intent_id text,
  add column deposit_amount_cents integer;

drop policy if exists "un pasajero real cancela su propia petición pendiente" on public.trip_passengers;

create policy "un pasajero cancela su propia plaza antes de que empiece"
  on public.trip_passengers for update to authenticated
  using (passenger_id = auth.uid() and status in ('requested', 'waiting_pickup'))
  with check (passenger_id = auth.uid() and status = 'cancelled');