# Hướng dẫn Tích hợp VietQR Động/Tĩnh MB Bank & Webhook Ngân hàng (Quan Thit POS)

Hệ thống **Quan Thit POS** tự sinh mã **VietQR Động** và **VietQR Tĩnh** chuẩn **EMVCo (NAPAS 247)** — tối ưu cho **MB Bank (`970422`)** và hỗ trợ toàn bộ các ngân hàng thương mại Việt Nam. Khi khách quét mã thanh toán (tại quầy hoặc từ Sơ đồ bàn sau khi gọi món/gộp bàn/tách bàn), cổng webhook (**SePay, Casso hoặc PayOS**) gọi về Backend để **tự động gạch nợ đơn hàng sang `PAID`, phát Loa báo tiền "Loa Heo Vàng"** và sẵn sàng phát hành **Hóa đơn điện tử Nghị định 70 (NĐ70)** chỉ sau 1–3 giây.

---

## 1. Quy chuẩn VietQR Động / Tĩnh & Đối soát đơn hàng

- **VietQR Động (Khuyến nghị tại quầy POS):** Backend tự sinh chuỗi EMVCo chuẩn NAPAS 247 (có tính mã kiểm lỗi CRC16-CCITT) kèm **số tiền chính xác** và **nội dung chuyển khoản định danh `MS<orderCode>`**, đồng thời hỗ trợ ảnh QR từ `img.vietqr.io`. Khách chỉ cần quét và bấm xác nhận — không lo nhập nhầm tiền.
- **VietQR Tĩnh (In bảng QR tại bàn / quầy):** Dùng số tài khoản **MB Bank (`970422`)** hoặc ngân hàng mặc định không gắn cứng số tiền, phù hợp cho bàn ăn in mã cố định hoặc thu tiền nhanh khi mất mạng.
- **Định dạng nội dung chuyển khoản đối soát tự động:** `MS{orderCode}` (chỉ gồm chữ hoa và số, không dấu). Ví dụ: đơn hàng `DH260501001` → nội dung `MSDH260501001`.
- **Cơ chế khớp tự động:**
  1. Webhook gửi đến được kiểm tra khóa bí mật/chữ ký.
  2. Kiểm tra chống trùng lặp bằng `providerTxId` (UNIQUE trong bảng `BankTransaction`).
  3. Tìm mã đơn trong nội dung chuyển khoản bằng biểu thức chính quy `MS[A-Z0-9]+`.
  4. So sánh số tiền nhận được với số tiền còn lại của đơn (`amount >= order.total - order.paid`).
  5. Nếu hợp lệ: tạo bản ghi `Payment(method: VIETQR)`, cập nhật `Order.status = PAID`, giải phóng bàn đang phục vụ (nếu là đơn bàn), phát sự kiện Socket.IO `payment.received` (kèm `speechText`) cho **Loa Heo Vàng**, đẩy FCM cho ứng dụng Mobile **Quan Thit (`vn.quanthit.pos`)** và hỗ trợ kích hoạt xuất **Hóa đơn điện tử NĐ70**.

---

## 2. Bước 1: Khai báo tài khoản ngân hàng trong Quan Thit

Đăng nhập tài khoản **Chủ quán (`OWNER`)** trên **Quan Thit Web POS** (hoặc App Mobile `QuanThit-POS-Android.apk`) → **Cài đặt → Tài khoản ngân hàng** → **Thêm mới**:
- **Mã BIN ngân hàng (`bankBin`):**
  - **MB Bank (Khuyến nghị):** `970422`
  - Các ngân hàng phổ biến khác: Vietcombank `970436`, Techcombank `970407`, ACB `970416`, BIDV `970418`, VPBank `970432`, VietinBank `970415`.
- **Số tài khoản (`accountNo`):** Số tài khoản nhận tiền (hoặc tài khoản ảo VA MB Bank nếu dùng).
- **Tên chủ tài khoản (`accountName`):** Viết hoa không dấu (ví dụ `QUAN THIT NGUYEN MINH ANH`).
- **Nhà cung cấp Webhook (`provider`):** Chọn `SEPAY`, `CASSO` hoặc `PAYOS`.
- **Đặt làm mặc định (`isDefault`):** Bật để màn hình POS & Sơ đồ bàn tự chọn khi bấm thanh toán VietQR.

---

## 3. Bước 2: Cấu hình theo từng nhà cung cấp

