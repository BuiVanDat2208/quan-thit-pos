# Hướng dẫn Cài đặt On-Premise (Mạng LAN Cửa hàng)

Chế độ **On-Premise** cho phép bạn chạy toàn bộ hệ thống **Quan Thit POS** ngay trên một máy tính tại quầy thu ngân (Windows 10/11, Ubuntu/Debian Linux hoặc Raspberry Pi 4/5 64-bit). Dữ liệu nằm hoàn toàn tại cửa hàng, tốc độ phản hồi cực nhanh qua Wi-Fi/LAN và vẫn bán hàng bình thường khi đứt mạng Internet.

---

## 1. Yêu cầu phần cứng & phần mềm

| Thành phần | Tối thiểu | Khuyến nghị |
| :--- | :--- | :--- |
| **CPU** | 2 nhân (x86_64 hoặc ARM64) | 4 nhân |
| **RAM** | 2 GB | 4 GB trở lên |
| **Ổ cứng trống** | 10 GB | 20 GB SSD |
| **Hệ điều hành** | Windows 10/11 64-bit hoặc Ubuntu 22.04+ / Debian 12 | Ubuntu 24.04 LTS hoặc Windows 11 Pro |
| **Phần mềm** | Docker Engine + Docker Compose v2 (hoặc Docker Desktop trên Windows) | Tự động cài bởi script |

---

## 2. Cài đặt trên Windows 10/11

### Bước 1: Tải mã nguồn
Tải hoặc clone repository về máy (ví dụ: `C:\mseller`).

### Bước 2: Chạy script cài đặt tự động
Mở **PowerShell** với quyền **Run as Administrator**, sau đó chạy:

```powershell
cd C:\mseller\deploy\onprem
Set-ExecutionPolicy -Scope Process Bypass
.\install-windows.ps1
```

Script `install-windows.ps1` sẽ tự động thực hiện:
1. Kiểm tra và cài đặt **Docker Desktop** (qua `winget` nếu chưa có).
2. Tạo file `deploy/onprem/.env` với mật khẩu PostgreSQL và khóa JWT ngẫu nhiên an toàn.
3. Tạo chứng chỉ HTTPS tự ký (`deploy/onprem/certs/mseller.crt` và `mseller.key`) kèm địa chỉ IP LAN hiện tại và tên miền `mseller.local`.
4. Build và khởi chạy toàn bộ container (`postgres`, `redis`, `backend`, `web`, `nginx`, `backup`).
5. Mở cổng tường lửa Windows Firewall `80` và `443` cho mạng Private/Domain.
6. Tạo lịch sao lưu dự phòng trên Windows Task Scheduler (ngoài cron sao lưu 02:00 hằng ngày trong container `backup`).

### Bước 3: Truy cập hệ thống
Sau khi thấy thông báo `✅ Cài đặt xong!`, mở trình duyệt và truy cập:
- Trên chính máy cài đặt: `https://localhost`
- Trên máy tính bảng / điện thoại cùng Wi-Fi: `https://<IP-LAN>` (ví dụ `https://192.168.1.50`) hoặc `https://mseller.local`.

> **Lưu ý về chứng chỉ tự ký:** Lần đầu mở trình duyệt sẽ hiện cảnh báo bảo mật do chứng chỉ tự ký cục bộ. Nhấn **Nâng cao (Advanced)** → **Tiếp tục truy cập (Proceed)**. Để bỏ cảnh báo vĩnh viễn trên máy quầy, hãy cài file `deploy/onprem/certs/mseller.crt` vào **Trusted Root Certification Authorities** của Windows/iOS/Android.

---

## 3. Cài đặt trên Linux (Ubuntu / Debian / Raspberry Pi OS 64-bit)

```bash
cd /opt/mseller/deploy/onprem
sudo chmod +x install.sh gen-cert.sh
sudo ./install.sh
```

Script `install.sh` tự động:
1. Cài Docker Engine + Docker Compose plugin.
2. Sinh file `.env` bảo mật với `DEPLOY_MODE=onprem`.
3. Tạo chứng chỉ SSL tự ký cho IP LAN hiện tại và `mseller.local`.
4. Cài dịch vụ mDNS (`avahi-daemon`) và cấu hình `mseller.avahi.service` để các thiết bị trong LAN tìm thấy máy chủ qua `https://mseller.local`.
5. Khởi chạy Docker Compose và mở cổng `80`, `443` trên UFW.

