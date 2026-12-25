# mSeller Clone – Hợp đồng chung (nguồn sự thật cho mọi thành phần)

## Cấu trúc repo
```
backend/   NestJS 10 + Prisma + PostgreSQL 16 + Redis 7 + Socket.IO
web/       React 18 + Vite + TypeScript + TailwindCSS (Web POS + quản trị)
mobile/    Flutter 3 (Android + iOS), offline bằng sqflite
deploy/    docker-compose (on-prem + cloud), nginx, scripts backup, systemd
docs/      Tài liệu cài đặt, API, kiến trúc
```

## Quy ước
- Base URL API: `/api/v1`. JSON camelCase. Tiền: số nguyên VND (`Int`/BigInt-safe).
- Auth: JWT access (15m) + refresh (30d). Header `Authorization: Bearer <token>`.
- Multi-tenant: mỗi `Tenant` (doanh nghiệp) có nhiều `Store`; mọi bản ghi có `tenantId`; header `X-Store-Id` chọn cửa hàng.
- Vai trò: OWNER, MANAGER, CASHIER.
- Phân trang: `?page=1&limit=20&q=` → `{ data: [], total, page, limit }`.
- Lỗi: `{ statusCode, message, error }`.

## Thực thể (Prisma)
Tenant, Store, User(role, storeIds), Category, Product(sku, barcode, name, unit, price, cost, trackStock, imageUrl, variants?), Inventory(productId, storeId, qty), StockMovement(type: IMPORT|EXPORT|SALE|RETURN|ADJUST|TRANSFER), Supplier, PurchaseOrder + items, Customer(phone, name, points, debt), Order(code, storeId, customerId, status: DRAFT|PENDING_PAYMENT|PAID|CANCELLED|REFUNDED, subtotal, discount, total, paid, debt, clientId(uuid, cho offline idempotent)), OrderItem, Payment(method: CASH|VIETQR|CARD|DEBT, amount, status), Promotion(type: PERCENT|AMOUNT|BUY_X_GET_Y, conditions, startAt, endAt), Shift(open/close, openingCash, closingCash, expectedCash), DebtTransaction(customer/supplier), BankAccount(bankBin, accountNo, accountName, provider: SEPAY|CASSO|PAYOS, webhookSecret), BankTransaction(provider, providerTxId unique, amount, content, matchedOrderId, raw), Device(fcmToken, speakerEnabled), AuditLog.

## Endpoint chính
- `POST /auth/register|login|refresh|logout`, `GET /auth/me`
- CRUD: `/stores /users /categories /products /customers /suppliers /promotions /bank-accounts`
- `GET /products/barcode/:code`
- `/inventory` (GET tồn), `POST /inventory/adjust`, `POST /inventory/transfer`, `/purchase-orders` (+ `POST /:id/receive`)
- `/orders` CRUD, `POST /orders/:id/pay {method, amount}`, `POST /orders/:id/cancel`, `POST /orders/:id/refund`
- `POST /orders/:id/vietqr` → `{ qrDataUrl, qrString, amount, content: "MS<orderCode>", bankAccount }`
- `/shifts/open`, `/shifts/:id/close`, `GET /shifts/current`
- `/debts` (công nợ KH/NCC), `POST /debts/pay`
- `GET /reports/summary?from&to`, `/reports/sales-by-day`, `/reports/top-products`, `/reports/inventory-value`
- `POST /sync/push {orders:[...], customers:[...]}` (idempotent theo clientId), `GET /sync/pull?since=ISO`
- Webhook (không JWT, xác thực chữ ký/API key): `POST /webhooks/sepay`, `/webhooks/casso`, `/webhooks/payos`
- `GET /health`

## VietQR
- Chuỗi EMVCo theo chuẩn NAPAS 247 (tự sinh, CRC16-CCITT), thêm tuỳ chọn URL img.vietqr.io.
- Nội dung CK: `MS{orderCode}` (orderCode chữ+số, không dấu). Khớp webhook bằng regex `MS[A-Z0-9]+` trong content + số tiền ≥ total còn lại.
- Khi khớp: tạo Payment VIETQR, cập nhật Order PAID, phát Socket.IO.

## Realtime (Socket.IO namespace `/realtime`, auth JWT, room `store:{storeId}`)
- `payment.received` `{ orderId, orderCode, amount, bankAccountNo, content, at }`
- `order.updated`, `inventory.updated`
- Loa báo tiền: client (web dùng Web Speech API vi-VN + file mp3 fallback; mobile dùng flutter_tts vi-VN + FCM khi nền) đọc: "Đã nhận {số tiền bằng chữ} đồng". Backend có util `numberToVietnameseWords` và trả thêm `speechText` trong payload.

## Cấu hình môi trường (backend/.env)
DATABASE_URL, REDIS_URL, JWT_SECRET, JWT_REFRESH_SECRET, PORT=3000, CORS_ORIGINS, SEPAY_API_KEY, CASSO_SECURE_TOKEN, PAYOS_CLIENT_ID, PAYOS_API_KEY, PAYOS_CHECKSUM_KEY, FCM_SERVICE_ACCOUNT_JSON (tuỳ chọn), DEPLOY_MODE=onprem|cloud
