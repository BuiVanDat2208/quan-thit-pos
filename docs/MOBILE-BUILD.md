# Hướng dẫn Build Ứng dụng Mobile Quan Thit POS (Flutter Android & iOS)

Ứng dụng di động **Quan Thit POS** (package/bundle ID chuẩn `vn.quanthit.pos`, artifact phát hành `QuanThit-POS-Android.apk`) nằm trong thư mục `mobile/`, xây dựng bằng **Flutter 3** (Riverpod, Dio, SQLite `sqflite` offline-first, Sơ đồ bàn & Chuyển/Gộp/Tách bàn, Topping & Món tính giờ, quét mã vạch camera, in hóa đơn nhiệt Bluetooth ESC/POS, Hóa đơn điện tử NĐ70 và Loa báo tiền **"Loa Heo Vàng"** qua `flutter_tts` + FCM).

---

## 1. Yêu cầu môi trường phát triển

- **Flutter SDK:** `>= 3.22.0` (khuyến nghị `3.24.5`, Dart `>= 3.4.0 < 4.0.0`). Kiểm tra bằng `flutter doctor`.
- **Android:** Android Studio + Android SDK (API 34+) + JDK 17.
- **iOS (chỉ trên macOS):** Xcode 15+, CocoaPods (`sudo gem install cocoapods`) và tài khoản Apple Developer.

---

## 2. Build tự động bằng GitHub Actions (Nhanh nhất)

Repository đã cấu hình sẵn workflow [`.github/workflows/build-android-apk.yml`](../.github/workflows/build-android-apk.yml) (**Build Android APK (Quan Thit POS)**):
1. Vào tab **Actions** trên GitHub → chọn **Build Android APK (Quan Thit POS)** → nhấn **Run workflow** (hoặc push thay đổi trong `mobile/**`).
2. Workflow tự động chạy `flutter create --org vn.quanthit --project-name quan_thit --platforms=android .`, cài gói và build bản Release APK.
3. Sau khi hoàn tất, tải xuống artifact **`QuanThit-POS-Android-APK`** chứa file **`QuanThit-POS-Android.apk`** để cài trực tiếp lên điện thoại / máy POS Android.

---

## 3. Khởi tạo thư mục nền tảng cục bộ (`android/` và `ios/`)

Thư mục `mobile/` chứa mã nguồn Dart (`lib/`) và `pubspec.yaml` gọn nhẹ. Để sinh khung dự án Android/iOS chuẩn trên máy phát triển:

```bash
cd mobile
flutter create --org vn.quanthit --project-name quan_thit --platforms=android,ios .
flutter pub get
```

> Lệnh `flutter create` sẽ **không ghi đè** mã nguồn trong `lib/` và `pubspec.yaml`, chỉ tạo các thư mục `android/`, `ios/` còn thiếu. Khi phát hành lên store, đặt `applicationId` (Android) và **Bundle Identifier** (iOS) là **`vn.quanthit.pos`**.

### Cấu hình quyền tối thiểu cần thêm sau khi `flutter create`
- **Android (`android/app/src/main/AndroidManifest.xml`):**
  ```xml
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.CAMERA" />
  <uses-permission android:name="android.permission.BLUETOOTH" />
  <uses-permission android:name="android.permission.BLUETOOTH_ADMIN" />
  <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
  <uses-permission android:name="android.permission.BLUETOOTH_SCAN" />
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
  ```
  Nếu dùng máy chủ On-Premise qua HTTP nội bộ (không khuyến nghị cho production), thêm `android:usesCleartextTraffic="true"` vào thẻ `<application>`.
- **iOS (`ios/Runner/Info.plist`):**
  - `NSCameraUsageDescription`: "Quét mã vạch sản phẩm tại quầy Quan Thit POS"
  - `NSBluetoothAlwaysUsageDescription`: "Kết nối máy in hóa đơn nhiệt Bluetooth và Loa Heo Vàng"
  - `NSLocalNetworkUsageDescription`: "Kết nối máy chủ Quan Thit POS trong mạng LAN cửa hàng"

---

## 4. Chạy thử nghiệm (Debug)

```bash
cd mobile
flutter analyze
flutter run
```

