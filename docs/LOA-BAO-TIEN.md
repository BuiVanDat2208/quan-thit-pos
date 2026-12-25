# Hướng dẫn Tính năng Loa Báo Tiền "Loa Heo Vàng" (Quan Thit POS)

Tính năng **Loa báo tiền — "Loa Heo Vàng"** của **Quan Thit** giúp thu ngân và chủ quán nghe xác nhận ngay lập tức khi khách chuyển khoản VietQR (MB Bank và các ngân hàng NAPAS 247) thành công mà không cần mở ứng dụng ngân hàng hay chụp ảnh màn hình giao dịch.

---

## 1. Cách hoạt động tổng thể

1. Khi Webhook ngân hàng khớp đơn hàng (bàn trên Sơ đồ bàn hoặc đơn bán nhanh tại quầy), Backend tự động chuyển số tiền thành chữ tiếng Việt bằng hàm `numberToVietnameseWords` (ví dụ `155000` → `"Đã nhận một trăm năm mươi lăm nghìn đồng"`).
2. Backend phát đồng thời 2 kênh:
   - **Realtime Socket.IO (`/realtime`):** Gửi sự kiện `payment.received` (có sẵn trường `speechText`) đến tất cả thiết bị đang mở trong phòng `store:{storeId}`.
   - **Firebase Cloud Messaging (FCM):** Gửi Data Push đến các điện thoại Android/iOS (`vn.quanthit.pos`) đã đăng ký `speakerEnabled = true` để **Loa Heo Vàng đọc to ngay cả khi tắt màn hình hoặc chạy nền**.
3. Thiết bị phát tiếng chuông **"Ting-ting"** ngắn rồi đọc to `speechText`, đồng thời tự động đóng popup QR và sẵn sàng xuất **Hóa đơn điện tử NĐ70** nếu được bật.

---

## 2. Sử dụng "Loa Heo Vàng" trên Quan Thit Web POS (Máy tính / Tablet)

### Yêu cầu & Kích hoạt
- Trình duyệt khuyến nghị: **Google Chrome** hoặc **Microsoft Edge** (Microsoft Edge trên Windows có sẵn giọng đọc tiếng Việt tự nhiên *Microsoft HoaiMy / NamMinh Online*).
- Trên thanh tiêu đề của **Quan Thit Web POS**, nhấn bật biểu tượng **Loa Heo Vàng (Loa báo tiền: Bật)**.
- **Lưu ý quan trọng về chính sách Autoplay của trình duyệt:** Trình duyệt chặn tự phát âm thanh khi người dùng chưa tương tác. Hãy nhấn nút **"Thử loa"** một lần sau khi mở trình duyệt đầu ca để cấp quyền phát âm thanh cho cả ngày.

### Cài giọng tiếng Việt cho Windows (nếu máy chỉ đọc tiếng Anh)
1. Mở **Settings → Time & language → Speech** (hoặc **Language & region**).
2. Thêm gói ngôn ngữ **Vietnamese (Tiếng Việt)** kèm tính năng **Text-to-speech**.
3. Khởi động lại trình duyệt.
4. Nếu máy hoàn toàn không có giọng `vi-VN`, Quan Thit Web POS sẽ tự động phát âm thanh chuông báo fallback (`mp3`/Web Audio beep) kết hợp thông báo nổi trên màn hình.

---

## 3. Sử dụng "Loa Heo Vàng" trên Android & iOS (App Quan Thit `vn.quanthit.pos`)

Ứng dụng Mobile **Quan Thit** (cài từ `QuanThit-POS-Android.apk` trên Android hoặc TestFlight trên iOS) dùng thư viện `flutter_tts` cấu hình ngôn ngữ `vi-VN` kết hợp **FCM** cho chế độ chạy nền.