### Đặt hostname cố định `mseller.local` (Khuyến nghị)
```bash
sudo hostnamectl set-hostname mseller
sudo systemctl restart avahi-daemon
```
Lúc này mọi máy tính, iPad, iPhone trong cùng mạng Wi-Fi có thể truy cập `https://mseller.local` mà không cần nhớ địa chỉ IP.

---

## 4. Đặt IP tĩnh trong mạng LAN

Để địa chỉ IP của máy chủ không bị thay đổi khi khởi động lại Router Wi-Fi:
1. Đăng nhập trang quản trị Router (thường là `192.168.1.1` hoặc `192.168.0.1`).
2. Vào mục **DHCP → Address Reservation (Gán IP tĩnh theo MAC)**.
3. Gán cố định địa chỉ MAC của máy chủ POS vào một IP (ví dụ `192.168.1.50`).
4. Nếu IP thay đổi sau khi cài, chạy lại script tạo chứng chỉ và khởi động lại Nginx:
   - Linux: `cd deploy/onprem && sh ./gen-cert.sh 192.168.1.50 && docker compose -f docker-compose.onprem.yml restart nginx`
   - Windows: `cd deploy\onprem; .\gen-cert.ps1 -LanIp 192.168.1.50; docker compose -f docker-compose.onprem.yml restart nginx`

---

## 5. Sao lưu & Khôi phục dữ liệu (Backup & Restore)

### Sao lưu tự động
Container `backup` tự động chạy `pg_dump` mỗi ngày lúc **02:00 sáng** (cấu hình qua biến `BACKUP_CRON` trong `.env`), lưu file nén `.dump` vào thư mục `deploy/onprem/backups/` và tự xóa bản cũ hơn 14 ngày (`BACKUP_RETENTION_DAYS=14`).

### Sao lưu thủ công ngay lập tức
- **Linux:**
  ```bash
  cd deploy/onprem
  docker compose -f docker-compose.onprem.yml exec backup /bin/sh /scripts/backup.sh
  ```
- **Windows:**
  ```powershell
  cd deploy\scripts
  .\backup.ps1
  ```

### Khôi phục từ bản sao lưu
- **Linux:**
  ```bash
  cd deploy/onprem
  ../scripts/restore.sh ./backups/mseller_20260501_020000.dump --docker docker-compose.onprem.yml
  ```
- **Windows:**
  ```powershell
  cd deploy\scripts
  .\restore.ps1 -BackupFile ..\onprem\backups\mseller_20260501_020000.dump
  ```

> **Mẹo an toàn:** Nên đồng bộ thư mục `deploy/onprem/backups/` lên USB hoặc Google Drive để phòng trường hợp hỏng ổ cứng máy thu ngân.

---

## 6. Nhận Webhook VietQR tự động khi chạy On-Premise

Vì máy chủ On-Premise nằm trong mạng LAN nội bộ nên cổng thanh toán (SePay / Casso / PayOS) từ Internet không thể gọi trực tiếp vào IP `192.168.x.x`. Để bật tính năng **tự động xác nhận VietQR & Loa báo tiền**, bạn có 2 cách không cần mở port router:

### Cách 1: Dùng Cloudflare Tunnel (Miễn phí, ổn định — Khuyến nghị)
1. Cài `cloudflared` trên máy chủ POS (Windows/Linux).
2. Tạo Tunnel trên Cloudflare Zero Trust trỏ tên miền (ví dụ `webhook.cuahangcuaban.com`) về `http://localhost:80` (hoặc `https://localhost:443` với tùy chọn `noTLSVerify: true`).
3. Khai báo URL webhook trên SePay / Casso / PayOS:
   - `https://webhook.cuahangcuaban.com/api/v1/webhooks/sepay`
   - `https://webhook.cuahangcuaban.com/api/v1/webhooks/casso`
   - `https://webhook.cuahangcuaban.com/api/v1/webhooks/payos`

### Cách 2: Dùng ngrok (Nhanh cho thử nghiệm)
```bash
ngrok http https://localhost:443
```
Lấy URL `https://<random>.ngrok-free.app` và dán vào cấu hình webhook của nhà cung cấp.

---

## 7. Quản trị & Khắc phục sự cố

```bash
# Xem trạng thái các container
cd deploy/onprem
docker compose -f docker-compose.onprem.yml ps

# Xem log backend
docker compose -f docker-compose.onprem.yml logs -f backend

# Cập nhật phiên bản mới
git pull
docker compose -f docker-compose.onprem.yml up -d --build
```
