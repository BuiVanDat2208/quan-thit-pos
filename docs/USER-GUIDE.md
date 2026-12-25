# Hướng dẫn Sử dụng Quan Thit POS (Dành cho Chủ quán & Nhân viên Thu ngân)

Tài liệu hướng dẫn từng bước vận hành hàng ngày trên **Quan Thit Web POS** và **Ứng dụng Mobile Quan Thit (`vn.quanthit.pos`)** theo triết lý **Bán nhanh — Thu chuẩn — Quản gọn**, dành cho Chủ cửa hàng (`OWNER`), Quản lý (`MANAGER`) và Nhân viên/Thu ngân (`CASHIER`).

---

## 1. Đăng nhập & Chọn chi nhánh

1. Mở trình duyệt truy cập địa chỉ **Quan Thit Web POS** (ví dụ `https://pos.quanthit.vn` hoặc địa chỉ LAN `https://mseller.local`), hoặc mở ứng dụng **Quan Thit** trên điện thoại (cài từ `QuanThit-POS-Android.apk` trên Android hoặc TestFlight trên iOS).
2. Nếu là lần đầu khởi tạo hệ thống, chọn **Đăng ký doanh nghiệp mới** để tạo tài khoản **Chủ quán (`OWNER`)** và chi nhánh đầu tiên.
3. Nhập **Email** và **Mật khẩu** → nhấn **Đăng nhập**.
4. Nếu cửa hàng có **Đa chi nhánh**, chọn chi nhánh làm việc ở góc trên màn hình để hệ thống tách biệt tồn kho, sơ đồ bàn, ca bán hàng và doanh thu.

---

## 2. Mở ca & Đóng ca bán hàng (Shift)

Để kiểm soát chính xác tiền mặt tại két cuối ngày:
1. **Đầu ca:** Vào mục **Ca bán hàng → Mở ca**, nhập số tiền mặt hiện có trong ngăn kéo (`Tiền đầu ca`, ví dụ `1.000.000 đ`) → nhấn **Xác nhận mở ca**.
2. **Trong ca:** Mọi đơn thanh toán tiền mặt, hoàn tiền, thu nợ tiền mặt đều được cộng/trừ tự động vào `Tiền lý thuyết`.
3. **Cuối ca:** Vào **Ca bán hàng → Đóng ca**, đếm tiền thực tế trong két và nhập vào ô `Tiền thực tế`. Hệ thống tự động đối chiếu chênh lệch thừa/thiếu và lưu lịch sử bàn giao ca.

---

## 3. Sơ đồ bàn & Chuyển / Gộp / Tách bàn

Dành cho mô hình quán ăn, quán thịt nướng, nhà hàng, quán nhậu, cà phê:
1. **Xem Sơ đồ bàn:** Vào tab **Sơ đồ bàn** và lọc theo khu vực (*Tầng 1, Tầng 2, Sân vườn, Phòng VIP...*). Màu sắc hiển thị trực quan trạng thái **Bàn trống**, **Đang phục vụ** (kèm tổng tạm tính và thời gian ngồi) hoặc **Chờ thanh toán**.
2. **Mở bàn & Gọi món:** Chạm vào bàn trống để chọn món, gửi phiếu xuống bếp/bar và lưu tạm đơn cho bàn.
3. **Chuyển bàn:** Khi khách đổi chỗ, mở bàn hiện tại → chọn **Chuyển bàn** → chọn bàn đích còn trống → xác nhận. Toàn bộ món đã gọi và thời gian tính giờ được chuyển sang bàn mới.
4. **Gộp bàn:** Khi nhiều bàn ngồi chung hoặc thanh toán cùng một hóa đơn, mở bàn chính → chọn **Gộp bàn** → chọn các bàn cần gộp → xác nhận để gom toàn bộ món vào một đơn duy nhất.
5. **Tách bàn / Tách đơn:** Khi khách muốn tách nhóm hoặc chia hóa đơn riêng, mở bàn hiện tại → chọn **Tách bàn** → chọn món và số lượng cần tách sang bàn mới (hoặc đơn mang về) → xác nhận.

---

## 4. Bán hàng tại quầy (POS), Topping, Món tính giờ & Quét mã vạch

