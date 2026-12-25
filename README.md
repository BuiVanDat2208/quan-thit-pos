# Quan Thit — Hệ thống Quản lý Bán hàng POS Đa nền tảng

**Quan Thit** (*Bán nhanh — Thu chuẩn — Quản gọn*) là hệ thống POS & Quản lý bán hàng hoàn chỉnh (clone đầy đủ tính năng `vn.apos.mseller`) dành cho quán ăn, nhà hàng, quán thịt nướng, cà phê, F&B, tạp hóa và chuỗi bán lẻ đa chi nhánh tại Việt Nam. Hỗ trợ đầy đủ **Web POS**, **Mobile App (Android/iOS)**, **Sơ đồ bàn (chuyển/gộp/tách bàn)**, **Topping & Món tính giờ**, thanh toán **VietQR Động/Tĩnh MB Bank**, **Loa báo tiền "Loa Heo Vàng"**, **Hóa đơn điện tử Nghị định 70**, hoạt động **Offline-first**, và triển khai linh hoạt **On-Premise (LAN)** hoặc **Cloud (VPS)**.

---

## Tính năng nổi bật

| Nhóm tính năng | Chi tiết |
| :--- | :--- |
| **Bán hàng POS đa nền tảng** | Web POS (React + Vite) & Mobile App (Flutter Android/iOS, package `vn.quanthit.pos`), thao tác bán nhanh 1 chạm, in phiếu bếp & hóa đơn nhiệt (trình duyệt & Bluetooth ESC/POS) |
| **Sơ đồ bàn & Chuyển / Gộp / Tách bàn** | Quản lý phòng/bàn theo khu vực (Tầng 1, Sân vườn, Phòng VIP...), theo dõi bàn trống/đang phục vụ, hỗ trợ **Chuyển bàn**, **Gộp bàn**, **Tách bàn / Tách đơn** linh hoạt ngay tại quầy |
| **Topping & Món tính giờ** | Gắn tùy chọn Topping/Ghi chú bếp theo từng món (độ chín, thêm thịt, sốt chấm, đá/đường...) và hỗ trợ **Món tính giờ** tự động cộng tiền theo phút/giờ (phòng VIP, bida, karaoke, dịch vụ) |
| **Quét mã vạch tốc độ cao** | Quét mã vạch sản phẩm bằng Camera điện thoại (Mobile) hoặc máy quét mã vạch USB/Bluetooth (Web POS) để lên đơn tức thì |
| **VietQR Động/Tĩnh MB Bank** | Sinh mã **VietQR Động** (EMVCo NAPAS 247, CRC16, điền sẵn số tiền & nội dung `MS<orderCode>`) và **VietQR Tĩnh** ưu tiên chuẩn **MB Bank (`970422`)** cùng các ngân hàng VN; tích hợp Webhook **SePay / Casso / PayOS** đối soát gạch nợ tự động |
| **Loa báo tiền "Loa Heo Vàng"** | Realtime qua Socket.IO (`/realtime`), tự động phát chuông và đọc to số tiền nhận được bằng tiếng Việt (`Web Speech API` trên Web, `flutter_tts` + `FCM` chạy nền khi tắt màn hình trên Mobile) |
| **Hóa đơn điện tử Nghị định 70** | Hỗ trợ xuất và quản lý **Hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 70 (NĐ70/2025/NĐ-CP)**, lưu thông tin người mua/MST và đồng bộ trạng thái phát hành hóa đơn |
| **Đa chi nhánh & Phân quyền** | Kiến trúc Multi-tenant & Đa chi nhánh (`X-Store-Id`), phân quyền chặt chẽ giữa **Chủ cửa hàng (`OWNER`)**, **Quản lý (`MANAGER`)** và **Nhân viên/Thu ngân (`CASHIER`)** |
| **Offline-First & Đồng bộ** | Bán hàng liên tục ngay cả khi mất mạng (IndexedDB trên Web, SQLite `sqflite` trên Mobile), tự động đồng bộ idempotent theo `clientId` UUID khi có mạng trở lại |
| **Kho, Công nợ, Ca & Báo cáo** | Quản lý tồn kho theo chi nhánh, nhập hàng NCC, chuyển kho, mở/đóng ca kiểm két, công nợ KH/NCC, báo cáo doanh thu, lợi nhuận và mặt hàng bán chạy theo thời gian thực |
| **Triển khai On-Prem & Cloud** | Chạy cục bộ tại cửa hàng (On-Premise LAN với HTTPS tự ký + mDNS + backup tự động) hoặc Cloud VPS (Docker + Nginx + Let's Encrypt SSL / Systemd) |

---

## Cấu trúc thư mục

```text
.
├── backend/                               # NestJS 10 + Prisma + PostgreSQL 16 + Redis 7 + Socket.IO
├── web/                                   # React 18 + Vite + TypeScript + TailwindCSS (Quan Thit Web POS)
├── mobile/                                # Flutter 3 (Android + iOS, vn.quanthit.pos), offline-first sqflite, TTS, in Bluetooth
├── deploy/
│   ├── docker/                            # Dockerfile tối ưu cho backend và web
│   ├── nginx/                             # Cấu hình reverse proxy dùng chung (API + Socket.IO)
│   ├── onprem/                            # Docker Compose LAN, chứng chỉ tự ký, mDNS, script cài Windows/Linux
│   ├── cloud/                             # Docker Compose Production, Let's Encrypt Certbot, deploy.sh, Systemd
│   └── scripts/                           # Script sao lưu (backup) và khôi phục (restore) PostgreSQL
├── docs/                                  # Tài liệu kiến trúc, API, cài đặt, VietQR, Loa Heo Vàng, HDSD
└── .github/workflows/
    ├── ci.yml                             # GitHub Actions CI (Quan Thit Backend, Web, Flutter analyze)
    └── build-android-apk.yml              # Tự động build & xuất artifact QuanThit-POS-Android.apk
```

---

## Khởi chạy nhanh (Quick Start)

### 1. Chạy phát triển cục bộ (Local Dev)
```bash
# 1. Sao chép cấu hình môi trường
cp deploy/.env.example deploy/.env

# 2. Khởi chạy toàn bộ stack (PostgreSQL, Redis, Backend, Web, Nginx)
cd deploy
docker compose up -d --build

# Kiểm tra hệ thống
curl http://localhost/api/v1/health
```
Truy cập **Quan Thit Web POS** tại: `http://localhost`

### 2. Triển khai On-Premise (Mạng LAN cửa hàng)
- **Windows 10/11 (PowerShell Administrator):**
  ```powershell
  cd deploy\onprem
  Set-ExecutionPolicy -Scope Process Bypass
  .\install-windows.ps1
  ```
- **Linux / Ubuntu / Raspberry Pi:**
  ```bash
  cd deploy/onprem
  sudo chmod +x install.sh gen-cert.sh
  sudo ./install.sh
  ```
Xem chi tiết: [docs/INSTALL-ONPREM.md](docs/INSTALL-ONPREM.md)

### 3. Triển khai Cloud / VPS (Ubuntu + SSL Let's Encrypt)
```bash
cd deploy/cloud
sudo chmod +x deploy.sh
sudo ./deploy.sh --domain pos.quanthit.vn --email admin@quanthit.vn --seed
```
Xem chi tiết: [docs/INSTALL-CLOUD.md](docs/INSTALL-CLOUD.md)

### 4. Tải & Build Ứng dụng Android (`QuanThit-POS-Android.apk`)
- **Tự động qua GitHub Actions:** Vào tab **Actions → Build Android APK (Quan Thit POS)** và tải artifact `QuanThit-POS-Android-APK` chứa file cài đặt `QuanThit-POS-Android.apk`.
- **Build cục bộ:** Xem hướng dẫn chi tiết tại [docs/MOBILE-BUILD.md](docs/MOBILE-BUILD.md).

---

## Tài liệu chi tiết

| Tài liệu | Nội dung |
| :--- | :--- |
| [docs/CONTRACT.md](docs/CONTRACT.md) | Hợp đồng kỹ thuật chung (nguồn sự thật cho Backend, Web, Mobile, DevOps) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc hệ thống Quan Thit, Multi-tenant, VietQR Realtime & Offline Sync |
| [docs/API.md](docs/API.md) | Đặc tả toàn bộ REST API `/api/v1`, ví dụ JSON/curl và sự kiện Socket.IO |
| [docs/INSTALL-ONPREM.md](docs/INSTALL-ONPREM.md) | Hướng dẫn cài đặt On-Premise tại cửa hàng (Windows/Linux LAN, mDNS, Backup, Cloudflare Tunnel) |
| [docs/INSTALL-CLOUD.md](docs/INSTALL-CLOUD.md) | Hướng dẫn cài đặt lên Ubuntu VPS (Docker + Let's Encrypt SSL và tùy chọn Systemd) |
| [docs/VIETQR-BANK-WEBHOOK.md](docs/VIETQR-BANK-WEBHOOK.md) | Hướng dẫn VietQR Động/Tĩnh MB Bank, tích hợp SePay/Casso/PayOS & lệnh `curl` kiểm thử |
| [docs/LOA-BAO-TIEN.md](docs/LOA-BAO-TIEN.md) | Hướng dẫn cấu hình Loa báo tiền **"Loa Heo Vàng"** trên Web, Android, iOS, FCM & loa Bluetooth |
| [docs/MOBILE-BUILD.md](docs/MOBILE-BUILD.md) | Hướng dẫn build ứng dụng Flutter **Quan Thit** (`vn.quanthit.pos`, `QuanThit-POS-Android.apk` & iOS TestFlight) |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | Hướng dẫn sử dụng Quan Thit (Sơ đồ bàn, Chuyển/Gộp/Tách bàn, Hóa đơn điện tử NĐ70, POS) |
