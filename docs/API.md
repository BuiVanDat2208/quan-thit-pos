# Tài liệu API Quan Thit POS

Tài liệu đặc tả đầy đủ các REST API và sự kiện Realtime (Socket.IO) dựa trên [CONTRACT.md](./CONTRACT.md).

---

## 1. Quy ước chung

| Hạng mục | Quy ước |
| :--- | :--- |
| **Base URL** | `/api/v1` (Ví dụ: `https://pos.example.com/api/v1`) |
| **Định dạng dữ liệu** | JSON `camelCase` (`Content-Type: application/json`) |
| **Đơn vị tiền tệ** | Số nguyên VND (`Int`), không dùng số thập phân. Ví dụ: `150000` = 150.000 đ |
| **Xác thực** | JWT Access Token (15 phút) + Refresh Token (30 ngày). Header: `Authorization: Bearer <accessToken>` |
| **Chọn cửa hàng** | Header `X-Store-Id: <storeId>` cho các thao tác gắn với chi nhánh |
| **Phân trang & Tìm kiếm** | `?page=1&limit=20&q=tu_khoa` → `{ "data": [], "total": 0, "page": 1, "limit": 20 }` |
| **Định dạng lỗi** | `{ "statusCode": 400, "message": "...", "error": "Bad Request" }` |
| **Vai trò (RBAC)** | `OWNER`, `MANAGER`, `CASHIER` |

### Kiểm tra sức khỏe hệ thống
- `GET /api/v1/health` (không yêu cầu JWT)

```bash
curl -s https://pos.example.com/api/v1/health
```
```json
{
  "status": "ok",
  "mode": "cloud",
  "timestamp": "2026-05-01T08:00:00.000Z"
}
```

---

## 2. Xác thực (Auth)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `POST` | `/auth/register` | Đăng ký doanh nghiệp (Tenant), cửa hàng mặc định và tài khoản `OWNER` |
| `POST` | `/auth/login` | Đăng nhập nhận `accessToken` và `refreshToken` |
| `POST` | `/auth/refresh` | Làm mới `accessToken` từ `refreshToken` |
| `POST` | `/auth/logout` | Thu hồi `refreshToken` hiện tại |
| `GET` | `/auth/me` | Lấy thông tin người dùng, tenant và danh sách cửa hàng được phép |

