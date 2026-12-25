# Kiến trúc Hệ thống Quan Thit POS

Tài liệu này mô tả kiến trúc tổng thể, mô hình dữ liệu đa doanh nghiệp (Multi-tenant), luồng thanh toán VietQR kết hợp Loa báo tiền "Loa Heo Vàng" thời gian thực và cơ chế đồng bộ ngoại tuyến (Offline-first) của hệ thống **Quan Thit POS**.

---

## 1. Tổng quan Kiến trúc (System Overview)

Hệ thống được thiết kế theo kiến trúc **Modular Monolith** ở tầng Backend (NestJS) kết hợp đa nền tảng Client (Web POS + Mobile Flutter), cho phép triển khai linh hoạt ở cả hai mô hình:
- **On-Premise (LAN cửa hàng):** Máy chủ đặt tại quầy thu ngân (Windows/Linux/Raspberry Pi), dùng HTTPS tự ký + mDNS (`mseller.local`), sao lưu tự động ra ổ đĩa cục bộ.
- **Cloud / VPS:** Triển khai tập trung trên Ubuntu VPS với Docker + Nginx + Let's Encrypt SSL, quản lý nhiều chi nhánh từ xa và nhận webhook ngân hàng trực tiếp.

```mermaid
flowchart TB
    subgraph Clients["Tầng Client (Đa nền tảng)"]
        Web["Web POS & Quản trị\n(React 18 + Vite + Tailwind + IndexedDB)"]
        Mobile["Mobile App Android / iOS\n(Flutter 3 + sqflite + TTS + Bluetooth Print)"]
    end

    subgraph External["Dịch vụ bên ngoài"]
        Bank["Ngân hàng / Cổng Webhook\n(SePay / Casso / PayOS)"]
        FCM["Firebase Cloud Messaging\n(Thông báo nền Loa báo tiền)"]
    end

    subgraph Edge["Reverse Proxy & TLS"]
        Nginx["Nginx 1.27\n(TLS 1.2/1.3, /api/, /socket.io/, SPA)"]
    end

    subgraph Core["Tầng Ứng dụng (NestJS 10)"]
        API["REST API (/api/v1)"]
        WS["Socket.IO Gateway\n(namespace /realtime)"]
        WH["Webhook Processor\n(Khớp MS<orderCode>)"]
        Sync["Offline Sync Engine\n(Idempotent clientId)"]
    end

    subgraph Data["Tầng Dữ liệu"]
        PG["PostgreSQL 16\n(Prisma ORM)"]
        Redis["Redis 7\n(Cache, Pub/Sub, Session)"]
    end

    Web -- "HTTPS REST + WSS" --> Nginx
    Mobile -- "HTTPS REST + WSS" --> Nginx
    Bank -- "HTTPS POST Webhook" --> Nginx

    Nginx --> API
    Nginx --> WS
    Nginx --> WH

    API --> PG
    API --> Redis
    Sync --> PG
    WH --> PG
    WH --> WS
    WH -- "Push notification" --> FCM
    FCM -- "Background wake" --> Mobile
    WS -- "Event: payment.received" --> Web
    WS -- "Event: payment.received" --> Mobile
```

---

## 2. Kiến trúc Đa doanh nghiệp & Đa chi nhánh (Multi-Tenant & Multi-Store)

Mọi dữ liệu nghiệp vụ đều được cô lập ở cấp độ **Tenant** (doanh nghiệp/hộ kinh doanh) và phân tách theo **Store** (cửa hàng/chi nhánh):

```mermaid
erDiagram
    TENANT ||--o{ STORE : "sở hữu nhiều"
    TENANT ||--o{ USER : "có nhiều"
    TENANT ||--o{ PRODUCT : "danh mục dùng chung"
    TENANT ||--o{ CUSTOMER : "khách hàng chung"
    TENANT ||--o{ BANK_ACCOUNT : "tài khoản nhận tiền"
    STORE ||--o{ INVENTORY : "tồn kho riêng"
    STORE ||--o{ ORDER : "đơn hàng tại quầy"
    STORE ||--o{ SHIFT : "ca bán hàng"
    PRODUCT ||--o{ INVENTORY : "theo từng kho"
    ORDER ||--o{ ORDER_ITEM : "chi tiết dòng"
    ORDER ||--o{ PAYMENT : "thanh toán"
    ORDER ||--o| BANK_TRANSACTION : "đối soát webhook"
```

