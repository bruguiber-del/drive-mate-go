#!/bin/bash
# Sube una carpeta local entera a un bucket de Supabase, conservando la
# estructura de subcarpetas como ruta dentro del bucket. Pensado para el
# caso Lovable Cloud: como no se puede acceder por API a sus buckets
# privados, descargas los archivos a mano desde su panel de Storage
# (manteniendo las subcarpetas con el nombre largo tipo UUID) y luego
# ejecutas esto para subirlos al proyecto nuevo.
#
# Uso:
#   ./upload_local_folder.sh ./mi_carpeta_local nombre-del-bucket <ref_destino> <service_role_key_destino>
set -euo pipefail

LOCAL_DIR="${1:?Falta la carpeta local}"
BUCKET="${2:?Falta el nombre del bucket}"
DST_REF="${3:?Falta el ref del proyecto destino}"
DST_KEY="${4:?Falta la service role key de destino}"
DST_URL="https://${DST_REF}.supabase.co"

ok=0; fail=0
while IFS= read -r -d '' f; do
  rel="${f#"$LOCAL_DIR"/}"
  mime=$(file -b --mime-type "$f")
  code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "${DST_URL}/storage/v1/object/${BUCKET}/${rel}" \
    -H "Authorization: Bearer ${DST_KEY}" -H "Content-Type: ${mime}" \
    --data-binary "@${f}")
  if [ "$code" = "200" ]; then
    ok=$((ok+1))
  else
    fail=$((fail+1))
    echo "FALLO ($code): $rel"
  fi
done < <(find "$LOCAL_DIR" -type f -print0)

echo "Hecho: ok=$ok fail=$fail"
