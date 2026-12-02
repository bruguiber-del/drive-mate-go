-- El desglose completo del precio (tramo, desvío, extras, comisión, coste
-- de Stripe) solo vivía en el dispositivo del conductor — el pasajero nunca
-- lo recibía, así que no podía ver su propio ticket al terminar el viaje
-- (solo el total en trip_passengers.price). Se guarda aquí, en la misma
-- fila que el pasajero ya puede leer (RLS existente, sin cambios), el
-- mismo momento en que el conductor confirma la bajada.
alter table public.trip_passengers add column if not exists receipt jsonb;