1. Vào màn hình **Bán hàng (POS)** (bán mang về / bán lẻ) hoặc chọn trực tiếp từ một bàn trên **Sơ đồ bàn**.
2. **Thêm món / sản phẩm vào giỏ:**
   - **Quét mã vạch:** Dùng máy quét mã vạch USB/Bluetooth (trên Web POS) hoặc nhấn biểu tượng Camera (trên Mobile) để quét mã vạch tức thì.
   - **Tìm kiếm nhanh:** Gõ tên, mã SKU hoặc chọn theo danh mục món ăn/đồ uống.
3. **Topping & Ghi chú bếp:**
   - Chạm vào món trong giỏ để chọn **Topping** (thêm thịt, phô mai, sốt chấm, trân châu...) và nhập ghi chú (*ít cay, không hành, chín kỹ...*). Giá topping được cộng tự động vào dòng món.
4. **Món tính giờ:**
   - Với các dịch vụ tính theo thời gian (*Phòng VIP, Bida, Karaoke...*), nhấn **Bắt đầu tính giờ** khi khách vào và **Dừng tính giờ** khi thanh toán; hệ thống tự quy đổi phút/giờ thành tiền theo đơn giá đã cài đặt.
5. **Chọn phương thức thanh toán:**
   - **Tiền mặt (`CASH`):** Nhập tiền khách đưa → hệ thống tự tính tiền thừa trả khách → hoàn tất & in hóa đơn.
   - **Chuyển khoản VietQR (`VIETQR`):**
     - Hỗ trợ cả **VietQR Động** (tự điền đúng số tiền & nội dung `MS<mã đơn>`) và **VietQR Tĩnh** (tài khoản **MB Bank** hoặc ngân hàng NAPAS 247 mặc định).
     - Khách quét mã chuyển khoản → sau 1–3 giây hệ thống **tự động xác nhận Đã thanh toán**, đóng cửa sổ QR và **Loa báo tiền "Loa Heo Vàng" đọc to số tiền vừa nhận**.
     - *(Nếu chưa nối webhook tự động, thu ngân có thể bấm "Xác nhận thủ công" sau khi kiểm tra biến động số dư).*
   - **Thẻ (`CARD`):** Ghi nhận thanh toán qua máy quẹt thẻ POS ngân hàng.
   - **Ghi nợ (`DEBT`):** Yêu cầu chọn khách hàng; số tiền chưa trả sẽ tự cộng vào công nợ của khách.
6. **In phiếu bếp & Hóa đơn:** Nhấn **In hóa đơn** (in qua trình duyệt trên Web hoặc máy in nhiệt Bluetooth 58mm/80mm trên Mobile).

---

## 5. Hóa đơn điện tử Nghị định 70 (NĐ70)

Quan Thit hỗ trợ phát hành và quản lý **Hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 70 (NĐ70/2025/NĐ-CP)**:
1. **Cấu hình một lần (Chủ quán):** Vào **Cài đặt → Hóa đơn điện tử (NĐ70)**, khai báo thông tin hộ kinh doanh/doanh nghiệp (Mã số thuế, ký hiệu mẫu số/seri hóa đơn, thuế suất mặc định và kết nối nhà cung cấp hóa đơn điện tử).
2. **Xuất hóa đơn ngay khi thanh toán:** Tại màn hình thanh toán POS hoặc chi tiết đơn hàng đã thanh toán, bật tùy chọn **Xuất HĐĐT NĐ70**, nhập thông tin khách hàng (Tên đơn vị/Cá nhân, Mã số thuế, Email nhận hóa đơn — hoặc chọn "Khách lẻ không lấy hóa đơn có MST").
3. **Tra cứu & Gửi lại hóa đơn:** Vào **Đơn hàng → Hóa đơn điện tử** để kiểm tra trạng thái ký số/cấp mã cơ quan thuế, in bản thể hiện có mã QR tra cứu hoặc gửi lại PDF/XML cho khách hàng.

---

## 6. Quản lý Hàng hóa & Kho hàng

### Thêm sản phẩm / món mới
Vào **Sản phẩm → Thêm mới**: nhập Tên, SKU, Mã vạch (Barcode), Đơn vị tính, Giá bán, Giá vốn, thiết lập nhóm Topping hoặc bật chế độ **Món tính giờ**, và bật **Theo dõi tồn kho (`trackStock`)** nếu cần trừ kho tự động.

