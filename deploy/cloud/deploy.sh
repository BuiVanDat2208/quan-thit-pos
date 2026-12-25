#!/usr/bin/env bash
# Cài đặt và triển khai Quan Thit POS lên Ubuntu VPS / Cloud (Docker + Nginx + Let's Encrypt SSL).
# Cách dùng:
#   sudo ./deploy.sh --domain pos.example.com --email admin@example.com [--seed] [--staging]
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN=""
EMAIL=""
RUN_SEED=0
STAGING=0

while [ $# -gt 0 ]; do
  case "$1" in
    --domain)  DOMAIN="${2:-}"; shift 2 ;;
    --email)   EMAIL="${2:-}"; shift 2 ;;
    --seed)    RUN_SEED=1; shift ;;
    --staging) STAGING=1; shift ;;
    -h|--help)
      echo "Cách dùng: sudo $0 --domain <ten-mien> --email <email-ssl> [--seed] [--staging]"
      exit 0 ;;
    *) echo "Tham số không hợp lệ: $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Vui lòng chạy với sudo"; exit 1; }

echo "== 1. Cài Docker & công cụ cần thiết (nếu chưa có) =="
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
fi
docker compose version >/dev/null || { echo "Thiếu docker compose plugin"; exit 1; }

echo "== 2. Cấu hình file deploy/cloud/.env =="
if [ ! -f .env ]; then
  cp ../.env.example .env
  rand() { openssl rand -hex 32; }
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 16)/" .env
  sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(rand)/" .env
  sed -i "s/^JWT_REFRESH_SECRET=.*/JWT_REFRESH_SECRET=$(rand)/" .env
  sed -i "s/^DEPLOY_MODE=.*/DEPLOY_MODE=cloud/" .env
  echo "Đã tạo .env với mật khẩu và khóa JWT ngẫu nhiên."
fi

# Đọc DOMAIN/EMAIL từ .env nếu không truyền cờ
set -a
. ./.env
set +a
DOMAIN="${DOMAIN:-${DOMAIN_ENV:-}}"
[ -n "$DOMAIN" ] || { echo "Thiếu --domain hoặc DOMAIN trong .env" >&2; exit 1; }
EMAIL="${EMAIL:-${LETSENCRYPT_EMAIL:-}}"
[ -n "$EMAIL" ] || { echo "Thiếu --email hoặc LETSENCRYPT_EMAIL trong .env" >&2; exit 1; }

sed -i "s#^DOMAIN=.*#DOMAIN=${DOMAIN}#" .env
sed -i "s#^LETSENCRYPT_EMAIL=.*#LETSENCRYPT_EMAIL=${EMAIL}#" .env
sed -i "s#^CORS_ORIGINS=.*#CORS_ORIGINS=https://${DOMAIN}#" .env
sed -i "s#^DEPLOY_MODE=.*#DEPLOY_MODE=cloud#" .env

echo "== 3. Cấu hình tường lửa UFW (mở 22, 80, 443) =="
if command -v ufw >/dev/null 2>&1; then
  ufw allow 22/tcp >/dev/null || true
  ufw allow 80/tcp >/dev/null || true
  ufw allow 443/tcp >/dev/null || true
  ufw --force enable >/dev/null || true
fi

DC="docker compose -f docker-compose.prod.yml"
mkdir -p backups

echo "== 4. Khởi tạo chứng chỉ Let's Encrypt cho ${DOMAIN} =="
# Kiểm tra đã có chứng chỉ thực trong volume certbot-etc chưa
if ! $DC run --rm --entrypoint "sh -c" certbot "test -f /etc/letsencrypt/live/${DOMAIN}/fullchain.pem" >/dev/null 2>&1; then
  echo "Chưa có chứng chỉ SSL -> cấp chứng chỉ tạm để Nginx khởi động và xác thực ACME..."
  $DC run --rm --entrypoint "sh -c" certbot "
    mkdir -p /etc/letsencrypt/live/${DOMAIN} &&
    openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
      -keyout /etc/letsencrypt/live/${DOMAIN}/privkey.pem \
      -out /etc/letsencrypt/live/${DOMAIN}/fullchain.pem \
      -subj '/CN=${DOMAIN}'
  "

  echo "Build và khởi động toàn bộ dịch vụ..."
  $DC up -d --build postgres redis backend web nginx

  echo "Xoá chứng chỉ tạm và xin chứng chỉ Let's Encrypt thật..."
  $DC run --rm --entrypoint "sh -c" certbot "rm -rf /etc/letsencrypt/live/${DOMAIN} /etc/letsencrypt/archive/${DOMAIN} /etc/letsencrypt/renewal/${DOMAIN}.conf"

  STAGING_ARG=""
  [ "$STAGING" -eq 1 ] && STAGING_ARG="--staging"

  $DC run --rm --entrypoint "certbot" certbot certonly \
    --webroot -w /var/www/certbot \
    $STAGING_ARG \
    --email "$EMAIL" \
    --agree-tos --no-eff-email --force-renewal \
    -d "$DOMAIN"

  echo "Reload Nginx với chứng chỉ Let's Encrypt..."
  $DC exec nginx nginx -s reload
else
  echo "Đã có chứng chỉ SSL cho ${DOMAIN} -> build và khởi động dịch vụ..."
  $DC up -d --build
fi

# Khởi động certbot renew loop và backup cron container
$DC up -d certbot backup

echo "== 5. Chạy Prisma migrate (và seed nếu có --seed) =="
$DC exec -T backend npx prisma migrate deploy
if [ "$RUN_SEED" -eq 1 ]; then
  echo "Đang chạy seed dữ liệu mẫu..."
  $DC exec -T backend npx prisma db seed || echo "⚠️  Lệnh seed chưa được định nghĩa hoặc đã chạy trước đó."
fi

echo "== 6. Cài cron kiểm tra gia hạn SSL & sao lưu dự phòng trên host =="
CRON_FILE="/etc/cron.d/mseller-cloud"
cat > "$CRON_FILE" <<EOF
# Gia hạn SSL Let's Encrypt mỗi ngày lúc 03:30 và reload Nginx
30 3 * * * root cd $(pwd) && docker compose -f docker-compose.prod.yml run --rm certbot renew --webroot -w /var/www/certbot --quiet && docker compose -f docker-compose.prod.yml exec -T nginx nginx -s reload >> /var/log/mseller-certbot.log 2>&1
EOF
chmod 644 "$CRON_FILE"

echo "== 7. Kiểm tra sức khoẻ hệ thống =="
OK=0
for i in $(seq 1 40); do
  if curl -fsS "https://${DOMAIN}/api/v1/health" >/dev/null 2>&1; then
    OK=1
    break
  fi
  sleep 3
done

if [ "$OK" -eq 1 ]; then
  echo "✅ Triển khai Cloud Quan Thit POS hoàn tất!"
  echo "   Web POS / Quản trị : https://${DOMAIN}"
  echo "   API Health         : https://${DOMAIN}/api/v1/health"
  echo "   Webhook SePay      : https://${DOMAIN}/api/v1/webhooks/sepay"
  echo "   Webhook Casso      : https://${DOMAIN}/api/v1/webhooks/casso"
  echo "   Webhook PayOS      : https://${DOMAIN}/api/v1/webhooks/payos"
  echo "   Sao lưu tự động    : $(pwd)/backups"
else
  echo "⚠️  Backend chưa phản hồi qua https://${DOMAIN}/api/v1/health."
  echo "   Kiểm tra log: $DC logs -f backend nginx"
fi
