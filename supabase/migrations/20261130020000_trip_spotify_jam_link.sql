-- Enlace de invitación al Jam de Spotify del viaje activo — se guarda aquí
-- para poder reenviarlo solo (por aviso push) a cada pasajero que se vaya
-- aceptando después de que el conductor lo pegue, sin que tenga que volver
-- a compartirlo a mano cada vez.
alter table public.trips add column spotify_jam_link text;