### Nguyên tắc cách ly dữ liệu & phân quyền
1. **Xác thực JWT:** Token chứa `sub` (`userId`), `tenantId`, `role` (`OWNER` | `MANAGER` | `CASHIER`), và danh sách `storeIds`.
2. **Ngữ cảnh cửa hàng:** Mọi request thao tác theo cửa hàng truyền header `X-Store-Id: <storeId>`. Guard của Backend luôn xác minh `storeId` thuộc `tenantId` hiện tại và nằm trong `storeIds` được phép của người dùng.
3. **Phân quyền vai trò (RBAC):**
   - `OWNER`: Toàn quyền trên tất cả chi nhánh, cấu hình tài khoản ngân hàng, nhân viên, báo cáo tổng hợp.
   - `MANAGER`: Quản lý hàng hóa, nhập kho, khuyến mãi, báo cáo trong phạm vi chi nhánh được giao.
   - `CASHIER`: Mở/đóng ca, bán hàng POS, thu tiền, in hóa đơn, xem đơn trong ca.

---

## 3. Luồng Thanh toán VietQR + Webhook + Loa Báo Tiền

Đây là luồng nghiệp vụ thời gian thực cốt lõi của Quan Thit POS:

```mermaid
sequenceDiagram
    autonumber
    participant Cashier as Thu ngân (Web/Mobile)
    participant API as Backend API
    participant DB as PostgreSQL
    participant Customer as Khách hàng (App Ngân hàng)
    participant Provider as SePay / Casso / PayOS
    participant WS as Socket.IO (/realtime)
    participant Speaker as Loa báo tiền (Web/Mobile/FCM)

    Cashier->>API: POST /api/v1/orders (tạo đơn PENDING_PAYMENT)
    API->>DB: Lưu Order (code: DH240501001)
    Cashier->>API: POST /api/v1/orders/:id/vietqr
    API-->>Cashier: Trả chuỗi EMVCo (CRC16) + qrDataUrl + content "MSDH240501001"
    Cashier-->>Customer: Hiển thị mã QR tại quầy

    Customer->>Provider: Quét QR & chuyển khoản (nội dung chứa MSDH240501001)
    Provider->>API: POST /api/v1/webhooks/sepay|casso|payos (kèm API Key/Chữ ký)
    API->>API: Xác thực chữ ký + chống trùng lặp providerTxId
    API->>API: Trích xuất mã đơn bằng regex MS[A-Z0-9]+
    API->>DB: Lưu BankTransaction + tạo Payment(VIETQR) + cập nhật Order=PAID
    API->>API: Sinh speechText bằng numberToVietnameseWords(amount)

    par Realtime Socket.IO
        API->>WS: Emit "payment.received" tới room store:{storeId}
        WS-->>Speaker: Nhận payload { orderCode, amount, speechText }
        Speaker->>Speaker: Phát tiếng "Ting-ting" + đọc "Đã nhận ... đồng"
    and Push nền cho Mobile (nếu tắt màn hình)
        API->>Speaker: Gửi FCM Data Message tới các Device có speakerEnabled=true
    end
    API-->>Provider: HTTP 200 OK { matched: true }
```

### Điểm nổi bật về độ tin cậy
- **Idempotency (Chống xử lý trùng):** Trường `providerTxId` trong bảng `BankTransaction` có ràng buộc `UNIQUE`. Nếu cổng thanh toán gửi lại webhook nhiều lần, hệ thống chỉ ghi nhận 1 lần.
- **Đối soát thông minh:** Tự động tìm chuỗi khớp regex `MS[A-Z0-9]+` trong nội dung chuyển khoản (không phân biệt chữ hoa/thường, chịu được ngân hàng tự thêm tiền tố/hậu tố). Chỉ chuyển trạng thái `PAID` khi tổng tiền đã thanh toán >= `order.total`.
- **Fallback phát âm thanh:**
  - **Web POS:** Dùng Web Speech API (`vi-VN`), kèm âm thanh chuông báo fallback nếu trình duyệt chưa hỗ trợ giọng tiếng Việt.
  - **Mobile App:** Dùng `flutter_tts` (`vi-VN`) khi app mở và Firebase Cloud Messaging (FCM) để đánh thức/đọc thông báo khi app chạy nền.

