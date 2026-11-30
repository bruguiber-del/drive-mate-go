-- Conexión de Spotify: solo una marca de "cuenta verificada" (nombre y foto
-- del perfil de Spotify, en el momento de conectar), no un token de acceso
-- de verdad — esta función nunca vuelve a llamar a la API de Spotify tras
-- el primer canje, así que no hace falta guardar ni renovar ningún token.
create table public.spotify_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  connected_at timestamptz not null default now()
);

alter table public.spotify_connections enable row level security;

create policy "cada cual ve su propia conexión de spotify"
  on public.spotify_connections
  for select
  to authenticated
  using (user_id = auth.uid());

create policy "cada cual desconecta su propia cuenta de spotify"
  on public.spotify_connections
  for delete
  to authenticated
  using (user_id = auth.uid());

-- Sin política de insert/update: el canje del código de Spotify (que
-- necesita el client_id) lo hace la Edge Function spotify-connect con el
-- rol de servicio, nunca el cliente directamente.
