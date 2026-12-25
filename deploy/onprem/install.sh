#!/usr/bin/env bash
# Cài đặt Quan Thit POS on-prem trên Linux (Ubuntu/Debian/Raspberry Pi OS 64-bit).
# Dùng: sudo ./install.sh
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" -eq 0 ] || { echo "Vui lòng chạy với sudo"; exit 1; }

echo "== 1. Cài Docker (nếu chưa có) =="
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
fi
docker compose version >/dev/null || { echo "Thiếu docker compose plugin"; exit 1; }

echo "== 2. Tạo file .env =="
if [ ! -f .env ]; then
  cp ../.env.example .env
  rand() { openssl rand -hex 32; }
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 16)/" .env
  sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(rand)/" .env
  sed -i "s/^JWT_REFRESH_SECRET=.*/JWT_REFRESH_SECRET=$(rand)/" .env
  sed -i "s/^DEPLOY_MODE=.*/DEPLOY_MODE=onprem/" .env
  echo "Đã tạo .env với mật khẩu ngẫu nhiên."
fi

echo "== 3. Chứng chỉ tự ký =="
LAN_IP="$(hostname -I | awk '{print $1}')"
sh ./gen-cert.sh "$LAN_IP"
sed -i "s#^CORS_ORIGINS=.*#CORS_ORIGINS=https://mseller.local,https://${LAN_IP},https://localhost#" .env

echo "== 4. mDNS (avahi) =="
if command -v apt-get >/dev/null 2>&1; then
  apt-get install -y avahi-daemon >/dev/null || true
  mkdir -p /etc/avahi/services
  cp mseller.avahi.service /etc/avahi/services/mseller.service
  systemctl restart avahi-daemon || true
  echo "Gợi ý: đặt hostname 'mseller' (hostnamectl set-hostname mseller) để dùng https://mseller.local"
fi

echo "== 5. Khởi động =="
mkdir -p backups
docker compose -f docker-compose.onprem.yml up -d --build

echo "== 6. Mở tường lửa (nếu có ufw) =="
if command -v ufw >/dev/null 2>&1; then ufw allow 80/tcp; ufw allow 443/tcp; fi

echo "Đang chờ backend sẵn sàng..."
for i in $(seq 1 60); do
  if curl -fsk https://127.0.0.1/api/v1/health >/dev/null; then OK=1; break; fi
  sleep 3
done
if [ "${OK:-0}" = 1 ]; then
  echo "✅ Cài đặt Quan Thit POS xong! Truy cập: https://${LAN_IP}  hoặc  https://mseller.local"
  echo "Sao lưu tự động lưu tại: $(pwd)/backups"
else
  echo "⚠️  Backend chưa phản hồi. Xem log: docker compose -f docker-compose.onprem.yml logs backend"
fi