---

## 4. Kiến trúc Offline-First & Đồng bộ (Offline Sync)

Cửa hàng thường gặp tình trạng mất mạng Wi-Fi cục bộ hoặc đứt cáp quang. Cả **Web POS** (dùng IndexedDB qua thư viện `idb`) và **Mobile App** (dùng SQLite qua `sqflite`) đều hỗ trợ bán hàng liên tục khi ngoại tuyến:

```mermaid
flowchart LR
    subgraph Local["Thiết bị POS (Offline)"]
        UI["Màn hình POS"]
        LocalDB["Local DB\n(IndexedDB / sqflite)"]
        Queue["Hàng đợi Sync\n(Orders + Customers có clientId UUID)"]
    end

    subgraph Server["Backend Server"]
        Push["POST /api/v1/sync/push"]
        Pull["GET /api/v1/sync/pull?since=ISO"]
        PG["PostgreSQL"]
    end

    UI -- "Đọc danh mục & giá" --> LocalDB
    UI -- "Tạo đơn khi mất mạng\n(gắn clientId = UUIDv4)" --> Queue
    Queue -. "Khi có mạng trở lại" .-> Push
    Push -- "Upsert idempotent theo clientId" --> PG
    PG --> Pull
    Pull -- "Cập nhật SP, tồn kho, KH mới" --> LocalDB
```

### Cơ chế xử lý xung đột & Idempotent
1. **Tạo `clientId` (UUIDv4) tại client:** Trước khi gửi lên server, mỗi đơn hàng tạo ngoại tuyến được gắn một `clientId` duy nhất.
2. **Đẩy dữ liệu (`POST /api/v1/sync/push`):** Server kiểm tra `Order.clientId`. Nếu đã tồn tại trong DB, server bỏ qua việc tạo mới và trả về bản ghi đã có — đảm bảo gửi lại khi mạng chập chờn không bao giờ gây trùng đơn hay trừ kho 2 lần.
3. **Kéo dữ liệu (`GET /api/v1/sync/pull?since=ISO`):** Client gửi mốc thời gian đồng bộ gần nhất (`lastSyncedAt`) để chỉ tải về các thay đổi mới (sản phẩm, tồn kho, khách hàng, khuyến mãi) nhằm tiết kiệm băng thông.

---

## 5. Cấu trúc Mã nguồn

| Thư mục | Công nghệ chính | Vai trò |
| :--- | :--- | :--- |
| `backend/` | NestJS 10, Prisma, PostgreSQL 16, Redis 7, Socket.IO | REST API `/api/v1`, WebSocket `/realtime`, VietQR EMVCo, Webhook ngân hàng, Sync Engine |
| `web/` | React 18, Vite, TypeScript, TailwindCSS, Zustand, TanStack Query, `idb` | Web POS bán hàng, màn hình quản trị, báo cáo biểu đồ Recharts, Loa báo tiền Web |
| `mobile/` | Flutter 3, Riverpod, Dio, `sqflite`, `flutter_tts`, `print_bluetooth_thermal` | Ứng dụng POS Android/iOS, quét mã vạch camera, in hóa đơn Bluetooth ESC/POS, Loa báo tiền |
| `deploy/` | Docker Compose, Nginx, Certbot, Avahi mDNS, Systemd, Shell/PowerShell | Đóng gói và tự động triển khai On-Premise (LAN) và Cloud (VPS) |
| `docs/` | Markdown + Mermaid | Hợp đồng kỹ thuật (`CONTRACT.md`), Kiến trúc, API, Cài đặt, VietQR, Hướng dẫn sử dụng |

---

## 6. Tham khảo thêm
- Hợp đồng kỹ thuật chung: [CONTRACT.md](./CONTRACT.md)
- Tài liệu REST API & Realtime: [API.md](./API.md)
- Triển khai On-Premise (LAN): [INSTALL-ONPREM.md](./INSTALL-ONPREM.md)
- Triển khai Cloud / VPS: [INSTALL-CLOUD.md](./INSTALL-CLOUD.md)
