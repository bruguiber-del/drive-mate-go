#!/bin/bash
# Copia TODOS los buckets y archivos de un proyecto Supabase a otro,
# incluidos los privados (usa la service role key de los dos lados, que
# salta cualquier política de privacidad al leer/escribir).
#
# Uso:
#   ./migrate_storage.sh <ref_origen> <service_role_key_origen> <ref_destino> <service_role_key_destino>
#
# No sirve para Lovable Cloud como origen (no tiene service role key propia
# a la que puedas acceder) — para eso, descarga los archivos a mano desde su
# panel de Storage y súbelos con upload_local_folder.sh (ver más abajo).
set -euo pipefail

SRC_REF="${1:?Falta el ref del proyecto origen}"
SRC_KEY="${2:?Falta la service role key de origen}"
DST_REF="${3:?Falta el ref del proyecto destino}"
DST_KEY="${4:?Falta la service role key de destino}"

SRC_URL="https://${SRC_REF}.supabase.co"
DST_URL="https://${DST_REF}.supabase.co"
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

echo "Listando buckets de origen..."
buckets=$(curl -s "${SRC_URL}/storage/v1/bucket" -H "Authorization: Bearer ${SRC_KEY}" | python3 -c "
import json,sys
for b in json.load(sys.stdin):
    print(b['id'] + '\t' + ('true' if b.get('public') else 'false'))
")

while IFS=$'\t' read -r bucket is_public; do
  [ -z "$bucket" ] && continue
  echo ""
  echo "=== Bucket: $bucket (public=$is_public) ==="

  echo "Creando (si no existe) en destino..."
  curl -s -o /dev/null -X POST "${DST_URL}/storage/v1/bucket" \
    -H "Authorization: Bearer ${DST_KEY}" -H "Content-Type: application/json" \
    -d "{\"id\":\"${bucket}\",\"name\":\"${bucket}\",\"public\":${is_public}}"

  # Lista todos los objetos del bucket (paginado de 1000 en 1000)
  offset=0
  ok=0; fail=0
  while :; do
    page=$(curl -s -X POST "${SRC_URL}/storage/v1/object/list/${bucket}" \
      -H "Authorization: Bearer ${SRC_KEY}" -H "Content-Type: application/json" \
      -d "{\"prefix\":\"\",\"limit\":1000,\"offset\":${offset}}")
    names=$(echo "$page" | python3 -c "
import json,sys
for o in json.load(sys.stdin):
    if o.get('id') is not None:
        print(o['name'])
" 2>/dev/null || true)
    [ -z "$names" ] && break

    while IFS= read -r path; do
      [ -z "$path" ] && continue
      local_file="$TMPDIR/$(echo "$path" | tr '/' '_')"
      curl -s -o "$local_file" "${SRC_URL}/storage/v1/object/${bucket}/${path}" \
        -H "Authorization: Bearer ${SRC_KEY}"
      mime=$(file -b --mime-type "$local_file" 2>/dev/null || echo "application/octet-stream")
      code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "${DST_URL}/storage/v1/object/${bucket}/${path}" \
        -H "Authorization: Bearer ${DST_KEY}" -H "Content-Type: ${mime}" \
        --data-binary "@${local_file}")
      rm -f "$local_file"
      if [ "$code" = "200" ]; then ok=$((ok+1)); else fail=$((fail+1)); echo "  FALLO ($code): $path"; fi
    done <<< "$names"

    count=$(echo "$names" | wc -l | tr -d ' ')
    [ "$count" -lt 1000 ] && break
    offset=$((offset+1000))
  done
  echo "  -> ok=$ok fail=$fail"
done <<< "$buckets"

echo ""
echo "Migración de Storage completa."
