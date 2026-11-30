create table public.spotify_connections (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  display_name text,
  avatar_url text,
  connected_at timestamptz not null default now()
);
GRANT SELECT, DELETE ON public.spotify_connections TO authenticated;
GRANT ALL ON public.spotify_connections TO service_role;
alter table public.spotify_connections enable row level security;
create policy "cada cual ve su propia conexión de spotify"
  on public.spotify_connections for select to authenticated using (user_id = (select auth.uid()));
create policy "cada cual desconecta su propia cuenta de spotify"
  on public.spotify_connections for delete to authenticated using (user_id = (select auth.uid()));