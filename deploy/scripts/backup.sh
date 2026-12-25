#!/bin/sh
# Sao lưu PostgreSQL (định dạng custom, nén sẵn). Dùng được trong container postgres hoặc trên host.
# Biến: PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE BACKUP_DIR BACKUP_RETENTION_DAYS
set -eu
PGHOST="${PGHOST:-localhost}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-mseller}"
PGDATABASE="${PGDATABASE:-mseller}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
export PGHOST PGPORT PGUSER PGDATABASE

mkdir -p "$BACKUP_DIR"
TS=$(date +%Y%m%d_%H%M%S)
FILE="$BACKUP_DIR/mseller_${TS}.dump"
TMP="$FILE.partial"

echo "[$(date -Iseconds)] Bắt đầu sao lưu $PGDATABASE -> $FILE"
if pg_dump -Fc -Z 6 --no-owner --no-privileges -f "$TMP" "$PGDATABASE"; then
  mv "$TMP" "$FILE"
  SIZE=$(du -h "$FILE" | cut -f1)
  echo "[$(date -Iseconds)] Hoàn tất ($SIZE)"
else
  rm -f "$TMP"
  echo "[$(date -Iseconds)] LỖI: pg_dump thất bại" >&2
  exit 1
fi

# Xoá bản cũ hơn RETENTION ngày
find "$BACKUP_DIR" -maxdepth 1 -name 'mseller_*.dump' -type f -mtime +"$RETENTION" -print -delete || true
