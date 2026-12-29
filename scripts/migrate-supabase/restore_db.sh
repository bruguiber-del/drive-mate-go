#!/bin/bash
# Restaura un full.backup (generado por export_db.sh, o el que descargas con
# el botón "Export data" de Lovable) en un proyecto Supabase destino.
#
# Uso:
#   ./restore_db.sh full.backup "postgresql://usuario:password@host:puerto/postgres"
#
# Importante (lección aprendida migrando Vimatch): el rol que usan los
# conectores de Supabase (incluso el "postgres" del pooler) NO es superusuario
# de verdad ahí dentro — no puede desactivar triggers de sistema ni es dueño
# de las tablas de auth.*. Por eso --disable-triggers falla, y por eso este
# script restaura tabla a tabla en un orden fijo que respeta las dependencias
# (en vez de confiar en que Postgres desactive las comprobaciones).
#
# Si tu propio esquema tiene tablas nuevas con relaciones distintas, añade
# sus nombres en el bloque que corresponda más abajo.
set -uo pipefail

FILE="${1:?Falta el archivo .backup}"
TARGET="${2:?Falta la cadena de conexión de destino}"
PGR="${PG_RESTORE_BIN:-pg_restore}"
PSQL="${PSQL_BIN:-psql}"

echo "=== 1/4: esquema (tablas, funciones, índices, políticas) ==="
"$PGR" --no-owner --no-privileges --clean --if-exists --schema-only \
  -d "$TARGET" "$FILE"

echo "=== 2/4: datos de auth (usuarios primero, identidades después) ==="
"$PGR" --no-owner --no-privileges --data-only -n auth -t users -d "$TARGET" "$FILE"
"$PGR" --no-owner --no-privileges --data-only -n auth -t identities -d "$TARGET" "$FILE"

echo "=== 3/4: tablas 'padre' del esquema public, antes que nada que dependa de ellas ==="
# Ajusta esta lista si tu esquema tiene otras tablas que otras referencian
# (perfiles de usuario, vehículos, viajes...).
PARENT_TABLES=(profiles vehicles trips group_trips)
for t in "${PARENT_TABLES[@]}"; do
  echo "  -> $t"
  "$PGR" --no-owner --no-privileges --data-only --schema=public -t "$t" -d "$TARGET" "$FILE" 2>&1 \
    | grep -v "^pg_restore: processing data for table" || true
done

echo "=== 4/4: el resto de tablas public (incluye las que dependen de las de arriba) ==="
"$PGR" --no-owner --no-privileges --data-only --schema=public -d "$TARGET" "$FILE" 2>&1 \
  | grep -v "^pg_restore: processing data for table" || true

echo ""
echo "Hecho. Verifica recuentos de filas con algo como:"
echo "  $PSQL \"$TARGET\" -c \"select 'tabla' t, count(*) from public.tabla;\""
echo "Si ves algún 'violates foreign key constraint' en el paso 4, es una tabla"
echo "que depende de otra que falta en PARENT_TABLES — añádela ahí y repite"
echo "solo esa tabla con: $PGR --data-only --schema=public -t NOMBRE -d \"$TARGET\" \"$FILE\""
