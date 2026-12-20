-- Las políticas originales de driver_locations ("Anyone can view driver
-- locations", "Allow delete of locations"), de cuando todo era modo demo,
-- nunca se borraron — solo se añadieron políticas nuevas más estrictas al
-- lado (20261029140000, 20261111010000). En RLS de Postgres, varias
-- políticas PERMISSIVE para el mismo comando se combinan con OR: con la
-- vieja "USING (true)" todavía viva, la nueva por participante no servía
-- de nada — cualquiera con sesión iniciada podía seguir leyendo la
-- ubicación en vivo de cualquier conductor, en cualquier viaje, solo
-- adivinando o viendo un trip_id. Se borran aquí las viejas, dejando solo
-- las que sí comprueban quién participa en el viaje.

drop policy if exists "Anyone can view driver locations" on public.driver_locations;
drop policy if exists "Allow delete of locations" on public.driver_locations;
