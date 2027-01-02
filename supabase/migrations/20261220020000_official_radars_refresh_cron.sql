-- Programa refresh-official-radars para que se lance sola cada 6 horas —
-- los radares fijos (OpenStreetMap) apenas cambian de un día para otro,
-- así que no hace falta más frecuencia, y así se evita abusar de los
-- espejos públicos de Overpass.
--
-- OJO: igual que el resto de crons de esta app, necesita la service role
-- key configurada aparte, una sola vez, directamente en Supabase:
--
--   alter database postgres set app.settings.service_role_key = 'LA_SERVICE_ROLE_KEY_REAL';
--
-- Sin ese paso, el cron se queda programado pero cada ejecución fallará
-- (401) hasta que se configure.
create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'refresh-official-radars-every-6h',
  '0 */6 * * *',
  $$
  select net.http_post(
    url := 'https://bazumfnsnncanqhkaibk.supabase.co/functions/v1/refresh-official-radars',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true)
    ),
    body := '{}'::jsonb,
    -- Sin esto, net.http_post() corta a los 5000ms por defecto — muy
    -- poco para una función que puede tardar hasta su propio límite de
    -- 150s (recorriendo España en teselas de ~2°). Confirmado en
    -- producción: net._http_response recogía "Timeout of 5000 ms
    -- reached" en cada ejecución programada, así que la tabla nunca
    -- llegaba a actualizarse sola. 140s deja margen bajo esos 150s.
    timeout_milliseconds := 140000
  );
  $$
);

-- Primera carga inmediata, para no dejar la tabla vacía hasta la primera
-- vez que toque el cron (hasta 6 horas después de desplegar esto).
select net.http_post(
  url := 'https://bazumfnsnncanqhkaibk.supabase.co/functions/v1/refresh-official-radars',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true)
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 140000
);
