-- Viajes programados visibles para pasajeros: un viaje habitual
-- (recurring_trips, una plantilla semanal) se "materializa" en una fila
-- trips concreta solo cuando alguien pide una plaza para una fecha en
-- concreto — esta columna enlaza esa fila con la plantilla de la que
-- salió, y el índice evita duplicar la misma ocurrencia si dos pasajeros
-- la piden casi a la vez (la segunda inserción choca y se reutiliza la
-- primera en vez de crear un viaje gemelo).
alter table public.trips
  add column recurring_trip_id uuid references public.recurring_trips(id) on delete cascade;

create unique index trips_recurring_occurrence_unique
  on public.trips (recurring_trip_id, scheduled_at)
  where recurring_trip_id is not null;

-- Fianza de reserva (ver stripe-charge-deposit): se cobra de verdad al
-- aceptar una reserva con antelación, antes de que exista ninguna
-- retención Stripe (esas caducan a los 7 días, insuficiente para una
-- reserva con días de margen). Se guarda aquí para poder descontarla del
-- cobro final al bajarse, o devolverla entera si el conductor cancela.
alter table public.trip_passengers
  add column deposit_payment_intent_id text,
  add column deposit_amount_cents integer;

-- Antes, un pasajero solo podía cancelar su propia fila mientras seguía
-- 'requested' (esperando respuesta) — una vez aceptada ('waiting_pickup'),
-- ni en un emparejamiento en tiempo real ni en una reserva programada
-- podía cancelarla él mismo (cancelOwnPassengerLeg se quedaba sin efecto
-- bajo RLS). Se amplía para cubrir también 'waiting_pickup'.
drop policy if exists "un pasajero real cancela su propia petición pendiente" on public.trip_passengers;

create policy "un pasajero cancela su propia plaza antes de que empiece"
  on public.trip_passengers for update to authenticated
  using (passenger_id = auth.uid() and status in ('requested', 'waiting_pickup'))
  with check (passenger_id = auth.uid() and status = 'cancelled');
