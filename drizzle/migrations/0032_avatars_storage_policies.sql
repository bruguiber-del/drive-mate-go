create policy "cualquiera ve las fotos de perfil"
on storage.objects for select to public
using (bucket_id = 'avatars');

create policy "usuarios suben su propia foto de perfil"
on storage.objects for insert to authenticated
with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "usuarios reemplazan su propia foto de perfil"
on storage.objects for update to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);