### Nhập hàng từ Nhà cung cấp
1. Vào **Kho hàng → Phiếu nhập hàng (Purchase Orders) → Tạo mới**.
2. Chọn Nhà cung cấp, thêm các sản phẩm, số lượng và đơn giá nhập.
3. Khi hàng về kho, nhấn **Nhận hàng (Receive)** → tồn kho chi nhánh tự động tăng và lịch sử xuất nhập kho (`StockMovement`) được ghi nhận.

### Kiểm kho & Chuyển kho
- **Kiểm kho / Điều chỉnh:** Vào **Kho hàng → Điều chỉnh tồn** để cập nhật số lượng thực tế khi kiểm kê hoặc hàng hao hụt/hư hỏng.
- **Chuyển kho nội bộ:** Vào **Kho hàng → Chuyển kho**, chọn Chi nhánh xuất → Chi nhánh nhận và danh sách sản phẩm.

---

## 7. Quản lý Khách hàng & Công nợ

- **Khách hàng:** Lưu số điện thoại, tên, lịch sử mua hàng, điểm tích lũy và dư nợ hiện tại.
- **Thu nợ / Trả nợ:** Vào mục **Công nợ (Debts)**:
  - Tab **Khách hàng:** Xem danh sách khách còn nợ → nhấn **Thu nợ**, nhập số tiền và phương thức (Tiền mặt / VietQR).
  - Tab **Nhà cung cấp:** Theo dõi công nợ nhập hàng → nhấn **Trả nợ** khi thanh toán cho NCC.

---

## 8. Báo cáo & Thống kê

Vào mục **Báo cáo (Reports)** và chọn khoảng thời gian (`Hôm nay`, `7 ngày qua`, `Tháng này`, hoặc tùy chọn ngày):
- **Tổng quan:** Doanh thu, Lợi nhuận gộp, Số đơn hàng, Giá trị đơn trung bình, Tỷ trọng Tiền mặt vs VietQR.
- **Biểu đồ doanh thu theo ngày:** Theo dõi xu hướng bán hàng theo từng chi nhánh hoặc toàn chuỗi.
- **Top sản phẩm / món bán chạy:** Xác định mặt hàng chủ lực cần chuẩn bị nguyên liệu hoặc nhập thêm.
- **Giá trị tồn kho:** Tổng vốn hàng đang tồn trong kho.

---

## 9. Chế độ Bán hàng Ngoại tuyến (Offline Mode)

Khi Wi-Fi cửa hàng hoặc đường truyền Internet bị gián đoạn:
1. Thanh trạng thái trên **Quan Thit Web POS / Mobile** chuyển sang màu cam: **"Đang hoạt động ngoại tuyến (Offline)"**.
2. Thu ngân vẫn **tìm món, quét mã vạch, tạo đơn tiền mặt/ghi nợ và in hóa đơn bình thường** (dữ liệu được lưu an toàn trong IndexedDB trên Web hoặc SQLite trên Mobile).
3. Ngay khi có mạng trở lại, hệ thống **tự động đồng bộ** toàn bộ đơn hàng chờ lên máy chủ (chống trùng lặp tuyệt đối nhờ `clientId` duy nhất).
4. Thu ngân có thể nhấn nút **"Đồng bộ ngay"** trong phần Cài đặt bất cứ lúc nào.

---

## 10. Phân quyền Chủ quán & Nhân viên

Chủ cửa hàng (`OWNER`) vào **Nhân viên → Thêm nhân viên** và gán vai trò phù hợp:
- **OWNER (Chủ quán / Chủ sở hữu):** Toàn quyền hệ thống, cấu hình tài khoản ngân hàng MB Bank/VietQR, cài đặt Hóa đơn điện tử NĐ70, quản lý nhân sự và xem báo cáo mọi chi nhánh.
- **MANAGER (Quản lý chi nhánh):** Quản lý thực đơn/sản phẩm, sơ đồ bàn, nhập/chuyển kho, khuyến mãi và xem báo cáo trong phạm vi chi nhánh được giao.
- **CASHIER (Nhân viên / Thu ngân):** Mở/đóng ca, thao tác Sơ đồ bàn (chuyển/gộp/tách bàn), bán hàng tại POS và in hóa đơn; không xem được giá vốn và báo cáo lợi nhuận.