---

## 5. Trỏ ứng dụng về Máy chủ On-Premise (LAN) hoặc Cloud

Ứng dụng **Quan Thit** cho phép đổi **Server URL** ngay trên màn hình Đăng nhập / Cài đặt (lưu trong `SharedPreferences` qua `lib/core/settings.dart`), không cần build lại app mỗi khi đổi máy chủ:

| Mô hình triển khai | Định dạng Server URL nhập trong App |
| :--- | :--- |
| **Cloud / VPS** | `https://pos.quanthit.vn` |
| **On-Premise (LAN)** | `https://192.168.1.50` hoặc `https://mseller.local` |
| **Dev máy cá nhân (Android Emulator)** | `http://10.0.2.2:3000` |

> **Lưu ý SSL tự ký (On-Premise):** Với chứng chỉ tự ký cục bộ trên mạng LAN, hãy cài file `deploy/onprem/certs/mseller.crt` vào thiết bị (Android: *Cài đặt → Bảo mật → Cài đặt chứng chỉ CA*; iOS: *Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ*) để ứng dụng tin cậy HTTPS mà không cần tắt kiểm tra SSL.

---

## 6. Build phát hành Android (Signed APK & AAB)

### Bước 1: Tạo Keystore ký ứng dụng (chỉ làm 1 lần, lưu trữ cẩn thận)
```bash
keytool -genkey -v -keystore ~/quanthit-release.jks \
  -keyalg RSA -keysize 2048 -validity 10000 -alias quanthit
```

### Bước 2: Tạo file `mobile/android/key.properties` (KHÔNG commit lên Git)
```properties
storePassword=MAT_KHAU_STORE
keyPassword=MAT_KHAU_KEY
keyAlias=quanthit
storeFile=/duong/dan/toi/quanthit-release.jks
```
Cấu hình `signingConfigs.release` và `applicationId "vn.quanthit.pos"` trong `mobile/android/app/build.gradle` đọc từ `key.properties` theo tài liệu chính thức của Flutter.

### Bước 3: Build file cài đặt
- **Build APK cài trực tiếp (cho máy POS / gửi nội bộ):**
  ```bash
  flutter build apk --release --no-tree-shake-icons
  cp build/app/outputs/flutter-apk/app-release.apk build/app/outputs/flutter-apk/QuanThit-POS-Android.apk
  ```
  File đầu ra: `mobile/build/app/outputs/flutter-apk/QuanThit-POS-Android.apk`
  *(Hoặc dùng `--split-per-abi` để tối ưu dung lượng theo chip `arm64-v8a`.)*
- **Build App Bundle (.aab) đưa lên Google Play Store:**
  ```bash
  flutter build appbundle --release
  ```
  File đầu ra: `mobile/build/app/outputs/bundle/release/app-release.aab`

---

## 7. Build phát hành iOS (Archive & TestFlight)

Thực hiện trên máy **macOS** có Xcode:

```bash
cd mobile
flutter build ipa --release
```

Hoặc mở trực tiếp trong Xcode để ký chứng chỉ và upload:
1. Chạy `open ios/Runner.xcworkspace`.
2. Chọn target **Runner → Signing & Capabilities**, chọn **Team** Apple Developer và đặt **Bundle Identifier** là **`vn.quanthit.pos`**.
3. Trên menu Xcode chọn **Product → Archive**.
4. Khi hoàn tất, nhấn **Distribute App → App Store Connect → Upload** để phân phối qua **TestFlight** hoặc **App Store**.

---

## 8. Cấu hình Firebase (FCM Loa báo tiền "Loa Heo Vàng" chạy nền — Tùy chọn)

Nếu kích hoạt thông báo nền FCM cho **Loa Heo Vàng**:
- Đặt `google-services.json` (khớp package `vn.quanthit.pos`) vào `mobile/android/app/google-services.json`.
- Đặt `GoogleService-Info.plist` (khớp bundle ID `vn.quanthit.pos`) vào `mobile/ios/Runner/GoogleService-Info.plist`.
- Chạy `flutterfire configure` (nếu dùng FlutterFire CLI) để sinh `lib/firebase_options.dart`.
