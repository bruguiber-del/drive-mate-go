#!/bin/bash
# Exporta la base de datos completa (schema + datos) de un proyecto Supabase
# propio (uno al que tengas conexión Postgres directa — esto NO sirve para
# Lovable Cloud, que no expone conexión directa; para eso usa el botón
# "Export data" de Lovable y parte de ese .backup en vez de generarlo aquí).
#
# Uso:
#   ./export_db.sh "postgresql://usuario:password@host:puerto/postgres" ./salida
#
# Requiere: pg_dump 17+ (si el proyecto corre Postgres 17/18, un pg_dump más
# viejo puede fallar o generar un formato que tu pg_restore no entienda).
set -euo pipefail

SRC="${1:?Falta la cadena de conexión de origen}"
OUT="${2:-./export}"
mkdir -p "$OUT"

echo "Exportando desde el origen a $OUT/full.backup ..."
pg_dump "$SRC" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --exclude-schema=net \
  --exclude-schema=pgsodium \
  --exclude-schema=vault \
  --exclude-schema=pgbouncer \
  --exclude-schema=supabase_migrations \
  -f "$OUT/full.backup"

echo "Listo: $OUT/full.backup"
echo "Siguiente paso: ./restore_db.sh $OUT/full.backup \"postgresql://...destino...\""
