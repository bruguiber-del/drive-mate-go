-- Sin esto, una foto de perfil que verify-avatar-photo rechaza (deleteAvatarPhoto)
-- no se podía borrar nunca y se quedaba huérfana en el bucket para siempre.
create policy "usuarios borran su propia foto de perfil"
on storage.objects for delete to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
