#!/bin/sh
# Khôi phục PostgreSQL từ file .dump (tạo bởi backup.sh).
# Cách dùng (host có docker):  ./restore.sh <file.dump> [--docker <compose-file>]
#   - Không có --docker: dùng pg_restore cục bộ với biến PG*.
#   - Có --docker: dừng backend, khôi phục vào container postgres, khởi động lại backend.
set -eu
FILE="${1:-}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "Cách dùng: $0 <file.dump> [--docker <docker-compose-file>]" >&2
  exit 1
fi
MODE="${2:-}"
COMPOSE_FILE="${3:-}"

printf "CẢNH BÁO: toàn bộ dữ liệu hiện tại sẽ bị ghi đè bởi %s. Gõ 'dong y' để tiếp tục: " "$FILE"
read -r ANS
[ "$ANS" = "dong y" ] || { echo "Đã huỷ."; exit 1; }

if [ "$MODE" = "--docker" ]; then
  [ -n "$COMPOSE_FILE" ] || { echo "Thiếu đường dẫn docker-compose file" >&2; exit 1; }
  DC="docker compose -f $COMPOSE_FILE"
  $DC stop backend
  $DC exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges' < "$FILE"
  $DC start backend
else
  pg_restore -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "${PGUSER:-mseller}" \
    -d "${PGDATABASE:-mseller}" --clean --if-exists --no-owner --no-privileges "$FILE"
fi
echo "Khôi phục hoàn tất."