### Thiết lập trên Android
1. Đăng nhập ứng dụng **Quan Thit** → Vào **Cài đặt → Loa Heo Vàng (Loa báo tiền)** → Bật **Đọc thông báo nhận tiền**.
2. Cài đặt giọng tiếng Việt hệ thống:
   - Vào **Cài đặt Android → Quản lý chung / Hệ thống → Chuyển văn bản thành giọng nói (TTS)**.
   - Chọn công cụ **Dịch vụ giọng nói của Google (Speech Recognition and Synthesis from Google)**.
   - Nhấn biểu tượng bánh răng → **Cài đặt dữ liệu giọng nói → Tiếng Việt** → Tải gói giọng đọc.
3. **Tắt tối ưu pin để đọc được khi khóa màn hình:**
   - Vào **Cài đặt → Ứng dụng → Quan Thit → Pin (Battery)** → Chọn **Không hạn chế (Unrestricted)**.
   - Cho phép quyền **Thông báo (Notifications)**.

### Thiết lập trên iOS (iPhone / iPad)
1. Đảm bảo **không gạt nút tắt âm lượng (Silent switch)** ở cạnh bên máy.
2. Vào **Cài đặt → Trợ năng → Nội dung được đọc → Giọng nói → Tiếng Việt** → Tải giọng **Linh (Nâng cao)** để phát âm rõ ràng, tự nhiên.
3. Bật quyền **Thông báo (Notifications)** cho ứng dụng **Quan Thit**.

---

## 4. Cấu hình FCM cho thông báo chạy nền (Tùy chọn)

Nếu muốn điện thoại Android/iOS đọc **Loa Heo Vàng** ngay cả khi thu ngân tắt màn hình hoặc chuyển sang ứng dụng khác:
1. Tạo dự án trên [Firebase Console](https://console.firebase.google.com/).
2. Thêm ứng dụng Android với package **`vn.quanthit.pos`** (`google-services.json` đặt vào `mobile/android/app/`) và iOS với bundle ID **`vn.quanthit.pos`** (`GoogleService-Info.plist` đặt vào `mobile/ios/Runner/`).
3. Vào **Project Settings → Service Accounts → Generate new private key** để tải file JSON.
4. Dán nội dung file JSON (đã nén thành 1 dòng) vào biến `FCM_SERVICE_ACCOUNT_JSON` trong file `.env` của Backend rồi khởi động lại `backend`.

---

## 5. Kết nối Loa Bluetooth / Loa Để Bàn tại Quầy Thu Ngân

Để âm lượng lớn và rõ trong môi trường quán thịt nướng / quán ăn đông khách:
1. Bật loa Bluetooth (ví dụ JBL Go, Xiaomi Sound, loa để bàn mini hoặc loa báo tiền chuyên dụng) và ghép nối với máy tính POS hoặc điện thoại quầy.
2. Chỉnh âm lượng Media trên máy tính/điện thoại lên **80–100%**.
3. **Mẹo chống loa tự ngủ (Auto-sleep):** Một số loa Bluetooth giá rẻ tự ngắt sau 15–30 phút không có âm thanh. Nên chọn loa có nguồn cắm USB trực tiếp hoặc dùng dây **AUX 3.5mm** cắm vào máy tính quầy để hoạt động 24/7 không bị trễ 1–2 giây đầu câu.

---

## 6. Khắc phục sự cố thường gặp

| Vấn đề | Cách xử lý |
| :--- | :--- |
| Nhấn "Thử loa" không có tiếng trên Web | Kiểm tra tab trình duyệt có bị Mute không; kiểm tra thiết bị đầu ra âm thanh mặc định của Windows/macOS; tương tác click 1 lần vào trang trước. |
| Đọc sai giọng / đọc tiếng Anh | Cài gói giọng **Vietnamese (`vi-VN`)** trong hệ điều hành (xem mục 2 & 3). |
| App mở thì đọc, tắt màn hình không đọc | Chưa cấu hình `FCM_SERVICE_ACCOUNT_JSON` ở Backend, hoặc Android đang bật tiết kiệm pin chặn tiến trình nền của app **Quan Thit**. |
| Đọc lặp 2 lần cùng một giao dịch | Kiểm tra xem có mở đồng thời 2 tab Quan Thit Web POS trên cùng máy tính hay không; chỉ bật **Loa Heo Vàng** trên 1 thiết bị chính tại quầy. |