### Ví dụ: Đăng ký (`POST /auth/register`)
```bash
curl -X POST https://pos.example.com/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "tenantName": "Tạp Hóa Minh Anh",
    "storeName": "Chi nhánh Quận 1",
    "name": "Nguyễn Minh Anh",
    "email": "owner@minhanh.vn",
    "phone": "0901234567",
    "password": "MatKhauManh@123"
  }'
```
Phản hồi (`201 Created`):
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "refreshToken": "eyJhbGciOiJIUzI1NiIs...",
  "user": {
    "id": "usr_01",
    "name": "Nguyễn Minh Anh",
    "email": "owner@minhanh.vn",
    "role": "OWNER",
    "tenantId": "tnt_01",
    "storeIds": ["str_01"]
  }
}
```

### Ví dụ: Đăng nhập (`POST /auth/login`)
```bash
curl -X POST https://pos.example.com/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "owner@minhanh.vn", "password": "MatKhauManh@123"}'
```

### Ví dụ: Làm mới token (`POST /auth/refresh`)
```bash
curl -X POST https://pos.example.com/api/v1/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refreshToken": "eyJhbGciOiJIUzI1NiIs..."}'
```

---

## 3. Tài nguyên CRUD cốt lõi

Các tài nguyên sau hỗ trợ đầy đủ `GET` (danh sách phân trang), `GET /:id`, `POST`, `PATCH /:id`, `DELETE /:id`:

| Tài nguyên | Endpoint | Ghi chú trường chính |
| :--- | :--- | :--- |
| **Cửa hàng** | `/stores` | `name`, `address`, `phone`, `isActive` |
| **Nhân viên** | `/users` | `name`, `email`, `phone`, `password`, `role` (`OWNER`\|`MANAGER`\|`CASHIER`), `storeIds[]` |
| **Danh mục** | `/categories` | `name`, `parentId`, `sortOrder` |
| **Sản phẩm** | `/products` | `sku`, `barcode`, `name`, `unit`, `price`, `cost`, `trackStock`, `categoryId`, `imageUrl`, `variants` |
| **Khách hàng** | `/customers` | `phone`, `name`, `address`, `points`, `debt` |
| **Nhà cung cấp** | `/suppliers` | `name`, `phone`, `address`, `debt` |
| **Khuyến mãi** | `/promotions` | `name`, `type` (`PERCENT`\|`AMOUNT`\|`BUY_X_GET_Y`), `value`, `conditions`, `startAt`, `endAt`, `isActive` |
| **Tài khoản ngân hàng** | `/bank-accounts` | `bankBin`, `accountNo`, `accountName`, `provider` (`SEPAY`\|`CASSO`\|`PAYOS`), `webhookSecret`, `isDefault` |

### Tra cứu nhanh theo mã vạch
- `GET /api/v1/products/barcode/:code`

```bash
curl -s https://pos.example.com/api/v1/products/barcode/8934588012112 \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID"
```
```json
{
  "id": "prd_01",
  "sku": "SP001",
  "barcode": "8934588012112",
  "name": "Nước ngọt Coca-Cola 330ml",
  "unit": "Lon",
  "price": 12000,
  "cost": 8500,
  "trackStock": true,
  "stockQty": 144
}
```

### Ví dụ: Tạo tài khoản ngân hàng nhận VietQR (`POST /bank-accounts`)
```bash
curl -X POST https://pos.example.com/api/v1/bank-accounts \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "bankBin": "970422",
    "accountNo": "0123456789",
    "accountName": "NGUYEN MINH ANH",
    "provider": "SEPAY",
    "webhookSecret": "sepay_secret_key",
    "isDefault": true
  }'
```

---

## 4. Kho hàng & Nhập hàng (Inventory & Purchase Orders)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/inventory` | Danh sách tồn kho theo `X-Store-Id` (hỗ trợ `?q=&lowStock=true`) |
| `POST` | `/inventory/adjust` | Kiểm kho / điều chỉnh số lượng tồn (`ADJUST`, `IMPORT`, `EXPORT`) |
| `POST` | `/inventory/transfer` | Chuyển kho giữa hai chi nhánh (`TRANSFER`) |
| `GET` | `/purchase-orders` | Danh sách phiếu nhập hàng từ NCC |
| `POST` | `/purchase-orders` | Tạo phiếu nhập hàng mới |
| `POST` | `/purchase-orders/:id/receive` | Xác nhận nhận hàng vào kho (tăng `Inventory`, ghi `StockMovement`, cộng công nợ NCC nếu còn nợ) |

### Ví dụ: Điều chỉnh kho (`POST /inventory/adjust`)
```bash
curl -X POST https://pos.example.com/api/v1/inventory/adjust \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "productId": "prd_01",
    "qtyChange": 24,
    "type": "IMPORT",
    "note": "Nhập bổ sung đầu ngày"
  }'
```

### Ví dụ: Chuyển kho (`POST /inventory/transfer`)
```bash
curl -X POST https://pos.example.com/api/v1/inventory/transfer \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "fromStoreId": "str_01",
    "toStoreId": "str_02",
    "items": [{ "productId": "prd_01", "qty": 10 }],
    "note": "Điều chuyển sang CN2"
  }'
```

---

## 5. Đơn hàng & Thanh toán VietQR (Orders)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/orders` | Danh sách đơn hàng (`?page=1&limit=20&status=&from=&to=`) |
| `GET` | `/orders/:id` | Chi tiết đơn hàng, danh sách sản phẩm và lịch sử thanh toán |
| `POST` | `/orders` | Tạo đơn hàng mới (trạng thái `DRAFT`, `PENDING_PAYMENT`, hoặc `PAID`) |
| `POST` | `/orders/:id/pay` | Ghi nhận thanh toán (`CASH` \| `VIETQR` \| `CARD` \| `DEBT`) |
| `POST` | `/orders/:id/vietqr` | Sinh mã VietQR EMVCo chuẩn NAPAS 247 cho số tiền còn lại của đơn |
| `POST` | `/orders/:id/cancel` | Hủy đơn hàng (hoàn lại tồn kho nếu đã trừ) |
| `POST` | `/orders/:id/refund` | Hoàn trả hàng / hoàn tiền đơn đã thanh toán |

