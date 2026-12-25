# Hướng dẫn Triển khai Cloud / VPS (Production)

Tài liệu này hướng dẫn triển khai **Quan Thit POS** lên máy chủ đám mây (Ubuntu 22.04 / 24.04 LTS trên DigitalOcean, AWS EC2, GCP Compute Engine, Vultr, Viettel IDC, FPT Cloud...) với chứng chỉ SSL Let's Encrypt tự động gia hạn.

Hỗ trợ 2 phương án:
- **Phương án A (Khuyến nghị):** Docker Compose + Nginx + Certbot + Backup tự động.
- **Phương án B (Không dùng Docker):** Node.js + PostgreSQL + Redis + Systemd + Nginx trực tiếp trên VPS.

---

## 1. Chuẩn bị trước khi cài đặt

1. **Máy chủ VPS:** Ubuntu 22.04 / 24.04 LTS (tối thiểu 2 vCPU, 2 GB RAM, 20 GB SSD).
2. **Tên miền (Domain):** Tạo bản ghi DNS **A** trỏ tên miền (ví dụ `pos.example.com`) về địa chỉ IPv4 công cộng của VPS.
3. Kiểm tra DNS đã cập nhật:
   ```bash
   dig +short pos.example.com
   ```

---

## 2. Phương án A: Triển khai bằng Docker (Khuyến nghị)

### Bước 1: Clone mã nguồn lên VPS
```bash
sudo mkdir -p /opt/mseller
sudo chown -R $USER:$USER /opt/mseller
git clone <URL_REPO_CUA_BAN> /opt/mseller
cd /opt/mseller/deploy/cloud
```

### Bước 2: Chạy script triển khai tự động `deploy.sh`
```bash
sudo chmod +x deploy.sh
sudo ./deploy.sh --domain pos.example.com --email admin@example.com --seed
```

Các tùy chọn của `deploy.sh`:
- `--domain <ten-mien>`: Tên miền chính (bắt buộc).
- `--email <email>`: Email nhận thông báo gia hạn SSL Let's Encrypt (bắt buộc).
- `--seed`: Chạy seed dữ liệu mẫu (tùy chọn, chỉ nên dùng lần đầu nếu muốn có dữ liệu demo).
- `--staging`: Dùng chứng chỉ thử nghiệm của Let's Encrypt để tránh vượt giới hạn rate-limit khi test.

Script `deploy.sh` sẽ tự động:
1. Cài Docker Engine & Docker Compose plugin.
2. Sinh file `deploy/cloud/.env` với `POSTGRES_PASSWORD`, `JWT_SECRET`, `JWT_REFRESH_SECRET` ngẫu nhiên và `DEPLOY_MODE=cloud`.
3. Bật tường lửa UFW và chỉ mở cổng `22` (SSH), `80` (HTTP), `443` (HTTPS).
4. Khởi tạo chứng chỉ SSL Let's Encrypt và bật tự động gia hạn (container `certbot` + cron `/etc/cron.d/mseller-cloud`).
5. Build và khởi động `postgres`, `redis`, `backend`, `web`, `nginx`, `certbot`, `backup`.
6. Chạy `npx prisma migrate deploy` để khởi tạo schema cơ sở dữ liệu.

### Bước 3: Cấu hình khóa Webhook ngân hàng & FCM (nếu dùng)
Mở file `deploy/cloud/.env` và điền thông tin cổng thanh toán:
```bash
nano /opt/mseller/deploy/cloud/.env
```
Các biến cần lưu ý:
```env
SEPAY_API_KEY=your_sepay_api_key
CASSO_SECURE_TOKEN=your_casso_secure_token
PAYOS_CLIENT_ID=your_payos_client_id
PAYOS_API_KEY=your_payos_api_key
PAYOS_CHECKSUM_KEY=your_payos_checksum_key
FCM_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'
```
Áp dụng cấu hình mới:
```bash
cd /opt/mseller/deploy/cloud
docker compose -f docker-compose.prod.yml up -d backend
```

