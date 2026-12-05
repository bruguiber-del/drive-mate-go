-- Reinicio total del historial de viajes, a petición explícita del
-- usuario: borra para siempre (en todas las cuentas, no solo la suya) los
-- viajes y todo lo que cuelga de ellos, para empezar de cero. Las
-- denuncias (reports) y las valoraciones de la app (app_ratings) NO se
-- borran — solo pierden su referencia al viaje (ya definido así por su
-- "on delete set null"), para no perder ese historial de moderación.
--
-- Orden: hijos antes que padres, aunque casi todos ya tienen cascade,
-- para que funcione igual pase lo que pase con cada "on delete".
delete from public.ratings;
delete from public.driver_locations;
delete from public.group_trip_members;
delete from public.group_trips;
delete from public.trip_passengers;
delete from public.trips;

-- Sin valoraciones de por medio, la nota media de todos vuelve a 5.0 en
-- vez de dejar una cifra ya sin viajes reales detrás.
update public.profiles set average_rating = 5.0;