### Ví dụ: Tạo đơn hàng (`POST /orders`)
```bash
curl -X POST https://pos.example.com/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "clientId": "550e8400-e29b-41d4-a716-446655440000",
    "customerId": "cus_01",
    "discount": 5000,
    "items": [
      { "productId": "prd_01", "qty": 2, "price": 12000 },
      { "productId": "prd_02", "qty": 1, "price": 45000 }
    ]
  }'
```
Phản hồi (`201 Created`):
```json
{
  "id": "ord_01",
  "code": "DH260501001",
  "storeId": "str_01",
  "status": "PENDING_PAYMENT",
  "subtotal": 69000,
  "discount": 5000,
  "total": 64000,
  "paid": 0,
  "debt": 64000,
  "clientId": "550e8400-e29b-41d4-a716-446655440000"
}
```

### Ví dụ: Sinh mã VietQR (`POST /orders/:id/vietqr`)
```bash
curl -X POST https://pos.example.com/api/v1/orders/ord_01/vietqr \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{}'
```
Phản hồi (`200 OK`):
```json
{
  "qrDataUrl": "data:image/png;base64,iVBORw0KGgo...",
  "qrString": "00020101021238540010A00000072701240006970422011001234567890208QRIBFTTA53037045405640005802VN62170813MSDH2605010016304ABCD",
  "amount": 64000,
  "content": "MSDH260501001",
  "bankAccount": {
    "bankBin": "970422",
    "accountNo": "0123456789",
    "accountName": "NGUYEN MINH ANH"
  }
}
```

### Ví dụ: Thanh toán tiền mặt (`POST /orders/:id/pay`)
```bash
curl -X POST https://pos.example.com/api/v1/orders/ord_01/pay \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{ "method": "CASH", "amount": 64000 }'
```

---

## 6. Ca bán hàng (Shifts)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/shifts/current` | Lấy thông tin ca đang mở tại cửa hàng (`X-Store-Id`) |
| `POST` | `/shifts/open` | Mở ca mới với số tiền mặt đầu ca (`openingCash`) |
| `POST` | `/shifts/:id/close` | Đóng ca, đối chiếu tiền thực tế (`closingCash`) với tiền lý thuyết (`expectedCash`) |

### Ví dụ: Mở ca (`POST /shifts/open`)
```bash
curl -X POST https://pos.example.com/api/v1/shifts/open \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{ "openingCash": 1000000, "note": "Ca sáng" }'
```

### Ví dụ: Đóng ca (`POST /shifts/:id/close`)
```bash
curl -X POST https://pos.example.com/api/v1/shifts/shf_01/close \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{ "closingCash": 3450000, "note": "Bàn giao đủ tiền mặt" }'
```

---

## 7. Công nợ (Debts)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/debts` | Danh sách công nợ khách hàng / nhà cung cấp (`?type=CUSTOMER\|SUPPLIER`) |
| `POST` | `/debts/pay` | Thu nợ khách hàng hoặc trả nợ nhà cung cấp |

```bash
curl -X POST https://pos.example.com/api/v1/debts/pay \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "targetType": "CUSTOMER",
    "targetId": "cus_01",
    "amount": 500000,
    "method": "CASH",
    "note": "Khách thanh toán công nợ tháng 4"
  }'
```

---

## 8. Báo cáo (Reports)