### Bước 4: Kiểm tra hoạt động
```bash
curl -s https://pos.example.com/api/v1/health
```

---

## 3. Vận hành, Sao lưu & Cập nhật (Docker)

### Xem log & trạng thái
```bash
cd /opt/mseller/deploy/cloud
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f backend nginx
```

### Cập nhật phiên bản mới (Zero-stress update)
```bash
cd /opt/mseller
git pull origin main
cd deploy/cloud
# Sao lưu trước khi nâng cấp
docker compose -f docker-compose.prod.yml exec backup /bin/sh /scripts/backup.sh
# Build và khởi động lại (container backend tự chạy prisma migrate deploy khi start)
docker compose -f docker-compose.prod.yml up -d --build
```

### Khôi phục dữ liệu từ bản sao lưu
Các bản sao lưu tự động lúc 02:00 hằng ngày nằm tại `/opt/mseller/deploy/cloud/backups/`:
```bash
cd /opt/mseller/deploy/cloud
../scripts/restore.sh ./backups/mseller_20260501_020000.dump --docker docker-compose.prod.yml
```

> **Khuyến nghị bảo vệ dữ liệu:** Dùng `rclone` hoặc `aws s3 sync` để đồng bộ thư mục `/opt/mseller/deploy/cloud/backups/` sang kho lưu trữ đám mây (S3 / Cloudflare R2 / Google Cloud Storage) mỗi ngày.

---

## 4. Phương án B: Triển khai bằng Systemd (Không dùng Docker)

Phù hợp với VPS cấu hình thấp hoặc hệ thống đã có sẵn PostgreSQL, Redis và Nginx trên host.

### Bước 1: Cài đặt môi trường trên Ubuntu
```bash
sudo apt update
sudo apt install -y curl git nginx certbot python3-certbot-nginx postgresql-16 redis-server
# Cài Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

### Bước 2: Tạo user hệ thống và cơ sở dữ liệu
```bash
sudo useradd -r -m -s /bin/bash mseller
sudo -u postgres psql -c "CREATE USER mseller WITH PASSWORD 'doi_mat_khau_manh';"
sudo -u postgres psql -c "CREATE DATABASE mseller OWNER mseller;"
```

### Bước 3: Build Backend và Web
```bash
sudo git clone <URL_REPO_CUA_BAN> /opt/mseller
sudo chown -R mseller:mseller /opt/mseller

# Build Backend
cd /opt/mseller/backend
cp .env.example .env   # Sửa DATABASE_URL, REDIS_URL, JWT_SECRET, DEPLOY_MODE=cloud
sudo -u mseller npm ci
sudo -u mseller npx prisma generate
sudo -u mseller npm run build

# Build Web POS
cd /opt/mseller/web
sudo -u mseller npm ci
sudo -u mseller env VITE_API_URL=/api/v1 VITE_SOCKET_URL=/ npm run build
```

### Bước 4: Cài Systemd service cho Backend
```bash
sudo cp /opt/mseller/deploy/cloud/systemd/mseller-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mseller-backend
sudo systemctl status mseller-backend
```

### Bước 5: Cấu hình Nginx & SSL Let's Encrypt
```bash
sudo cp /opt/mseller/deploy/cloud/systemd/nginx-mseller.conf /etc/nginx/sites-available/mseller
sudo sed -i 's/pos.example.com/TEN_MIEN_CUA_BAN/g' /etc/nginx/sites-available/mseller
sudo ln -sf /etc/nginx/sites-available/mseller /etc/nginx/sites-enabled/mseller
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# Cấp chứng chỉ SSL Let's Encrypt
sudo certbot --nginx -d TEN_MIEN_CUA_BAN
```

### Xem log Systemd
```bash
sudo journalctl -u mseller-backend -f
```