> **Lưu ý cho bản On-Premise:** Nếu máy chủ Quan Thit đặt trong mạng LAN cửa hàng, hãy tạo Cloudflare Tunnel (xem [INSTALL-ONPREM.md](./INSTALL-ONPREM.md#6-nhận-webhook-vietqr-tự-động-khi-chạy-on-premise)) để có URL HTTPS công khai trước khi dán vào cổng ngân hàng.

### A. Tích hợp SePay (Khuyến nghị — Hỗ trợ MB Bank & nhiều ngân hàng VN)

1. Đăng ký tài khoản tại [my.sepay.vn](https://my.sepay.vn) và liên kết tài khoản **MB Bank** (hoặc ngân hàng của quán).
2. Vào mục **Tích hợp Webhooks → Thêm Webhook**:
   - **URL nhận Webhook:** `https://<TEN_MIEN>/api/v1/webhooks/sepay`
   - **Điều kiện gọi:** Có tiền vào (`transferType = in`).
   - **Kiểu chứng thực:** `API Key`.
   - **API Key:** Tạo một chuỗi bí mật ngẫu nhiên (ví dụ `sp_live_abc123xyz`).
3. Khai báo vào file `.env` của Backend (`deploy/cloud/.env` hoặc `deploy/onprem/.env`):
   ```env
   SEPAY_API_KEY=sp_live_abc123xyz
   ```
4. Khởi động lại container `backend` để áp dụng.

### B. Tích hợp Casso

1. Đăng nhập [my.casso.vn](https://my.casso.vn) và liên kết tài khoản ngân hàng.
2. Vào mục **Thiết lập → Webhook → Tạo Webhook**:
   - **Webhook URL:** `https://<TEN_MIEN>/api/v1/webhooks/casso`
   - **Secure Token:** Nhập chuỗi bí mật (ví dụ `casso_sec_987654`).
   - Chọn **Gửi toàn bộ giao dịch tiền vào**.
3. Khai báo vào file `.env`:
   ```env
   CASSO_SECURE_TOKEN=casso_sec_987654
   ```
4. Khởi động lại `backend`.

### C. Tích hợp PayOS

1. Đăng nhập [my.payos.vn](https://my.payos.vn), tạo **Kênh thanh toán** và liên kết ngân hàng.
2. Lấy 3 thông số: `Client ID`, `API Key`, `Checksum Key`.
3. Trong phần **Cấu hình Webhook**, điền URL:
   - `https://<TEN_MIEN>/api/v1/webhooks/payos`
4. Khai báo vào file `.env`:
   ```env
   PAYOS_CLIENT_ID=your_client_id
   PAYOS_API_KEY=your_api_key
   PAYOS_CHECKSUM_KEY=your_checksum_key
   ```
5. Khởi động lại `backend`.

---

## 4. Bước 3: Kiểm thử Webhook bằng `curl` (Giả lập chuyển khoản MB Bank)

Trước khi chuyển tiền thật, hãy tạo một đơn hàng trạng thái `PENDING_PAYMENT` (ví dụ mã đơn `DH260501001`, tổng tiền `64000` VND) và mở màn hình QR trên **Quan Thit POS**, sau đó chạy một trong các lệnh `curl` dưới đây:

### Giả lập Webhook SePay (MB Bank)
```bash
curl -X POST https://pos.quanthit.vn/api/v1/webhooks/sepay \
  -H "Content-Type: application/json" \
  -H "Authorization: Apikey sp_live_abc123xyz" \
  -d '{
    "id": 990001,
    "gateway": "MBBank",
    "transactionDate": "2026-05-01 09:30:00",
    "accountNumber": "0123456789",
    "transferType": "in",
    "transferAmount": 64000,
    "content": "NGUYEN VAN A chuyen tien MSDH260501001",
    "referenceCode": "FT26121990001"
  }'
```

### Giả lập Webhook Casso
```bash
curl -X POST https://pos.quanthit.vn/api/v1/webhooks/casso \
  -H "Content-Type: application/json" \
  -H "secure-token: casso_sec_987654" \
  -d '{
    "error": 0,
    "data": [
      {
        "id": 880001,
        "tid": "FT26121880001",
        "description": "MBVCB.12345.MSDH260501001.CT tu 9999",
        "amount": 64000,
        "when": "2026-05-01 09:31:00",
        "subAccId": "0123456789"
      }
    ]
  }'
```

### Giả lập Webhook PayOS
> Với PayOS, chữ ký `signature` được tính bằng HMAC-SHA256 từ các trường của `data` sắp xếp theo bảng chữ cái với khóa `PAYOS_CHECKSUM_KEY`. Bạn có thể dùng nút **"Gửi Webhook thử nghiệm"** ngay trên giao diện quản trị `my.payos.vn` hoặc dùng script Node.js sau:

```bash
node -e '
const crypto = require("crypto");
const data = {
  orderCode: 260501001,
  amount: 64000,
  description: "MSDH260501001",
  accountNumber: "0123456789",
  reference: "FT26121770001",
  transactionDateTime: "2026-05-01 09:32:00",
  code: "00",
  desc: "success"
};
const raw = Object.keys(data).sort().map(k => `${k}=${data[k]}`).join("&");
const sig = crypto.createHmac("sha256", process.env.PAYOS_CHECKSUM_KEY).update(raw).digest("hex");
console.log(JSON.stringify({ code: "00", desc: "success", data, signature: sig }));
' | curl -X POST https://pos.quanthit.vn/api/v1/webhooks/payos \
  -H "Content-Type: application/json" -d @-
```

### Kết quả mong đợi
1. API trả về HTTP `200 OK` kèm thông tin đơn hàng đã khớp.
2. Màn hình **Quan Thit POS** tự động đóng popup QR và hiện thông báo **"Đã thanh toán thành công"**.
3. **Loa Heo Vàng** lập tức phát chuông và đọc to: **"Đã nhận sáu mươi bốn nghìn đồng"**.
4. Nếu đơn bật phát hành hóa đơn điện tử, hệ thống sẵn sàng xuất **Hóa đơn điện tử NĐ70** cho khách.

---

## 5. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân & Cách khắc phục |
| :--- | :--- |
| Webhook trả về `401 Unauthorized` | Sai `SEPAY_API_KEY` / `CASSO_SECURE_TOKEN` / `PAYOS_CHECKSUM_KEY`. Kiểm tra lại file `.env` và khởi động lại container `backend`. |
| Tiền đã vào MB Bank nhưng đơn không tự `PAID` | Kiểm tra nội dung chuyển khoản có chứa đúng `MS<orderCode>` không, hoặc khách chuyển thiếu tiền (`amount < total`). Kiểm tra log bằng `docker compose logs -f backend`. |
| Webhook bị timeout | Đảm bảo cổng `443` đã mở và chứng chỉ SSL hợp lệ (Let's Encrypt hoặc Cloudflare Tunnel). Các cổng ngân hàng không chấp nhận chứng chỉ tự ký. |
