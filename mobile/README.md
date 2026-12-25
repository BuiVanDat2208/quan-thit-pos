# Quan Thit – Phần mềm quản lý bán hàng POS (Flutter 3)

Ứng dụng bán hàng POS **Quan Thit** (*Bán nhanh – Thu chuẩn – Quản gọn*) dành cho Android & iOS (package `vn.quanthit.pos`), hỗ trợ toàn diện mô hình quán nướng BBQ, lẩu, nhà hàng F&B và bán lẻ:

- **Trang chủ Tổng quan**: theo dõi doanh thu hôm nay, số đơn hàng, bàn đang phục vụ, phân bổ Tiền mặt vs VietQR và lối tắt thao tác nhanh.
- **Sơ đồ Bàn / Phòng trực quan (16 bàn & phòng VIP)**: lọc theo khu vực (`Tất cả`, `Tầng 1`, `Tầng 2`, `Sân vườn`, `Phòng VIP`), hiển thị thời gian ngồi thực tế cho phòng VIP tính giờ (làm tròn 15/30/60 phút), hỗ trợ đầy đủ **Gọi thêm món**, **Gửi bếp / In phiếu bếp**, **In tạm tính**, **Chuyển bàn**, **Gộp bàn**, **Tách bàn / Chia bill**, **Thanh toán ngay** (hoạt động 100% offline SQLite và đồng bộ khi online).
- **Bán hàng POS F&B nâng cao**: tùy chọn món / toppings (`Ít cay`, `Cay vừa`, `Thêm rau +10k`, `Thêm bún +15k`, `Ít đá`), ghi chú bếp, món tính giờ, quét mã vạch (`mobile_scanner`), **Lưu bàn / Gửi bếp** hoặc **Thanh toán ngay**.
- **VietQR Động & Tĩnh + Loa Heo Vàng**: tạo mã **QR Động** (`QT<mã đơn>` kèm số tiền chính xác) và **QR Tĩnh** (MB Bank `970422` / `6522082003` / `BUI VAN DAT` chuẩn EMVCo NAPAS 247 offline), lắng nghe `payment.received` qua Socket.IO `/realtime` và đọc giọng nói tiếng Việt *"Ting! Nhận thành công ... đồng"* (`flutter_tts` `vi-VN`), kèm FCM background handler.
- **Hóa đơn điện tử & Chữ ký số (Nghị định 70)**: kết nối MobiFone, Cyber Lotus, XCyber, VNPT, Viettel; cấu hình MST, Ký hiệu, chữ ký số HSM, bật tự động phát hành và xuất hóa đơn điện tử 1 chạm cho đơn hàng.
- **Offline-first (SQLite `sqflite`) & On-Premises LAN / Cloud**: lưu cache sản phẩm, bàn/phòng, khách hàng, hóa đơn điện tử và hàng đợi đơn hàng offline theo `clientId` (UUID idempotent), tự đồng bộ `/sync/push` và `/sync/pull`.
- **In hóa đơn & phiếu bếp Bluetooth ESC/POS 58mm/80mm** (`print_bluetooth_thermal` + `esc_pos_utils_plus`).

## Yêu cầu môi trường
- Flutter SDK `>= 3.22.0` (Dart `>= 3.4.0`)
- Android Studio / Android SDK 35 (JDK 17)
- Xcode 15+ & CocoaPods (nếu build iOS)

## Các bước cài đặt & chạy

1. **Sinh các file nền tảng Android/iOS còn thiếu (không ghi đè cấu hình có sẵn):**
   ```bash
   cd mobile
   flutter create . --org vn.quanthit --project-name quan_thit
   ```
   > Lưu ý: Kiểm tra lại `android/app/src/main/AndroidManifest.xml`, `android/app/build.gradle`, và `ios/Runner/Info.plist` nếu `flutter create` tạo mới hoặc ghi đè file mẫu.

2. **Cài đặt thư viện Dart:**
   ```bash
   flutter pub get
   ```

3. **Cấu hình Firebase Cloud Messaging (tùy chọn — dùng cho Loa Heo Vàng khi chạy nền):**
   - Tạo dự án trên Firebase Console, thêm ứng dụng Android (`vn.quanthit.pos`) và iOS (`vn.quanthit.pos`).
   - Đặt file `google-services.json` vào `mobile/android/app/google-services.json`, sau đó bỏ comment dòng `id "com.google.gms.google-services"` trong `mobile/android/app/build.gradle`.
   - Đặt file `GoogleService-Info.plist` vào `mobile/ios/Runner/GoogleService-Info.plist`.
   - Nếu chạy nội bộ On-Premises hoặc chế độ Độc lập Offline, ứng dụng vẫn khởi chạy đầy đủ tính năng.

4. **Chạy chế độ phát triển:**
   ```bash
   flutter run
   ```

5. **Build bản phát hành:**
   - **Android APK / AAB:**
     ```bash
     flutter build apk --release
     # hoặc
     flutter build appbundle --release
     ```
   - **iOS IPA (trên macOS):**
     ```bash
     cd ios && pod install && cd ..
     flutter build ipa --release
     ```