Tất cả endpoint báo cáo nhận bộ lọc `?from=2026-05-01&to=2026-05-31` và tùy chọn `X-Store-Id`:

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/reports/summary?from&to` | Tổng doanh thu, lợi nhuận gộp, số đơn, giá trị trung bình đơn, tỷ trọng phương thức TT |
| `GET` | `/reports/sales-by-day?from&to` | Chuỗi doanh thu & số đơn theo từng ngày |
| `GET` | `/reports/top-products?from&to` | Top sản phẩm bán chạy theo số lượng và doanh thu |
| `GET` | `/reports/inventory-value` | Tổng giá trị tồn kho theo giá vốn và giá bán |

```bash
curl -s "https://pos.example.com/api/v1/reports/summary?from=2026-05-01&to=2026-05-31" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID"
```
```json
{
  "revenue": 45200000,
  "grossProfit": 12800000,
  "orderCount": 312,
  "avgOrderValue": 144872,
  "byMethod": {
    "CASH": 21000000,
    "VIETQR": 22500000,
    "CARD": 1200000,
    "DEBT": 500000
  }
}
```

---

## 9. Đồng bộ Ngoại tuyến (Offline Sync)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `POST` | `/sync/push` | Đẩy hàng loạt đơn hàng và khách hàng tạo khi mất mạng (idempotent theo `clientId`) |
| `GET` | `/sync/pull?since=ISO` | Kéo các thay đổi (sản phẩm, tồn kho, khách hàng, khuyến mãi) từ thời điểm `since` |

### Ví dụ: Đẩy dữ liệu ngoại tuyến (`POST /sync/push`)
```bash
curl -X POST https://pos.example.com/api/v1/sync/push \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Store-Id: $STORE_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "customers": [
      { "phone": "0988777666", "name": "Trần Văn B" }
    ],
    "orders": [
      {
        "clientId": "a1b2c3d4-e5f6-4789-abcd-1234567890ef",
        "items": [{ "productId": "prd_01", "qty": 3, "price": 12000 }],
        "paymentMethod": "CASH",
        "paid": 36000
      }
    ]
  }'
```

---

## 10. Webhook Ngân hàng (Không dùng JWT)

Các endpoint này xác thực bằng API Key / Secure Token / HMAC-SHA256 tùy nhà cung cấp. Xem hướng dẫn cấu hình chi tiết tại [VIETQR-BANK-WEBHOOK.md](./VIETQR-BANK-WEBHOOK.md).

| Method | Endpoint | Cơ chế xác thực |
| :--- | :--- | :--- |
| `POST` | `/webhooks/sepay` | Header `Authorization: Apikey <SEPAY_API_KEY>` |
| `POST` | `/webhooks/casso` | Header `secure-token: <CASSO_SECURE_TOKEN>` |
| `POST` | `/webhooks/payos` | Trường `signature` (HMAC-SHA256 với `PAYOS_CHECKSUM_KEY`) |

---

## 11. Thiết bị & Loa báo tiền (Devices)

Để nhận thông báo đẩy FCM khi ứng dụng di động chạy nền:
- `POST /api/v1/devices` — Đăng ký `fcmToken`, `platform` (`android`|`ios`|`web`), `speakerEnabled: true`.

---

## 12. Realtime Socket.IO

- **Namespace:** `/realtime` (kết nối qua đường dẫn `/socket.io/`)
- **Xác thực:** Truyền JWT trong `auth: { token: "<accessToken>" }` và `query: { storeId: "<storeId>" }`.
- **Phòng (Room):** Tự động tham gia `store:{storeId}`.

### Danh sách sự kiện Server → Client

| Sự kiện | Payload mẫu | Ý nghĩa |
| :--- | :--- | :--- |
| `payment.received` | `{ "orderId": "ord_01", "orderCode": "DH260501001", "amount": 64000, "bankAccountNo": "0123456789", "content": "MSDH260501001", "speechText": "Đã nhận sáu mươi bốn nghìn đồng", "at": "2026-05-01T08:15:00.000Z" }` | Webhook VietQR vừa khớp đơn; client đóng modal QR và kích hoạt Loa báo tiền |
| `order.updated` | `{ "orderId": "ord_01", "status": "PAID" }` | Cập nhật trạng thái đơn hàng tức thì trên mọi máy quầy |
| `inventory.updated` | `{ "storeId": "str_01", "productId": "prd_01", "qty": 142 }` | Cập nhật tồn kho thời gian thực sau khi bán/nhập/chuyển kho |
