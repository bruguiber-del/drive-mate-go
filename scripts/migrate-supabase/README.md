# Mover Vimatch a otro proyecto Supabase

Pasos para mover todo (base de datos, archivos, funciones, secretos) a un
proyecto Supabase distinto — el tuyo propio, el de un cliente, uno
autoalojado, lo que sea. Necesitas `psql`/`pg_restore` 17+ (los de Homebrew
`libpq` normales no leen bien los backups comprimidos; si falla, instala los
de postgresql.org) y la Supabase CLI (`supabase link` ya hecho).

## 1. Base de datos

Si el origen es un Supabase normal (con conexión Postgres directa):
```bash
./export_db.sh "postgresql://...origen..." ./export
./restore_db.sh ./export/full.backup "postgresql://...destino..."
```

Si el origen es **Lovable Cloud** (no da conexión directa): descarga el
`.backup` con el botón "Export data" de su panel (Database → Manage →
Settings), y pártelo directamente con `restore_db.sh`:
```bash
./restore_db.sh vimatch_XXXXXX.backup "postgresql://...destino..."
```

Revisa al final los recuentos de filas de cada tabla y compáralos con los
del origen. Si alguna tabla da error de "violates foreign key constraint",
añádela a `PARENT_TABLES` en `restore_db.sh` (antes que las que dependen de
ella) y repite solo esa tabla.

## 2. Archivos (Storage: avatares, documentos de verificación...)

Si el origen tiene service role key accesible (cualquier Supabase propio):
```bash
./migrate_storage.sh <ref_origen> <service_role_key_origen> <ref_destino> <service_role_key_destino>
```
Copia todos los buckets (públicos y privados) y todo su contenido automáticamente.

Si el origen es Lovable Cloud (sin acceso API a sus buckets privados):
descarga a mano los archivos desde su panel de Storage en una carpeta local
que conserve las subcarpetas, y sube cada bucket así:
```bash
./upload_local_folder.sh ./carpeta_local_avatars avatars <ref_destino> <service_role_key_destino>
./upload_local_folder.sh ./carpeta_local_docs verification-docs <ref_destino> <service_role_key_destino>
```

## 3. Edge Functions

```bash
supabase link --project-ref <ref_destino>
supabase functions deploy
```
(La función `mcp/` es una herramienta de IA generada por Lovable con un
import roto fuera de su propio sistema — déjala fuera, o arréglala antes,
moviéndola momentáneamente: `mv supabase/functions/mcp /tmp/mcp_excluded`.)

## 4. Secretos

Lista completa que las funciones necesitan (además de `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, que Supabase pone solo):

```
CALLMEBOT_APIKEY, ADMIN_WHATSAPP_PHONE, GOOGLE_VISION_API_KEY,
RESEND_API_KEY, SPOTIFY_CLIENT_ID, STRIPE_TEST_API_KEY,
STRIPE_WEBHOOK_SECRET, VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY
```

```bash
supabase secrets set NOMBRE=valor
```

OJO: Lovable (y Supabase) solo dejan ver los *nombres* de los secretos ya
puestos, nunca los valores — hay que recuperarlos de donde se generaron
originalmente (Stripe, Google Cloud, Resend, etc.), no se pueden copiar.

Si cambias las claves VAPID, las suscripciones push antiguas dejan de
funcionar (los usuarios tendrán que reactivar notificaciones) — no rompe
nada más.

`stripe-connect-error-help` usa `LOVABLE_API_KEY` (la IA de Lovable) — no
es transferible a otro proveedor sin reescribir esa función para llamar a
otra API de IA directamente.

## 5. Cron (radares automáticos)

```bash
psql "$PGCONN" -c "
select cron.schedule(
  'refresh-official-radars-every-6h',
  '0 */6 * * *',
  \$\$
  select net.http_post(
    url := 'https://<ref_destino>.supabase.co/functions/v1/refresh-official-radars',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <service_role_key_destino>'
    ),
    body := '{}'::jsonb
  );
  \$\$
);"
```
(La clave va escrita directamente en el cron porque el rol de conexión no
tiene permiso para `ALTER DATABASE ... SET` — es una limitación de Supabase,
no algo que se pueda arreglar.)

## 6. App

Actualiza `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`,
`VITE_SUPABASE_PROJECT_ID`) y `supabase/config.toml` (`project_id`), haz
commit y push — Vercel despliega solo. Si hay app nativa (iOS/Android),
hace falta además recompilarla y resubirla: el build empaquetado no se
entera del cambio de backend hasta que se recompila.

## 7. Prueba

Login, buscar/crear un viaje, un pago de prueba, notificación push, y
Spotify si lo usas — antes de dar por cerrada la migración o cancelar el
origen.
