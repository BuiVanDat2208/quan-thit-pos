/**
 * Quan Thit POS — Demo Server (Chạy thử đầy đủ tính năng không cần PostgreSQL/Redis/Docker)
 * Phục vụ đồng thời:
 *   - Web POS & Quản trị (từ ../web/dist) tại http://localhost:3000
 *   - REST API /api/v1/* (Quán nướng ngoài sân: 15 bàn Ngoài sân, Món nướng & Đồ uống,
 *     Chuyển/Gộp/Tách bàn, Topping/Modifiers, Gửi bếp, Sổ Thu Chi theo từng người,
 *     Tính lương từng nhân viên, Hóa đơn điện tử NĐ70, VietQR tĩnh & động)
 *   - Socket.IO /realtime + VietQR EMVCo thật (MB Bank 6522082003 - BUI VAN DAT)
 *     + Tự động giả lập ngân hàng xác nhận sau 6 giây (phát Loa báo tiền & giải phóng bàn!)
 */
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const { generateVietQr } = require('./dist/common/utils/vietqr');
const { buildPaymentSpeechText } = require('./dist/common/utils/vietnamese-number');

const PORT = Number(process.env.PORT || process.env.DEMO_PORT || 3000);
const WEB_DIST = path.resolve(__dirname, '../web/dist');

const app = express();
app.use(express.json({ limit: '5mb' }));

// CORS cho phép gọi từ máy khác trong mạng LAN / điện thoại
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Store-Id');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

const realtime = io.of('/realtime');
realtime.on('connection', (socket) => {
  const storeId = socket.handshake.auth?.storeId || socket.handshake.query?.storeId || 'store-1';
  socket.join(`store:${storeId}`);
  socket.emit('sync.money', computeLiveMoneySummary(storeId));
  socket.on('join', (payload) => {
    if (payload?.storeId) {
      socket.join(`store:${payload.storeId}`);
      socket.emit('sync.money', computeLiveMoneySummary(payload.storeId));
    }
  });
});

// ======================== DỮ LIỆU MẪU QUAN THIT (IN-MEMORY) ========================
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

const VALID_EINVOICE_PROVIDERS = ['MOBIFONE', 'CYBER_LOTUS', 'XCYBER', 'VNPT', 'VIETTEL'];

const db = {
  tenant: {
    id: 'tenant-quanthit',
    name: 'Quán Thịt (Quan Thit)',
    code: 'QUANTHIT',
    phone: '0901234567',
    address: '123 Nguyễn Trãi, Quận 1, TP. Hồ Chí Minh',
  },
  stores: [
    { id: 'store-1', code: 'QT01', name: 'Quan Thit - Cơ sở 1', address: '123 Nguyễn Trãi, Q.1, TP.HCM', phone: '0901234567', createdAt: nowIso() },
    { id: 'store-2', code: 'QT02', name: 'Quan Thit - Cơ sở 2', address: '456 Võ Văn Tần, Q.3, TP.HCM', phone: '0907654321', createdAt: nowIso() },
  ],
  users: [
    { id: 'user-1', email: 'admin@demo.vn', name: 'Bùi Văn Đạt (Chủ quán)', phone: '0901234567', password: '123456', role: 'OWNER', storeIds: ['store-1', 'store-2'], active: true },
    { id: 'user-2', email: 'manager@demo.vn', name: 'Trần Thị Quản Lý', phone: '0902222333', password: '123456', role: 'MANAGER', storeIds: ['store-1', 'store-2'], active: true },
    { id: 'user-3', email: 'cashier@demo.vn', name: 'Lê Thu Ngân', phone: '0903333444', password: '123456', role: 'CASHIER', storeIds: ['store-1'], active: true },
  ],
  areas: [
    { id: 'area-1', storeId: 'store-1', name: 'Ngoài sân', sortOrder: 1, createdAt: nowIso() },
  ],
  tables: Array.from({ length: 15 }, (_, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    return {
      id: `tbl-${num}`,
      storeId: 'store-1',
      name: `Bàn ${num}`,
      areaId: 'area-1',
      areaName: 'Ngoài sân',
      area: 'Ngoài sân',
      status: 'EMPTY',
      activeOrderId: null,
      openedAt: null,
      isTimed: false,
      isTimedRoom: false,
      hourlyRate: 0,
    };
  }),
  categories: [
    { id: 'cat-1', name: 'Món nướng' },
    { id: 'cat-2', name: 'Đồ uống' },
  ],
  products: [
    {
      id: 'p-1',
      sku: 'QT001',
      barcode: '8938501000011',
      name: 'Ba chỉ bò Mỹ nướng',
      unit: 'Đĩa',
      price: 85000,
      cost: 52000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [
        { name: 'Ít cay', price: 0 },
        { name: 'Cay vừa', price: 0 },
        { name: 'Thêm bơ', price: 10000 },
        { name: 'Thêm sốt me', price: 5000 },
      ],
    },
    {
      id: 'p-2',
      sku: 'QT002',
      barcode: '8938501000028',
      name: 'Ba chỉ heo nướng',
      unit: 'Đĩa',
      price: 75000,
      cost: 45000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [
        { name: 'Ít cay', price: 0 },
        { name: 'Cay vừa', price: 0 },
        { name: 'Thêm rau cuốn', price: 10000 },
      ],
    },
    {
      id: 'p-3',
      sku: 'QT003',
      barcode: '8938501000035',
      name: 'Nầm bò nướng bơ tỏi',
      unit: 'Đĩa',
      price: 95000,
      cost: 58000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [
        { name: 'Nhiều bơ', price: 0 },
        { name: 'Ít tỏi', price: 0 },
        { name: 'Cay vừa', price: 0 },
      ],
    },
    {
      id: 'p-4',
      sku: 'QT004',
      barcode: '8938501000042',
      name: 'Bò cuộn nấm kim châm',
      unit: 'Đĩa',
      price: 90000,
      cost: 55000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [
        { name: 'Thêm phô mai', price: 20000 },
        { name: 'Ít cay', price: 0 },
      ],
    },
    {
      id: 'p-5',
      sku: 'QT005',
      barcode: '8938501000059',
      name: 'Sườn sụn nướng mật ong',
      unit: 'Đĩa',
      price: 85000,
      cost: 52000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-6',
      sku: 'QT006',
      barcode: '8938501000066',
      name: 'Thịt dải heo nướng',
      unit: 'Đĩa',
      price: 95000,
      cost: 58000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-7',
      sku: 'QT007',
      barcode: '8938501000073',
      name: 'Lòng non nướng giòn',
      unit: 'Đĩa',
      price: 80000,
      cost: 48000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-8',
      sku: 'QT008',
      barcode: '8938501000080',
      name: 'Bạch tuộc nướng sa tế',
      unit: 'Đĩa',
      price: 110000,
      cost: 68000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [
        { name: 'Ít cay', price: 0 },
        { name: 'Cay nhiều', price: 0 },
      ],
    },
    {
      id: 'p-9',
      sku: 'QT009',
      barcode: '8938501000097',
      name: 'Combo nướng 2 người',
      unit: 'Set',
      price: 249000,
      cost: 150000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-10',
      sku: 'QT010',
      barcode: '8938501000103',
      name: 'Combo nướng 4 người',
      unit: 'Set',
      price: 469000,
      cost: 285000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-11',
      sku: 'QT011',
      barcode: '8938501000110',
      name: 'Bánh mì bơ nướng',
      unit: 'Cái',
      price: 15000,
      cost: 6000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-12',
      sku: 'QT012',
      barcode: '8938501000127',
      name: 'Rau củ & Đậu bắp nướng',
      unit: 'Đĩa',
      price: 25000,
      cost: 10000,
      categoryId: 'cat-1',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-13',
      sku: 'QT013',
      barcode: '8935001712015',
      name: 'Bia Tiger',
      unit: 'Chai',
      price: 25000,
      cost: 17500,
      categoryId: 'cat-2',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-14',
      sku: 'QT014',
      barcode: '8935001712022',
      name: 'Bia Hà Nội',
      unit: 'Chai',
      price: 20000,
      cost: 13500,
      categoryId: 'cat-2',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-15',
      sku: 'QT015',
      barcode: '8934588012112',
      name: 'Coca-Cola',
      unit: 'Lon',
      price: 15000,
      cost: 9500,
      categoryId: 'cat-2',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-16',
      sku: 'QT016',
      barcode: '8934588022227',
      name: 'Nước suối',
      unit: 'Chai',
      price: 10000,
      cost: 4500,
      categoryId: 'cat-2',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
    {
      id: 'p-17',
      sku: 'QT017',
      barcode: '8938501000172',
      name: 'Trà đá',
      unit: 'Ly',
      price: 5000,
      cost: 1500,
      categoryId: 'cat-2',
      trackStock: true,
      isTimed: false,
      modifiers: [],
    },
  ],
  inventory: [],
  suppliers: [
    { id: 'sup-1', name: 'Công ty Thực phẩm Tươi sống & Thịt nhập khẩu Việt', phone: '02838123456', email: 'sales@thucphamviet.vn', address: 'KCN Tân Bình, TP.HCM', debt: 2500000 },
    { id: 'sup-2', name: 'Đại lý Bia & Nước giải khát Miền Nam', phone: '02839654321', email: 'order@ngkmn.vn', address: 'Quận 12, TP.HCM', debt: 0 },
  ],
  customers: [
    { id: 'cus-1', name: 'Phạm Thị Lan (Khách VIP)', phone: '0912345678', address: 'Quận 1, TP.HCM', points: 250, debt: 0 },
    { id: 'cus-2', name: 'Trần Hoàng Nam (Đặt tiệc)', phone: '0987654321', address: 'Quận 3, TP.HCM', points: 450, debt: 350000 },
  ],
  promotions: [
    { id: 'promo-1', name: 'Giảm 10% hóa đơn từ 300k', code: 'GIAM10', type: 'PERCENT', value: 10, conditions: { percent: 10, minOrder: 300000 }, active: true, startAt: '2026-01-01T00:00:00.000Z', endAt: '2027-12-31T23:59:59.000Z' },
    { id: 'promo-2', name: 'Giảm 50.000đ tiệc từ 500k', code: 'QUANTHIT50K', type: 'AMOUNT', value: 50000, conditions: { amount: 50000, minOrder: 500000 }, active: true, startAt: '2026-01-01T00:00:00.000Z', endAt: '2027-12-31T23:59:59.000Z' },
  ],
  bankAccounts: [
    { id: 'bank-1', bankBin: '970422', bankName: 'MB Bank', accountNo: '6522082003', accountName: 'BUI VAN DAT', provider: 'SEPAY', webhookSecret: 'demo-sepay-key', isDefault: true, active: true },
  ],
  orders: [],
  notifications: [],
  kitchenTickets: [],
  purchaseOrders: [],
  shifts: [
    { id: 'shift-1', storeId: 'store-1', userId: 'user-1', userName: 'Bùi Văn Đạt (Chủ Quán Thịt)', status: 'OPEN', openingCash: 2000000, expectedCash: 2450000, closingCash: null, openedAt: nowIso(), closedAt: null },
  ],
  debts: [
    { id: 'debt-1', type: 'CUSTOMER', customerId: 'cus-2', customerName: 'Trần Hoàng Nam (Đặt tiệc)', amount: 350000, balance: 350000, note: 'Nợ tiệc công ty #QT1000', createdAt: nowIso() },
  ],
  einvoiceConfig: {
    provider: 'MOBIFONE',
    taxCode: '0109876543',
    companyName: 'HỘ KINH DOANH QUÁN THỊT',
    address: '123 Nguyễn Trãi, Quận 1, TP. Hồ Chí Minh',
    serial: '1C26TQT',
    templateCode: '1/001',
    username: 'quanthit_hddt',
    password: '',
    autoIssue: false,
    connected: true,
    digitalSignature: {
      provider: 'VNPT-CA / HSM Cloud',
      serialNumber: '54010126QT8899',
      validTo: '2028-12-31',
      status: 'ACTIVE',
    },
    updatedAt: nowIso(),
  },
  einvoices: [],
  cashbook: [
    {
      id: 'cb-1',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua thịt & nguyên liệu',
      amount: 1850000,
      method: 'CASH',
      personId: 'user-1',
      personName: 'Bùi Văn Đạt (Chủ quán)',
      note: 'Mua 12kg ba chỉ bò + 6kg nầm bò chợ sáng',
      date: nowIso().slice(0, 10),
      createdById: 'user-1',
      createdByName: 'Bùi Văn Đạt (Chủ quán)',
      createdAt: nowIso(),
    },
    {
      id: 'cb-2',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua than / gas / đá',
      amount: 240000,
      method: 'CASH',
      personId: 'user-3',
      personName: 'Lê Thu Ngân',
      note: 'Mua 3 bao than hoa + 2 túi đá bi',
      date: nowIso().slice(0, 10),
      createdById: 'user-3',
      createdByName: 'Lê Thu Ngân',
      createdAt: nowIso(),
    },
    {
      id: 'cb-3',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua rau / gia vị',
      amount: 185000,
      method: 'VIETQR',
      personId: 'user-2',
      personName: 'Trần Thị Quản Lý',
      note: 'Mua xà lách, kim chi, đậu bắp, bơ',
      date: nowIso().slice(0, 10),
      createdById: 'user-2',
      createdByName: 'Trần Thị Quản Lý',
      createdAt: nowIso(),
    },
  ],
  payrolls: [
    {
      id: 'pay-2026-12-user-1',
      storeId: 'store-1',
      userId: 'user-1',
      staffName: 'Bùi Văn Đạt (Chủ quán)',
      staffPhone: '0901234567',
      role: 'OWNER',
      month: '2026-12',
      salaryType: 'CO_DINH',
      baseRate: 15000000,
      workUnits: 26,
      bonus: 0,
      allowance: 0,
      advance: 0,
      penalty: 0,
      totalSalary: 15000000,
      status: 'DRAFT',
      paidAt: null,
      paidMethod: null,
      cashbookId: null,
      note: 'Lương cố định chủ quán',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
    {
      id: 'pay-2026-12-user-2',
      storeId: 'store-1',
      userId: 'user-2',
      staffName: 'Trần Thị Quản Lý',
      staffPhone: '0902222333',
      role: 'MANAGER',
      month: '2026-12',
      salaryType: 'CO_DINH',
      baseRate: 9000000,
      workUnits: 26,
      bonus: 0,
      allowance: 500000,
      advance: 0,
      penalty: 0,
      totalSalary: 9500000,
      status: 'DRAFT',
      paidAt: null,
      paidMethod: null,
      cashbookId: null,
      note: 'Quản lý ca tối ngoài sân',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
    {
      id: 'pay-2026-12-user-3',
      storeId: 'store-1',
      userId: 'user-3',
      staffName: 'Lê Thu Ngân',
      staffPhone: '0903333444',
      role: 'CASHIER',
      month: '2026-12',
      salaryType: 'THEO_CA',
      baseRate: 250000,
      workUnits: 24,
      bonus: 300000,
      allowance: 0,
      advance: 500000,
      penalty: 0,
      totalSalary: 5800000,
      status: 'DRAFT',
      paidAt: null,
      paidMethod: null,
      cashbookId: null,
      note: 'Thu ngân + phục vụ bàn (250k/ca)',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
  ],
};

// Khởi tạo tồn kho cho 2 cơ sở
for (const store of db.stores) {
  for (const p of db.products) {
    db.inventory.push({
      id: `inv-${store.id}-${p.id}`,
      storeId: store.id,
      productId: p.id,
      product: p,
      qty: p.trackStock === false ? 999 : (store.id === 'store-1' ? 80 : 50),
    });
  }
}

// Tạo sẵn 2 bàn Ngoài sân đang phục vụ (Bàn 02, Bàn 05) + 1 đơn Mang về (#MV01) + 2 đơn món nướng đã thanh toán + 1 HĐĐT NĐ70 mẫu
const table02OpenedAt = new Date(Date.now() - 25 * 60 * 1000).toISOString();
const table05OpenedAt = new Date(Date.now() - 12 * 60 * 1000).toISOString();

db.orders.push(
  {
    id: 'ord-demo-table-02',
    code: 'QT1004',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    takeawayCode: null,
    tableId: 'tbl-02',
    tableName: 'Bàn 02',
    areaName: 'Ngoài sân',
    createdById: 'user-3',
    createdByName: 'Lê Thu Ngân',
    createdByRole: 'CASHIER',
    customerId: null,
    customer: null,
    status: 'PENDING_PAYMENT',
    subtotal: 390000,
    discount: 0,
    total: 390000,
    paid: 0,
    debt: 390000,
    note: 'Nướng vừa chín tới, thêm rau cuốn',
    items: [
      { id: 'oi-t2-1', productId: 'p-1', productName: 'Ba chỉ bò Mỹ nướng', unit: 'Đĩa', qty: 2, price: 85000, discount: 0, total: 170000, modifiers: [{ name: 'Cay vừa', price: 0 }], kitchenStatus: 'SENT' },
      { id: 'oi-t2-2', productId: 'p-3', productName: 'Nầm bò nướng bơ tỏi', unit: 'Đĩa', qty: 1, price: 95000, discount: 0, total: 95000, modifiers: [{ name: 'Nhiều bơ', price: 0 }], kitchenStatus: 'SENT' },
      { id: 'oi-t2-3', productId: 'p-12', productName: 'Rau củ & Đậu bắp nướng', unit: 'Đĩa', qty: 1, price: 25000, discount: 0, total: 25000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-t2-4', productId: 'p-13', productName: 'Bia Tiger', unit: 'Chai', qty: 4, price: 25000, discount: 0, total: 100000, modifiers: [], kitchenStatus: 'SENT' },
    ],
    payments: [],
    createdAt: table02OpenedAt,
  },
  {
    id: 'ord-demo-table-05',
    code: 'QT1005',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    takeawayCode: null,
    tableId: 'tbl-05',
    tableName: 'Bàn 05',
    areaName: 'Ngoài sân',
    createdById: 'user-2',
    createdByName: 'Trần Thị Quản Lý',
    createdByRole: 'MANAGER',
    customerId: null,
    customer: null,
    status: 'PENDING_PAYMENT',
    subtotal: 399000,
    discount: 0,
    total: 399000,
    paid: 0,
    debt: 399000,
    note: 'Nhóm 3 khách ngoài sân',
    items: [
      { id: 'oi-t5-1', productId: 'p-9', productName: 'Combo nướng 2 người', unit: 'Set', qty: 1, price: 249000, discount: 0, total: 249000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-t5-2', productId: 'p-8', productName: 'Bạch tuộc nướng sa tế', unit: 'Đĩa', qty: 1, price: 110000, discount: 0, total: 110000, modifiers: [{ name: 'Ít cay', price: 0 }], kitchenStatus: 'SENT' },
      { id: 'oi-t5-3', productId: 'p-15', productName: 'Coca-Cola', unit: 'Lon', qty: 2, price: 15000, discount: 0, total: 30000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-t5-4', productId: 'p-17', productName: 'Trà đá', unit: 'Ly', qty: 2, price: 5000, discount: 0, total: 10000, modifiers: [], kitchenStatus: 'SENT' },
    ],
    payments: [],
    createdAt: table05OpenedAt,
  },
  {
    id: 'ord-demo-takeaway-1',
    code: 'QT1003',
    storeId: 'store-1',
    orderType: 'TAKEAWAY',
    takeawayCode: 'MV01',
    tableId: null,
    tableName: 'Mang về',
    areaName: 'Mang về',
    recipientName: 'Anh Hùng',
    recipientPhone: '0918888999',
    pickupTime: '15 phút nữa',
    deliveryAddress: '',
    packagingNote: 'Đóng hộp riêng nước chấm, thêm rau cuốn',
    createdById: 'user-3',
    createdByName: 'Lê Thu Ngân',
    createdByRole: 'CASHIER',
    customerId: null,
    customer: null,
    status: 'PENDING_PAYMENT',
    subtotal: 279000,
    discount: 0,
    total: 279000,
    paid: 0,
    debt: 279000,
    note: 'Đang chuẩn bị mang về',
    items: [
      { id: 'oi-mv-1', productId: 'p-9', productName: 'Combo nướng 2 người', unit: 'Set', qty: 1, price: 249000, discount: 0, total: 249000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-mv-2', productId: 'p-11', productName: 'Bánh mì bơ nướng', unit: 'Cái', qty: 2, price: 15000, discount: 0, total: 30000, modifiers: [], kitchenStatus: 'SENT' },
    ],
    payments: [],
    createdAt: nowIso(),
  },
  {
    id: 'ord-demo-1',
    code: 'QT1001',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    takeawayCode: null,
    tableId: null,
    tableName: 'Bàn 01',
    areaName: 'Ngoài sân',
    customerId: 'cus-1',
    customer: db.customers[0],
    status: 'PAID',
    subtotal: 445000,
    discount: 0,
    total: 445000,
    paid: 445000,
    debt: 0,
    items: [
      { id: 'oi-1', productId: 'p-1', productName: 'Ba chỉ bò Mỹ nướng', unit: 'Đĩa', qty: 2, price: 85000, discount: 0, total: 170000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-2', productId: 'p-5', productName: 'Sườn sụn nướng mật ong', unit: 'Đĩa', qty: 1, price: 85000, discount: 0, total: 85000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-3', productId: 'p-4', productName: 'Bò cuộn nấm kim châm', unit: 'Đĩa', qty: 1, price: 90000, discount: 0, total: 90000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-4', productId: 'p-13', productName: 'Bia Tiger', unit: 'Chai', qty: 4, price: 25000, discount: 0, total: 100000, modifiers: [], kitchenStatus: 'SENT' },
    ],
    payments: [{ id: 'pay-1', method: 'CASH', amount: 445000, status: 'SUCCESS', createdAt: nowIso() }],
    einvoiceId: 'einv-demo-1',
    einvoiceCode: 'M1-26-00001',
    createdAt: nowIso(),
  },
  {
    id: 'ord-demo-2',
    code: 'QT1002',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    takeawayCode: null,
    tableId: null,
    tableName: 'Bàn 03',
    areaName: 'Ngoài sân',
    customerId: null,
    customer: null,
    status: 'PAID',
    subtotal: 644000,
    discount: 64400,
    total: 579600,
    paid: 579600,
    debt: 0,
    items: [
      { id: 'oi-5', productId: 'p-10', productName: 'Combo nướng 4 người', unit: 'Set', qty: 1, price: 469000, discount: 0, total: 469000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-6', productId: 'p-6', productName: 'Thịt dải heo nướng', unit: 'Đĩa', qty: 1, price: 95000, discount: 0, total: 95000, modifiers: [], kitchenStatus: 'SENT' },
      { id: 'oi-7', productId: 'p-14', productName: 'Bia Hà Nội', unit: 'Chai', qty: 4, price: 20000, discount: 0, total: 80000, modifiers: [], kitchenStatus: 'SENT' },
    ],
    payments: [{ id: 'pay-2', method: 'VIETQR', amount: 579600, status: 'SUCCESS', createdAt: nowIso() }],
    createdAt: nowIso(),
  },
);

// Đánh dấu Bàn 02 và Bàn 05 đang có khách (Ngoài sân)
const demoTable02 = db.tables.find((t) => t.id === 'tbl-02');
if (demoTable02) {
  demoTable02.status = 'OCCUPIED';
  demoTable02.activeOrderId = 'ord-demo-table-02';
  demoTable02.openedAt = table02OpenedAt;
}
const demoTable05 = db.tables.find((t) => t.id === 'tbl-05');
if (demoTable05) {
  demoTable05.status = 'OCCUPIED';
  demoTable05.activeOrderId = 'ord-demo-table-05';
  demoTable05.openedAt = table05OpenedAt;
}

db.notifications.push(
  {
    id: 'notif-demo-1',
    storeId: 'store-1',
    type: 'TAKEAWAY_CREATED',
    title: 'Quan Thit • Đơn 🛍️ Mang về #MV01',
    message: 'Lê Thu Ngân tạo đơn 🛍️ Mang về #MV01 (Anh Hùng - 0918888999) • #QT1003 — 279.000đ',
    amount: 279000,
    orderId: 'ord-demo-takeaway-1',
    orderCode: 'QT1003',
    tableName: 'Mang về #MV01',
    orderType: 'TAKEAWAY',
    actorName: 'Lê Thu Ngân',
    actorRole: 'CASHIER',
    createdAt: nowIso(),
  },
  {
    id: 'notif-demo-2',
    storeId: 'store-1',
    type: 'VIETQR_CONFIRMED',
    title: 'Quan Thit • Thanh toán VietQR (🍽️ Bàn 03)',
    message: 'Nhận chuyển khoản VietQR MB Bank 579.600đ • 🍽️ Bàn 03 (#QT1002)',
    amount: 579600,
    orderId: 'ord-demo-2',
    orderCode: 'QT1002',
    tableName: 'Bàn 03',
    orderType: 'DINE_IN',
    actorName: 'VietQR MB Bank',
    actorRole: 'SYSTEM',
    createdAt: nowIso(),
  },
  {
    id: 'notif-demo-3',
    storeId: 'store-1',
    type: 'PAYMENT_RECEIVED',
    title: 'Quan Thit • Thanh toán Tiền mặt (🍽️ Bàn 01)',
    message: 'Bùi Văn Đạt (Chủ quán) vừa thanh toán 445.000đ (Tiền mặt) • 🍽️ Bàn 01 (#QT1001)',
    amount: 445000,
    orderId: 'ord-demo-1',
    orderCode: 'QT1001',
    tableName: 'Bàn 01',
    orderType: 'DINE_IN',
    actorName: 'Bùi Văn Đạt (Chủ quán)',
    actorRole: 'OWNER',
    createdAt: nowIso(),
  },
);

db.einvoices.push({
  id: 'einv-demo-1',
  orderId: 'ord-demo-1',
  orderCode: 'QT1001',
  storeId: 'store-1',
  provider: 'MOBIFONE',
  taxCode: '0109876543',
  serial: '1C26TQT',
  templateCode: '1/001',
  invoiceNo: '0000001',
  cqtCode: 'M1-26-00001',
  lookupCode: 'QT8A4F2C10',
  status: 'ISSUED',
  buyerName: 'Phạm Thị Lan (Khách VIP)',
  buyerTaxCode: '',
  buyerEmail: 'lan.pham@demo.vn',
  buyerAddress: 'Quận 1, TP.HCM',
  subtotal: 445000,
  discount: 0,
  vatRate: 8,
  vatAmount: Math.round(445000 * 8 / 108),
  total: 445000,
  signedBy: 'HỘ KINH DOANH QUÁN THỊT',
  signedAt: nowIso(),
  issuedAt: nowIso(),
});

let orderSeq = 1006;
let takeawaySeq = 2;
let kitchenSeq = 1;
let einvoiceSeq = 2;

// ======================== HELPER FUNCTIONS ========================
function paged(arr, req) {
  const q = String(req.query.q || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.max(1, Number(req.query.limit || 100));
  let list = arr;
  if (q) {
    list = arr.filter((x) => JSON.stringify(x).toLowerCase().includes(q));
  }
  const start = (page - 1) * limit;
  return { data: list.slice(start, start + limit), total: list.length, page, limit };
}

function getStoreId(req) {
  return req.headers['x-store-id'] || req.query.storeId || 'store-1';
}

function normalizePhone(value) {
  return String(value || '').replace(/[\s\-().]/g, '').trim();
}

function sanitizeUser(user) {
  if (!user) return null;
  const { password: _password, ...safe } = user;
  return safe;
}

function getActorUser(req) {
  const authHeader = String(req.headers.authorization || '');
  return db.users.find((u) => authHeader.includes(u.id)) || db.users[0];
}

function getDefaultBankAccount(bankAccountId) {
  if (bankAccountId) {
    const found = db.bankAccounts.find((b) => b.id === bankAccountId && b.active !== false);
    if (found) return found;
  }
  return db.bankAccounts.find((b) => b.isDefault && b.active !== false) || db.bankAccounts[0];
}

function normalizeModifiers(rawMods) {
  if (!Array.isArray(rawMods)) return [];
  return rawMods
    .filter(Boolean)
    .map((m) =>
      typeof m === 'string'
        ? { name: m, price: 0 }
        : { name: String(m.name || ''), price: Number(m.price || 0) },
    );
}

function isTakeawayOrder(order) {
  if (!order) return false;
  return order.orderType === 'TAKEAWAY' || (!order.tableId && order.tableName === 'Mang về');
}

function formatOrderPlaceLabel(order) {
  if (isTakeawayOrder(order)) {
    const codeTag = order.takeawayCode ? ` #${order.takeawayCode}` : '';
    return `🛍️ Mang về${codeTag}`;
  }
  return `🍽️ ${order.tableName || 'Tại bàn'}`;
}

function computeLiveMoneySummary(storeId = 'store-1') {
  const storeOrders = db.orders.filter(
    (o) => (!storeId || o.storeId === storeId) && o.status !== 'CANCELLED' && o.status !== 'REFUNDED',
  );
  const paidOrders = storeOrders.filter((o) => o.status === 'PAID');
  const pendingOrders = storeOrders.filter((o) => o.status !== 'PAID');

  let cashTotal = 0;
  let vietqrTotal = 0;
  let cardTotal = 0;
  let debtTotal = 0;

  for (const o of storeOrders) {
    for (const pay of o.payments || []) {
      if (pay.status === 'FAILED') continue;
      const amt = Number(pay.amount || 0);
      if (pay.method === 'CASH') cashTotal += amt;
      else if (pay.method === 'VIETQR') vietqrTotal += amt;
      else if (pay.method === 'CARD') cardTotal += amt;
      else if (pay.method === 'DEBT') debtTotal += amt;
    }
  }

  const todayRevenue = paidOrders.reduce((s, o) => s + Number(o.total || 0), 0);
  const totalPaid = cashTotal + vietqrTotal + cardTotal;
  const totalPending = pendingOrders.reduce(
    (s, o) => s + Math.max(0, Number(o.total || 0) - Number(o.paid || 0)),
    0,
  );
  const storeTables = db.tables.filter((t) => !storeId || t.storeId === storeId);
  const occupiedTables = storeTables.filter((t) => t.status === 'OCCUPIED').length;
  const activeTakeawayCount = pendingOrders.filter((o) => isTakeawayOrder(o)).length;
  const storeCashbook = (db.cashbook || []).filter((c) => !storeId || !c.storeId || c.storeId === storeId);
  const cashbookIncome = storeCashbook
    .filter((c) => c.type === 'INCOME')
    .reduce((s, c) => s + Number(c.amount || 0), 0);
  const cashbookExpense = storeCashbook
    .filter((c) => c.type === 'EXPENSE')
    .reduce((s, c) => s + Number(c.amount || 0), 0);

  return {
    todayRevenue,
    cashTotal,
    vietqrTotal,
    cardTotal,
    debtTotal,
    totalPaid,
    totalPending,
    cashbookIncome,
    cashbookExpense,
    netCashflow: cashbookIncome - cashbookExpense,
    netProfit: todayRevenue + cashbookIncome - cashbookExpense,
    ordersCount: storeOrders.length,
    paidOrdersCount: paidOrders.length,
    pendingOrdersCount: pendingOrders.length,
    occupiedTables,
    totalTables: storeTables.length,
    activeTakeawayCount,
    updatedAt: nowIso(),
  };
}

function pushAndBroadcastNotification(storeId, notif = {}) {
  const targetStoreId = storeId || 'store-1';
  const entry = {
    id: notif.id || uid(),
    storeId: targetStoreId,
    type: notif.type || 'INFO',
    title: notif.title || 'Quan Thit • Thông báo',
    message: notif.message || '',
    amount: Number(notif.amount ?? 0),
    orderId: notif.orderId || null,
    orderCode: notif.orderCode || null,
    tableName: notif.tableName || null,
    orderType: notif.orderType || null,
    actorName: notif.actorName || 'Hệ thống',
    actorRole: notif.actorRole || 'SYSTEM',
    createdAt: notif.createdAt || nowIso(),
  };

  db.notifications.unshift(entry);
  if (db.notifications.length > 100) {
    db.notifications.length = 100;
  }

  const money = computeLiveMoneySummary(targetStoreId);
  realtime.to(`store:${targetStoreId}`).emit('notification.push', entry);
  realtime.to(`store:${targetStoreId}`).emit('sync.money', money);
  return { notification: entry, money };
}

function buildOrderItem(it, opts = {}) {
  const sendToKitchen = typeof opts === 'boolean' ? opts : (opts?.sendToKitchen ?? false);
  const isCustom = Boolean(
    it.isCustom ||
      (typeof it.productId === 'string' && it.productId.startsWith('custom-')) ||
      (!it.productId && (it.productName || it.name)),
  );
  const p = isCustom ? null : db.products.find((x) => x.id === it.productId);
  const modifiers = normalizeModifiers(it.modifiers);
  const modifiersTotal = modifiers.reduce((sum, m) => sum + Number(m.price || 0), 0);
  const isTimed = Boolean(it.isTimed ?? p?.isTimed ?? false);
  const hourlyRate = Number(it.hourlyRate ?? p?.hourlyRate ?? (isTimed ? (it.price ?? p?.price ?? 150000) : 0));
  const roundMinutes = Number(it.roundMinutes ?? p?.roundMinutes ?? 15);
  const basePrice = Number(it.price ?? p?.price ?? hourlyRate ?? 0);
  const unitPrice = basePrice + modifiersTotal;
  const qty = Number(it.qty || 1);
  const discount = Number(it.discount || 0);

  return {
    id: uid(),
    productId: it.productId || p?.id || `custom-${uid()}`,
    productName: it.productName || it.name || p?.name || 'Món ăn',
    unit: it.unit || p?.unit || 'Phần',
    qty,
    basePrice,
    price: unitPrice,
    discount,
    total: Math.max(0, unitPrice * qty - discount),
    modifiers,
    note: it.note || '',
    isCustom,
    isTimed,
    hourlyRate: isTimed ? hourlyRate : 0,
    roundMinutes: isTimed ? roundMinutes : 0,
    startedAt: isTimed ? (it.startedAt || nowIso()) : null,
    stoppedAt: isTimed ? (it.stoppedAt || null) : null,
    elapsedMinutes: 0,
    billedMinutes: 0,
    kitchenStatus: sendToKitchen ? 'SENT' : 'PENDING',
    kitchenSentAt: sendToKitchen ? nowIso() : null,
  };
}

function recalculateOrderTotals(order) {
  order.subtotal = order.items.reduce((s, i) => s + Number(i.total || 0), 0);
  order.discount = Math.min(order.subtotal, Number(order.discount || 0));
  order.total = Math.max(0, order.subtotal - order.discount);
  order.debt = Math.max(0, order.total - Number(order.paid || 0));
  return order;
}

function deductInventoryForItems(storeId, items) {
  for (const it of items) {
    if (it.isCustom || String(it.productId || '').startsWith('custom-')) continue;
    const p = db.products.find((x) => x.id === it.productId);
    if (!p || p.trackStock === false) continue;
    const inv = db.inventory.find((i) => i.storeId === storeId && i.productId === it.productId);
    if (inv) {
      inv.qty = Math.max(0, inv.qty - Number(it.qty || 0));
    }
  }
}

function enrichTable(table) {
  const activeOrder = table.activeOrderId
    ? db.orders.find((o) => o.id === table.activeOrderId) || null
    : null;
  const itemCount = activeOrder
    ? activeOrder.items.reduce((s, i) => s + Number(i.qty || 0), 0)
    : 0;
  return {
    ...table,
    area: table.area || table.areaName || 'Ngoài sân',
    seats: table.seats || 4,
    isTimed: Boolean(table.isTimed),
    isTimedRoom: Boolean(table.isTimedRoom ?? table.isTimed),
    activeOrder: activeOrder
      ? {
          ...activeOrder,
          items: activeOrder.items.map((it) => ({ ...it, name: it.name || it.productName })),
        }
      : null,
    activeTotal: activeOrder ? activeOrder.total : 0,
    itemCount,
  };
}

function emitTableUpdated(table, meta = {}) {
  if (!table) return;
  const storeId = table.storeId || 'store-1';
  realtime.to(`store:${storeId}`).emit('table.updated', {
    ...enrichTable(table),
    ...meta,
  });
}

function freeTableForOrder(order) {
  if (!order) return null;
  const table = db.tables.find(
    (t) => t.activeOrderId === order.id || (order.tableId && t.id === order.tableId && t.activeOrderId === order.id),
  );
  if (!table) return null;
  table.status = 'EMPTY';
  table.activeOrderId = null;
  table.openedAt = null;
  emitTableUpdated(table);
  return table;
}

function createKitchenTicket(order, items, actorUser, note) {
  const ticket = {
    id: uid(),
    ticketNo: `KT${String(kitchenSeq++).padStart(4, '0')}`,
    orderId: order.id,
    orderCode: order.code,
    storeId: order.storeId,
    tableId: order.tableId || null,
    tableName: order.tableName || 'Mang về',
    areaName: order.areaName || '',
    items: items.map((it) => ({
      itemId: it.id,
      productId: it.productId,
      productName: it.productName,
      qty: it.qty,
      modifiers: it.modifiers || [],
      note: it.note || '',
    })),
    note: note || order.note || '',
    sentBy: actorUser?.name || 'Thu ngân',
    sentAt: nowIso(),
  };
  db.kitchenTickets.unshift(ticket);
  realtime.to(`store:${order.storeId}`).emit('kitchen.ticket', ticket);
  return ticket;
}

function issueEInvoiceForOrder(order, body = {}) {
  const existing = db.einvoices.find((e) => e.orderId === order.id);
  if (existing) return existing;

  const seq = einvoiceSeq++;
  const cqtCode = `M1-26-${String(seq).padStart(5, '0')}`;
  const invoiceNo = String(seq).padStart(7, '0');
  const lookupCode = `QT${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const vatRate = Number(body.vatRate ?? 8);
  const vatAmount = Math.round((order.total * vatRate) / (100 + vatRate));

  const invoice = {
    id: uid(),
    orderId: order.id,
    orderCode: order.code,
    storeId: order.storeId,
    provider: db.einvoiceConfig.provider,
    taxCode: db.einvoiceConfig.taxCode,
    serial: db.einvoiceConfig.serial,
    templateCode: db.einvoiceConfig.templateCode,
    invoiceNo,
    cqtCode,
    lookupCode,
    status: 'ISSUED',
    buyerName: body.buyerName || order.customer?.name || 'Khách lẻ không lấy hóa đơn',
    buyerTaxCode: body.buyerTaxCode || '',
    buyerEmail: body.buyerEmail || '',
    buyerAddress: body.buyerAddress || order.customer?.address || '',
    subtotal: order.subtotal,
    discount: order.discount,
    vatRate,
    vatAmount,
    total: order.total,
    signedBy: db.einvoiceConfig.companyName,
    signedAt: nowIso(),
    issuedAt: nowIso(),
  };

  db.einvoices.unshift(invoice);
  order.einvoiceId = invoice.id;
  order.einvoiceCode = invoice.cqtCode;
  order.einvoice = invoice;

  realtime.to(`store:${order.storeId}`).emit('einvoice.issued', invoice);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  return invoice;
}

// ======================== API ROUTES (/api/v1) ========================
const api = express.Router();

api.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    brand: 'Quan Thit',
    mode: 'demo-in-memory',
    timestamp: nowIso(),
  });
});

// AUTH
api.post('/auth/login', (req, res) => {
  const rawIdentifier = String(
    req.body?.identifier || req.body?.phone || req.body?.email || '',
  ).trim();
  const identifierLower = rawIdentifier.toLowerCase();
  const normalizedPhone = normalizePhone(rawIdentifier);
  const password = String(req.body?.password ?? '');

  if (!rawIdentifier || !password) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Sai số điện thoại/email hoặc mật khẩu',
    });
  }

  const user = db.users.find((u) => {
    if (u.active === false) return false;
    const emailMatch = identifierLower && String(u.email || '').toLowerCase() === identifierLower;
    const phoneMatch = normalizedPhone && normalizePhone(u.phone) === normalizedPhone;
    return emailMatch || phoneMatch;
  });

  if (!user || String(user.password || '') !== password) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Sai số điện thoại/email hoặc mật khẩu',
    });
  }

  res.json({
    accessToken: `demo-access-token-${user.id}`,
    refreshToken: `demo-refresh-token-${user.id}`,
    user: { ...sanitizeUser(user), tenant: db.tenant, stores: db.stores },
  });
});

api.post('/auth/change-owner-password', (req, res) => {
  const owner = db.users.find((u) => u.role === 'OWNER') || db.users[0];
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '').trim();

  if (!owner || String(owner.password || '') !== currentPassword) {
    return res.status(401).json({ statusCode: 401, message: 'Mật khẩu hiện tại không đúng' });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ statusCode: 400, message: 'Mật khẩu mới phải có ít nhất 4 ký tự' });
  }

  owner.password = newPassword;
  res.json({ ok: true, message: 'Đã đổi mật khẩu thành công' });
});

api.post('/auth/change-password', (req, res) => {
  const user = getActorUser(req);
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '').trim();

  if (!user || String(user.password || '') !== currentPassword) {
    return res.status(401).json({ statusCode: 401, message: 'Mật khẩu hiện tại không đúng' });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ statusCode: 400, message: 'Mật khẩu mới phải có ít nhất 4 ký tự' });
  }

  user.password = newPassword;
  res.json({ ok: true, message: 'Đã đổi mật khẩu thành công' });
});

api.post('/auth/verify-owner-password', (req, res) => {
  const owner = db.users.find((u) => u.role === 'OWNER') || db.users[0];
  const password = String(req.body?.password ?? '');

  if (!owner || !password || String(owner.password || '') !== password) {
    return res.status(401).json({
      statusCode: 401,
      valid: false,
      message: 'Mật khẩu chủ quán không đúng',
    });
  }

  res.json({ valid: true });
});

api.post('/auth/register', (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  const email = String(req.body?.email || (phone ? `${phone}@staff.quanthit.vn` : 'new@quanthit.vn')).trim().toLowerCase();
  const user = {
    id: uid(),
    email,
    name: req.body?.name || req.body?.fullName || 'Chủ cơ sở Quán Thịt',
    phone,
    password: String(req.body?.password || '123456'),
    role: 'OWNER',
    storeIds: ['store-1'],
    active: true,
  };
  db.users.push(user);
  res.json({
    accessToken: `demo-access-token-${user.id}`,
    refreshToken: `demo-refresh-token-${user.id}`,
    user: { ...sanitizeUser(user), tenant: db.tenant, stores: db.stores },
  });
});

api.post('/auth/refresh', (req, res) => {
  const user = getActorUser(req);
  res.json({
    accessToken: `demo-access-token-${user.id}`,
    refreshToken: `demo-refresh-token-${user.id}`,
  });
});

api.post('/auth/logout', (_req, res) => res.json({ ok: true }));
api.get('/auth/me', (req, res) => {
  const user = getActorUser(req);
  res.json({ ...sanitizeUser(user), tenant: db.tenant, stores: db.stores });
});

// GENERIC CRUD HELPER
function mountCrud(pathName, key, defaults = () => ({})) {
  api.get(`/${pathName}`, (req, res) => res.json(paged(db[key], req)));
  api.get(`/${pathName}/:id`, (req, res) => {
    const item = db[key].find((x) => x.id === req.params.id);
    if (!item) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy' });
    res.json(item);
  });
  api.post(`/${pathName}`, (req, res) => {
    const item = { id: uid(), ...defaults(req), ...req.body, createdAt: nowIso() };
    db[key].unshift(item);
    res.status(201).json(item);
  });
  api.patch(`/${pathName}/:id`, (req, res) => {
    const idx = db[key].findIndex((x) => x.id === req.params.id);
    if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy' });
    db[key][idx] = { ...db[key][idx], ...req.body };
    res.json(db[key][idx]);
  });
  api.put(`/${pathName}/:id`, (req, res) => {
    const idx = db[key].findIndex((x) => x.id === req.params.id);
    if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy' });
    db[key][idx] = { ...db[key][idx], ...req.body };
    res.json(db[key][idx]);
  });
  api.delete(`/${pathName}/:id`, (req, res) => {
    db[key] = db[key].filter((x) => x.id !== req.params.id);
    res.json({ deleted: true });
  });
}

// Static VietQR route MUST come BEFORE mountCrud('bank-accounts') so `:id` does not capture `static-qr`
api.get('/bank-accounts/static-qr', async (req, res) => {
  const bankAccount = getDefaultBankAccount(req.query.bankAccountId);
  if (!bankAccount) {
    return res.status(404).json({ statusCode: 404, message: 'Chưa cấu hình tài khoản ngân hàng' });
  }
  const content = String(req.query.content || 'QUAN THIT');
  const qr = await generateVietQr({
    bankBin: bankAccount.bankBin,
    accountNo: bankAccount.accountNo,
    accountName: bankAccount.accountName,
    amount: 0,
    content,
  });
  res.json({ ...qr, isStatic: true, bankAccount });
});

// Products barcode route before :id
api.get('/products/barcode/:code', (req, res) => {
  const p = db.products.find((x) => x.barcode === req.params.code || x.sku === req.params.code);
  if (!p) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy mã vạch' });
  res.json(p);
});

mountCrud('stores', 'stores');

// USERS (Nhân viên: hỗ trợ tạo & đăng nhập bằng SĐT, email tùy chọn)
api.get('/users', (req, res) => {
  res.json(paged(db.users.map(sanitizeUser), req));
});

api.get('/users/:id', (req, res) => {
  const item = db.users.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy nhân viên' });
  res.json(sanitizeUser(item));
});

api.post('/users', (req, res) => {
  const name = String(req.body?.name || req.body?.fullName || '').trim();
  const phone = normalizePhone(req.body?.phone);
  const rawEmail = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password ?? '123456').trim();

  if (!name) {
    return res.status(400).json({ statusCode: 400, message: 'Tên nhân viên không được để trống' });
  }
  if (!phone && !rawEmail) {
    return res.status(400).json({ statusCode: 400, message: 'Vui lòng nhập số điện thoại' });
  }
  if (password.length < 4) {
    return res.status(400).json({ statusCode: 400, message: 'Mật khẩu phải có ít nhất 4 ký tự' });
  }

  if (phone) {
    const dupPhone = db.users.find((u) => normalizePhone(u.phone) === phone);
    if (dupPhone) {
      return res.status(400).json({ statusCode: 400, message: 'Số điện thoại này đã tồn tại' });
    }
  }

  const email = rawEmail || `${phone}@staff.quanthit.vn`;
  const dupEmail = db.users.find((u) => String(u.email || '').toLowerCase() === email);
  if (dupEmail) {
    return res.status(400).json({ statusCode: 400, message: 'Email này đã tồn tại' });
  }

  const storeIds = Array.isArray(req.body?.storeIds) && req.body.storeIds.length > 0
    ? req.body.storeIds
    : ['store-1'];

  const item = {
    id: uid(),
    name,
    fullName: name,
    phone,
    email,
    password,
    role: req.body?.role || 'CASHIER',
    storeIds,
    active: req.body?.active !== false,
    createdAt: nowIso(),
  };
  db.users.unshift(item);

  const safeUser = sanitizeUser(item);
  const actorUser = getActorUser(req);
  const storeId = getStoreId(req);
  const staffTitle = 'Quan Thit • Tạo nhân viên mới';
  const staffMessage = `${actorUser.name} vừa tạo tài khoản nhân viên ${safeUser.name}${safeUser.phone ? ` (${safeUser.phone})` : ''}`;
  realtime.to(`store:${storeId}`).emit('staff.created', {
    user: safeUser,
    staffId: safeUser.id,
    staffName: safeUser.name,
    phone: safeUser.phone,
    role: safeUser.role,
    actorName: actorUser.name,
    at: item.createdAt,
    title: staffTitle,
    message: staffMessage,
  });
  pushAndBroadcastNotification(storeId, {
    type: 'STAFF_CREATED',
    title: staffTitle,
    message: staffMessage,
    amount: 0,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: item.createdAt,
  });

  res.status(201).json(safeUser);
});

api.patch('/users/:id', (req, res) => {
  const idx = db.users.findIndex((x) => x.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy nhân viên' });

  const updates = { ...req.body };
  if (updates.phone !== undefined) {
    const phone = normalizePhone(updates.phone);
    if (phone) {
      const dupPhone = db.users.find((u) => u.id !== req.params.id && normalizePhone(u.phone) === phone);
      if (dupPhone) {
        return res.status(400).json({ statusCode: 400, message: 'Số điện thoại này đã tồn tại' });
      }
    }
    updates.phone = phone;
  }
  if (updates.fullName && !updates.name) updates.name = updates.fullName;
  if (updates.name && !updates.fullName) updates.fullName = updates.name;
  if (updates.password !== undefined) {
    const pwd = String(updates.password).trim();
    if (!pwd) {
      delete updates.password;
    } else if (pwd.length < 4) {
      return res.status(400).json({ statusCode: 400, message: 'Mật khẩu phải có ít nhất 4 ký tự' });
    } else {
      updates.password = pwd;
    }
  }

  db.users[idx] = { ...db.users[idx], ...updates };
  res.json(sanitizeUser(db.users[idx]));
});

api.put('/users/:id', (req, res) => {
  const idx = db.users.findIndex((x) => x.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy nhân viên' });

  const updates = { ...req.body };
  if (updates.phone !== undefined) {
    const phone = normalizePhone(updates.phone);
    if (phone) {
      const dupPhone = db.users.find((u) => u.id !== req.params.id && normalizePhone(u.phone) === phone);
      if (dupPhone) {
        return res.status(400).json({ statusCode: 400, message: 'Số điện thoại này đã tồn tại' });
      }
    }
    updates.phone = phone;
  }
  if (updates.fullName && !updates.name) updates.name = updates.fullName;
  if (updates.name && !updates.fullName) updates.fullName = updates.name;
  if (updates.password !== undefined) {
    const pwd = String(updates.password).trim();
    if (!pwd) {
      delete updates.password;
    } else if (pwd.length < 4) {
      return res.status(400).json({ statusCode: 400, message: 'Mật khẩu phải có ít nhất 4 ký tự' });
    } else {
      updates.password = pwd;
    }
  }

  db.users[idx] = { ...db.users[idx], ...updates };
  res.json(sanitizeUser(db.users[idx]));
});

api.delete('/users/:id', (req, res) => {
  db.users = db.users.filter((x) => x.id !== req.params.id);
  res.json({ deleted: true });
});

mountCrud('categories', 'categories');
mountCrud('products', 'products', () => ({
  trackStock: true,
  unit: 'Phần',
  price: 0,
  cost: 0,
  modifiers: [],
  isTimed: false,
  hourlyRate: 0,
  roundMinutes: 15,
}));
mountCrud('customers', 'customers', () => ({ points: 0, debt: 0 }));
mountCrud('suppliers', 'suppliers', () => ({ debt: 0 }));
mountCrud('promotions', 'promotions', () => ({ active: true }));
mountCrud('bank-accounts', 'bankAccounts', () => ({ active: true }));

// ======================== AREAS & TABLES (SƠ ĐỒ BÀN/PHÒNG) ========================
api.get('/areas', (req, res) => {
  const list = [...db.areas].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  res.json(paged(list, req));
});

api.post('/areas', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ statusCode: 400, message: 'Tên khu vực không được để trống' });
  const area = {
    id: uid(),
    storeId: req.body.storeId || getStoreId(req),
    name,
    sortOrder: Number(req.body.sortOrder ?? db.areas.length + 1),
    createdAt: nowIso(),
  };
  db.areas.push(area);
  res.status(201).json(area);
});

api.get('/tables', (req, res) => {
  let list = db.tables;
  if (req.query.areaId) {
    list = list.filter((t) => t.areaId === req.query.areaId);
  }
  if (req.query.status) {
    list = list.filter((t) => t.status === req.query.status);
  }
  const enriched = list.map(enrichTable);
  res.json(paged(enriched, req));
});

api.post('/tables', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ statusCode: 400, message: 'Tên bàn không được để trống' });
  const area = db.areas.find((a) => a.id === req.body.areaId) || db.areas[0];
  const actorUser = getActorUser(req);
  const createdAt = nowIso();
  const table = {
    id: uid(),
    storeId: req.body.storeId || getStoreId(req),
    name,
    areaId: area?.id || 'area-1',
    areaName: req.body.areaName || area?.name || 'Ngoài sân',
    area: req.body.area || req.body.areaName || area?.name || 'Ngoài sân',
    status: 'EMPTY',
    activeOrderId: null,
    openedAt: null,
    isTimed: Boolean(req.body.isTimed),
    isTimedRoom: Boolean(req.body.isTimedRoom ?? req.body.isTimed),
    hourlyRate: Number(req.body.hourlyRate || 0),
    createdAt,
  };
  db.tables.push(table);
  const title = 'Quan Thit • Tạo bàn mới';
  const message = `${actorUser.name} vừa tạo bàn mới ${table.name} (${table.areaName})`;
  realtime.to(`store:${table.storeId}`).emit('table.created', {
    tableId: table.id,
    tableName: table.name,
    areaName: table.areaName,
    actorName: actorUser.name,
    at: createdAt,
    title,
    message,
  });
  emitTableUpdated(table, {
    actorName: actorUser.name,
    at: createdAt,
    title,
    message,
  });
  pushAndBroadcastNotification(table.storeId, {
    type: 'TABLE_CREATED',
    title,
    message,
    amount: 0,
    tableName: table.name,
    orderType: 'DINE_IN',
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt,
  });
  res.status(201).json(enrichTable(table));
});

api.delete('/tables/:id', (req, res) => {
  const idx = db.tables.findIndex((t) => t.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn' });
  const [removed] = db.tables.splice(idx, 1);
  realtime.to(`store:${removed.storeId || 'store-1'}`).emit('table.updated', { ...removed, deleted: true });
  res.json({ deleted: true, id: removed.id });
});

// Mở bàn hoặc thêm món vào bàn đang phục vụ + gửi bếp + broadcast realtime
api.post('/tables/:id/open-or-add', (req, res) => {
  const table = db.tables.find((t) => t.id === req.params.id);
  if (!table) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn' });

  const storeId = req.body?.storeId || table.storeId || getStoreId(req);
  const actorUser = getActorUser(req);
  const sendToKitchen = req.body?.sendToKitchen !== false;
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const addedItems = rawItems.map((it) => buildOrderItem(it, { sendToKitchen }));

  let order = table.activeOrderId
    ? db.orders.find((o) => o.id === table.activeOrderId && o.status !== 'PAID' && o.status !== 'CANCELLED')
    : null;
  let isNewOrder = false;

  if (!order) {
    isNewOrder = true;
    if (table.isTimed && addedItems.length === 0) {
      addedItems.push(
        buildOrderItem(
          {
            productId: `custom-timed-${table.id}`,
            productName: `Tiền giờ ${table.name}`,
            qty: 1,
            price: table.hourlyRate || 150000,
            isCustom: true,
            isTimed: true,
            hourlyRate: table.hourlyRate || 150000,
            roundMinutes: 15,
          },
          { sendToKitchen: false },
        ),
      );
    }

    const customer = db.customers.find((c) => c.id === req.body?.customerId) || null;
    const code = `QT${orderSeq++}`;
    order = {
      id: uid(),
      code,
      storeId,
      orderType: 'DINE_IN',
      takeawayCode: null,
      tableId: table.id,
      tableName: table.name,
      areaName: table.areaName,
      createdById: actorUser.id,
      createdByName: actorUser.name,
      createdByRole: actorUser.role,
      customerId: customer?.id || null,
      customer,
      status: 'PENDING_PAYMENT',
      subtotal: 0,
      discount: Number(req.body?.discount || 0),
      total: 0,
      paid: 0,
      debt: 0,
      note: req.body?.note || '',
      clientId: req.body?.clientId || uid(),
      items: addedItems,
      payments: [],
      createdAt: nowIso(),
    };
    recalculateOrderTotals(order);
    db.orders.unshift(order);

    table.status = 'OCCUPIED';
    table.activeOrderId = order.id;
    table.openedAt = nowIso();
  } else {
    order.items.push(...addedItems);
    if (req.body?.note) {
      order.note = order.note ? `${order.note}; ${req.body.note}` : req.body.note;
    }
    if (req.body?.customerId && !order.customerId) {
      const customer = db.customers.find((c) => c.id === req.body.customerId) || null;
      order.customerId = customer?.id || null;
      order.customer = customer;
    }
    recalculateOrderTotals(order);
  }

  deductInventoryForItems(storeId, addedItems);

  let kitchenTicket = null;
  if (sendToKitchen && addedItems.length > 0) {
    kitchenTicket = createKitchenTicket(order, addedItems, actorUser, req.body?.note);
  }

  const itemCount = addedItems.reduce((s, i) => s + Number(i.qty || 0), 0);
  const at = nowIso();
  const title = isNewOrder
    ? `Quan Thit • Mở 🍽️ ${table.name}`
    : `Quan Thit • Gọi thêm món (🍽️ ${table.name})`;
  const message = isNewOrder
    ? `${actorUser.name} vừa mở 🍽️ ${table.name} (#${order.code}) — ${order.total.toLocaleString('vi-VN')}đ`
    : `${actorUser.name} vừa gọi thêm ${itemCount} món cho 🍽️ ${table.name} (#${order.code}) — Tổng ${order.total.toLocaleString('vi-VN')}đ`;

  realtime.to(`store:${storeId}`).emit('order.created', {
    orderId: order.id,
    orderCode: order.code,
    orderType: 'DINE_IN',
    tableId: table.id,
    tableName: table.name,
    areaName: table.areaName,
    total: order.total,
    itemCount: itemCount || order.items.reduce((s, i) => s + Number(i.qty || 0), 0),
    isAppend: !isNewOrder,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    at,
    title,
    message,
  });
  realtime.to(`store:${storeId}`).emit('order.updated', order);
  emitTableUpdated(table, {
    actorName: actorUser.name,
    at,
    title,
    message,
  });
  pushAndBroadcastNotification(storeId, {
    type: isNewOrder ? 'TABLE_OPENED' : 'ORDER_ITEMS_ADDED',
    title,
    message,
    amount: order.total,
    orderId: order.id,
    orderCode: order.code,
    tableName: table.name,
    orderType: 'DINE_IN',
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: at,
  });

  res.status(isNewOrder ? 201 : 200).json({
    table: enrichTable(table),
    order,
    kitchenTicket,
  });
});

// Chuyển bàn
api.post('/tables/transfer', (req, res) => {
  const { fromTableId, toTableId } = req.body || {};
  if (!fromTableId || !toTableId || fromTableId === toTableId) {
    return res.status(400).json({ statusCode: 400, message: 'Vui lòng chọn bàn nguồn và bàn đích khác nhau' });
  }
  const fromTable = db.tables.find((t) => t.id === fromTableId);
  const toTable = db.tables.find((t) => t.id === toTableId);
  if (!fromTable || !toTable) {
    return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn' });
  }
  if (fromTable.status !== 'OCCUPIED' || !fromTable.activeOrderId) {
    return res.status(400).json({ statusCode: 400, message: `${fromTable.name} hiện đang trống` });
  }
  if (toTable.status === 'OCCUPIED' && toTable.activeOrderId) {
    return res.status(400).json({ statusCode: 400, message: `${toTable.name} đang có khách, hãy dùng tính năng Gộp bàn` });
  }

  const order = db.orders.find((o) => o.id === fromTable.activeOrderId);
  if (!order) {
    return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng của bàn nguồn' });
  }

  toTable.status = 'OCCUPIED';
  toTable.activeOrderId = order.id;
  toTable.openedAt = fromTable.openedAt || nowIso();

  fromTable.status = 'EMPTY';
  fromTable.activeOrderId = null;
  fromTable.openedAt = null;

  order.tableId = toTable.id;
  order.tableName = toTable.name;
  order.areaName = toTable.areaName;

  emitTableUpdated(fromTable);
  emitTableUpdated(toTable);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);

  res.json({
    ok: true,
    fromTable: enrichTable(fromTable),
    toTable: enrichTable(toTable),
    order,
  });
});

// Gộp bàn / Ghép bàn
api.post('/tables/merge', (req, res) => {
  const { sourceTableIds, targetTableId } = req.body || {};
  if (!targetTableId || !Array.isArray(sourceTableIds) || sourceTableIds.length === 0) {
    return res.status(400).json({ statusCode: 400, message: 'Cần chọn danh sách bàn nguồn và bàn đích để gộp' });
  }
  const targetTable = db.tables.find((t) => t.id === targetTableId);
  if (!targetTable) {
    return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn đích' });
  }

  const uniqueSourceIds = [...new Set(sourceTableIds)].filter((id) => id !== targetTableId);
  const sourceTables = uniqueSourceIds
    .map((id) => db.tables.find((t) => t.id === id))
    .filter((t) => t && t.status === 'OCCUPIED' && t.activeOrderId);

  if (sourceTables.length === 0) {
    return res.status(400).json({ statusCode: 400, message: 'Không có bàn nguồn nào đang phục vụ để gộp' });
  }

  const actorUser = getActorUser(req);
  let targetOrder = targetTable.activeOrderId
    ? db.orders.find((o) => o.id === targetTable.activeOrderId)
    : null;

  if (!targetOrder) {
    // Chuyển đơn của bàn nguồn đầu tiên sang bàn đích làm đơn chính
    const firstSource = sourceTables.shift();
    targetOrder = db.orders.find((o) => o.id === firstSource.activeOrderId);
    targetOrder.tableId = targetTable.id;
    targetOrder.tableName = targetTable.name;
    targetOrder.areaName = targetTable.areaName;

    targetTable.status = 'OCCUPIED';
    targetTable.activeOrderId = targetOrder.id;
    targetTable.openedAt = firstSource.openedAt || nowIso();

    firstSource.status = 'EMPTY';
    firstSource.activeOrderId = null;
    firstSource.openedAt = null;
    emitTableUpdated(firstSource);
  }

  const freedTableIds = [];
  for (const src of sourceTables) {
    const srcOrder = db.orders.find((o) => o.id === src.activeOrderId);
    if (srcOrder && srcOrder.id !== targetOrder.id) {
      targetOrder.items.push(...srcOrder.items);
      targetOrder.discount = Number(targetOrder.discount || 0) + Number(srcOrder.discount || 0);
      targetOrder.paid = Number(targetOrder.paid || 0) + Number(srcOrder.paid || 0);
      if (srcOrder.payments?.length) {
        targetOrder.payments.push(...srcOrder.payments);
      }
      srcOrder.status = 'CANCELLED';
      srcOrder.note = `${srcOrder.note ? `${srcOrder.note} | ` : ''}Đã gộp vào ${targetTable.name} (#${targetOrder.code}) bởi ${actorUser.name}`;
      realtime.to(`store:${srcOrder.storeId}`).emit('order.updated', srcOrder);
    }
    src.status = 'EMPTY';
    src.activeOrderId = null;
    src.openedAt = null;
    freedTableIds.push(src.id);
    emitTableUpdated(src);
  }

  recalculateOrderTotals(targetOrder);
  emitTableUpdated(targetTable);
  realtime.to(`store:${targetOrder.storeId}`).emit('order.updated', targetOrder);

  res.json({
    ok: true,
    targetTable: enrichTable(targetTable),
    freedTableIds,
    order: targetOrder,
  });
});

// Tách bàn / Chia bill
api.post('/tables/split', (req, res) => {
  const { fromTableId, toTableId, items } = req.body || {};
  if (!fromTableId || !toTableId || fromTableId === toTableId) {
    return res.status(400).json({ statusCode: 400, message: 'Vui lòng chọn bàn nguồn và bàn đích khác nhau' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ statusCode: 400, message: 'Vui lòng chọn ít nhất 1 món để tách' });
  }

  const fromTable = db.tables.find((t) => t.id === fromTableId);
  const toTable = db.tables.find((t) => t.id === toTableId);
  if (!fromTable || !toTable) {
    return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn' });
  }
  if (fromTable.status !== 'OCCUPIED' || !fromTable.activeOrderId) {
    return res.status(400).json({ statusCode: 400, message: `${fromTable.name} không có đơn đang mở` });
  }

  const fromOrder = db.orders.find((o) => o.id === fromTable.activeOrderId);
  if (!fromOrder) {
    return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng của bàn nguồn' });
  }

  const movedItems = [];
  for (const reqItem of items) {
    const orig = fromOrder.items.find((i) => i.id === reqItem.itemId || i.productId === reqItem.itemId);
    if (!orig) continue;
    const splitQty = Math.min(Math.max(0, Number(reqItem.qty || 1)), orig.qty);
    if (splitQty <= 0) continue;

    const perUnitDiscount = orig.qty > 0 ? Math.round((orig.discount || 0) / orig.qty) : 0;
    const movedDiscount = perUnitDiscount * splitQty;
    movedItems.push({
      ...orig,
      id: uid(),
      qty: splitQty,
      discount: movedDiscount,
      total: Math.max(0, orig.price * splitQty - movedDiscount),
    });

    orig.qty -= splitQty;
    orig.discount = Math.max(0, (orig.discount || 0) - movedDiscount);
    orig.total = Math.max(0, orig.price * orig.qty - orig.discount);
  }

  if (movedItems.length === 0) {
    return res.status(400).json({ statusCode: 400, message: 'Không có món hợp lệ nào để tách' });
  }

  fromOrder.items = fromOrder.items.filter((i) => i.qty > 0);
  recalculateOrderTotals(fromOrder);

  if (fromOrder.items.length === 0) {
    fromOrder.status = 'CANCELLED';
    fromOrder.note = `${fromOrder.note ? `${fromOrder.note} | ` : ''}Đã tách toàn bộ món sang ${toTable.name}`;
    fromTable.status = 'EMPTY';
    fromTable.activeOrderId = null;
    fromTable.openedAt = null;
  }

  const actorUser = getActorUser(req);
  let toOrder = toTable.activeOrderId
    ? db.orders.find((o) => o.id === toTable.activeOrderId && o.status !== 'PAID' && o.status !== 'CANCELLED')
    : null;

  if (!toOrder) {
    toOrder = {
      id: uid(),
      code: `QT${orderSeq++}`,
      storeId: toTable.storeId || fromOrder.storeId,
      tableId: toTable.id,
      tableName: toTable.name,
      areaName: toTable.areaName,
      createdById: actorUser.id,
      createdByName: actorUser.name,
      createdByRole: actorUser.role,
      customerId: null,
      customer: null,
      status: 'PENDING_PAYMENT',
      subtotal: 0,
      discount: 0,
      total: 0,
      paid: 0,
      debt: 0,
      note: `Tách từ ${fromTable.name} (#${fromOrder.code})`,
      clientId: uid(),
      items: movedItems,
      payments: [],
      createdAt: nowIso(),
    };
    recalculateOrderTotals(toOrder);
    db.orders.unshift(toOrder);
    toTable.status = 'OCCUPIED';
    toTable.activeOrderId = toOrder.id;
    toTable.openedAt = nowIso();
  } else {
    toOrder.items.push(...movedItems);
    recalculateOrderTotals(toOrder);
  }

  emitTableUpdated(fromTable);
  emitTableUpdated(toTable);
  realtime.to(`store:${fromOrder.storeId}`).emit('order.updated', fromOrder);
  realtime.to(`store:${toOrder.storeId}`).emit('order.updated', toOrder);

  res.json({
    ok: true,
    fromTable: enrichTable(fromTable),
    toTable: enrichTable(toTable),
    fromOrder,
    toOrder,
  });
});

// ======================== INVENTORY ========================
api.get('/inventory', (req, res) => {
  const storeId = getStoreId(req);
  const rows = db.inventory
    .filter((i) => !storeId || i.storeId === storeId)
    .map((i) => ({ ...i, product: db.products.find((p) => p.id === i.productId) || i.product }));
  res.json(paged(rows, req));
});

api.post('/inventory/adjust', (req, res) => {
  const storeId = req.body.storeId || getStoreId(req);
  const { productId, delta, qty } = req.body;
  let inv = db.inventory.find((i) => i.storeId === storeId && i.productId === productId);
  if (!inv) {
    inv = { id: uid(), storeId, productId, qty: 0 };
    db.inventory.push(inv);
  }
  inv.qty = typeof delta === 'number' ? inv.qty + delta : Number(qty ?? inv.qty);
  realtime.to(`store:${storeId}`).emit('inventory.updated', { storeId, productId, qty: inv.qty });
  res.json(inv);
});

api.post('/inventory/transfer', (req, res) => {
  const { fromStoreId, toStoreId, productId, qty } = req.body;
  const amount = Number(qty || 0);
  const from = db.inventory.find((i) => i.storeId === fromStoreId && i.productId === productId);
  if (from) from.qty = Math.max(0, from.qty - amount);
  let to = db.inventory.find((i) => i.storeId === toStoreId && i.productId === productId);
  if (!to) {
    to = { id: uid(), storeId: toStoreId, productId, qty: 0 };
    db.inventory.push(to);
  }
  to.qty += amount;
  res.json({ ok: true, from, to });
});

// ======================== PURCHASE ORDERS ========================
mountCrud('purchase-orders', 'purchaseOrders', () => ({ status: 'DRAFT', total: 0, items: [] }));
api.post('/purchase-orders/:id/receive', (req, res) => {
  const po = db.purchaseOrders.find((x) => x.id === req.params.id);
  if (!po) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy phiếu nhập' });
  po.status = 'RECEIVED';
  const storeId = po.storeId || getStoreId(req);
  for (const it of po.items || []) {
    let inv = db.inventory.find((i) => i.storeId === storeId && i.productId === it.productId);
    if (!inv) {
      inv = { id: uid(), storeId, productId: it.productId, qty: 0 };
      db.inventory.push(inv);
    }
    inv.qty += Number(it.qty || 0);
  }
  res.json(po);
});

// ======================== ORDERS, TAKEAWAY, KITCHEN & TIMED ITEMS ========================
api.get('/orders/takeaway', (req, res) => {
  const storeId = getStoreId(req);
  let list = db.orders.filter((o) => (!storeId || o.storeId === storeId) && isTakeawayOrder(o));
  if (req.query.status) list = list.filter((o) => o.status === req.query.status);
  const activeCount = list.filter(
    (o) => o.status !== 'PAID' && o.status !== 'CANCELLED' && o.status !== 'REFUNDED',
  ).length;
  res.json({ ...paged(list, req), activeCount });
});

api.get('/orders', (req, res) => {
  const storeId = getStoreId(req);
  let list = db.orders.filter((o) => !storeId || o.storeId === storeId);
  if (req.query.status) list = list.filter((o) => o.status === req.query.status);
  if (req.query.orderType) {
    const requestedType = String(req.query.orderType).toUpperCase();
    list = list.filter((o) =>
      requestedType === 'TAKEAWAY' ? isTakeawayOrder(o) : !isTakeawayOrder(o),
    );
  }
  res.json(paged(list, req));
});

api.get('/orders/:id', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  res.json(order);
});

api.post('/orders', (req, res) => {
  const storeId = req.body.storeId || getStoreId(req);
  const actorUser = getActorUser(req);
  const sendToKitchen = Boolean(req.body.sendToKitchen);
  const items = (req.body.items || []).map((it) => buildOrderItem(it, { sendToKitchen }));
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const discount = Number(req.body.discount || 0);
  const total = Math.max(0, subtotal - discount);
  const code = `QT${orderSeq++}`;
  const customer = db.customers.find((c) => c.id === req.body.customerId) || null;
  const linkedTable = req.body.tableId ? db.tables.find((t) => t.id === req.body.tableId) : null;

  const rawOrderType = String(req.body.orderType || '').toUpperCase();
  const orderType =
    rawOrderType === 'TAKEAWAY' || rawOrderType === 'DINE_IN'
      ? rawOrderType
      : linkedTable
        ? 'DINE_IN'
        : 'TAKEAWAY';
  const isTakeaway = orderType === 'TAKEAWAY';
  const takeawayCode = isTakeaway
    ? String(req.body.takeawayCode || `MV${String(takeawaySeq++).padStart(2, '0')}`)
    : null;
  const tableName = isTakeaway
    ? req.body.tableName || 'Mang về'
    : linkedTable?.name || req.body.tableName || 'Tại bàn';
  const areaName = isTakeaway
    ? req.body.areaName || 'Mang về'
    : linkedTable?.areaName || req.body.areaName || '';
  const recipientName = String(req.body.recipientName || customer?.name || '').trim();
  const recipientPhone = normalizePhone(req.body.recipientPhone || customer?.phone || '');
  const pickupTime = String(req.body.pickupTime || '').trim();
  const deliveryAddress = String(req.body.deliveryAddress || '').trim();
  const packagingNote = String(req.body.packagingNote || '').trim();

  const order = {
    id: uid(),
    code,
    storeId,
    orderType,
    takeawayCode,
    tableId: isTakeaway ? null : linkedTable?.id || null,
    tableName,
    areaName,
    recipientName,
    recipientPhone,
    pickupTime,
    deliveryAddress,
    packagingNote,
    createdById: actorUser.id,
    createdByName: actorUser.name,
    createdByRole: actorUser.role,
    customerId: customer?.id || null,
    customer,
    status: 'PENDING_PAYMENT',
    subtotal,
    discount,
    total,
    paid: 0,
    debt: total,
    note: req.body.note || packagingNote || '',
    clientId: req.body.clientId || uid(),
    items,
    payments: [],
    createdAt: nowIso(),
  };
  db.orders.unshift(order);
  deductInventoryForItems(storeId, items);

  const placeLabel = formatOrderPlaceLabel(order);
  const recipientLabel = recipientName
    ? ` (${recipientName}${recipientPhone ? ` - ${recipientPhone}` : ''})`
    : recipientPhone
      ? ` (${recipientPhone})`
      : '';
  const orderTitle = isTakeaway
    ? `Quan Thit • Đơn ${placeLabel}`
    : `Quan Thit • Đơn hàng mới (${placeLabel})`;
  const orderMessage = isTakeaway
    ? `${actorUser.name} tạo đơn ${placeLabel}${recipientLabel} • #${order.code} — ${order.total.toLocaleString('vi-VN')}đ`
    : `${actorUser.name} vừa tạo đơn #${order.code} (${placeLabel}) — ${order.total.toLocaleString('vi-VN')}đ`;

  if (linkedTable && !isTakeaway) {
    linkedTable.status = 'OCCUPIED';
    linkedTable.activeOrderId = order.id;
    linkedTable.openedAt = linkedTable.openedAt || nowIso();
    emitTableUpdated(linkedTable, {
      actorName: actorUser.name,
      at: order.createdAt,
      title: orderTitle,
      message: orderMessage,
    });
  }

  if (sendToKitchen && items.length > 0) {
    createKitchenTicket(order, items, actorUser, req.body.note || packagingNote);
  }

  // Phát thông báo realtime tức thì tới TẤT CẢ nhân viên & chủ sở hữu
  realtime.to(`store:${storeId}`).emit('order.created', {
    orderId: order.id,
    orderCode: order.code,
    orderType,
    takeawayCode,
    recipientName,
    recipientPhone,
    pickupTime,
    tableId: order.tableId,
    tableName,
    areaName,
    total: order.total,
    itemCount: items.reduce((s, i) => s + i.qty, 0),
    actorName: actorUser.name,
    actorRole: actorUser.role,
    at: order.createdAt,
    title: orderTitle,
    message: orderMessage,
  });
  realtime.to(`store:${storeId}`).emit('order.updated', order);
  pushAndBroadcastNotification(storeId, {
    type: isTakeaway ? 'TAKEAWAY_CREATED' : 'ORDER_CREATED',
    title: orderTitle,
    message: orderMessage,
    amount: order.total,
    orderId: order.id,
    orderCode: order.code,
    tableName: isTakeaway ? `Mang về #${takeawayCode}` : tableName,
    orderType,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: order.createdAt,
  });
  res.status(201).json(order);
});

// Dừng tính giờ cho món/phòng VIP tính giờ với làm tròn (15/30/60 phút)
api.post('/orders/:id/stop-timer', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });

  const targetItemId = req.body?.itemId;
  const endMs = req.body?.stoppedAt ? new Date(req.body.stoppedAt).getTime() : Date.now();
  const overrideRound = req.body?.roundMinutes ? Number(req.body.roundMinutes) : null;

  const timedItems = order.items.filter((it) => {
    if (!it.isTimed) return false;
    if (targetItemId) return it.id === targetItemId;
    return !it.stoppedAt;
  });

  if (timedItems.length === 0) {
    return res.status(400).json({ statusCode: 400, message: 'Không có dịch vụ tính giờ nào đang chạy trong đơn này' });
  }

  const stoppedItems = [];
  for (const item of timedItems) {
    const startMs = new Date(item.startedAt || order.createdAt).getTime();
    const rawMinutes = Math.max(1, Math.ceil((endMs - startMs) / 60000));
    const roundStep = Math.max(1, overrideRound || Number(item.roundMinutes || 15));
    const billedMinutes = Math.max(roundStep, Math.ceil(rawMinutes / roundStep) * roundStep);
    const hourlyRate = Number(item.hourlyRate || item.basePrice || item.price || 150000);
    const modifiersTotal = (item.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
    const timeCharge = Math.round((billedMinutes / 60) * hourlyRate);

    item.stoppedAt = new Date(endMs).toISOString();
    item.elapsedMinutes = rawMinutes;
    item.billedMinutes = billedMinutes;
    item.roundMinutes = roundStep;
    item.price = timeCharge + modifiersTotal;
    item.total = Math.max(0, item.price * (item.qty || 1) - (item.discount || 0));
    stoppedItems.push(item);
  }

  recalculateOrderTotals(order);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  if (order.tableId) {
    const tbl = db.tables.find((t) => t.id === order.tableId);
    if (tbl) emitTableUpdated(tbl);
  }

  res.json({ ...order, stoppedItems });
});

// Gửi bếp / bar (Kitchen Ticket)
api.post('/orders/:id/send-kitchen', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });

  const actorUser = getActorUser(req);
  const itemIds = Array.isArray(req.body?.itemIds) ? req.body.itemIds : null;
  let toSend = itemIds
    ? order.items.filter((i) => itemIds.includes(i.id))
    : order.items.filter((i) => i.kitchenStatus !== 'SENT');

  if (toSend.length === 0) {
    toSend = order.items;
  }

  const sentAt = nowIso();
  for (const it of toSend) {
    it.kitchenStatus = 'SENT';
    it.kitchenSentAt = sentAt;
  }

  const ticket = createKitchenTicket(order, toSend, actorUser, req.body?.note);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);

  res.json({ ok: true, ticket, order });
});

api.get('/kitchen/tickets', (req, res) => {
  const storeId = getStoreId(req);
  const list = db.kitchenTickets.filter((t) => !storeId || t.storeId === storeId);
  res.json(paged(list, req));
});

api.post('/orders/:id/pay', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  const actorUser = getActorUser(req);
  const method = req.body.method || 'CASH';
  const amount = Number(req.body.amount ?? (order.total - order.paid));
  const paidAt = nowIso();
  const payment = { id: uid(), method, amount, status: 'SUCCESS', createdAt: paidAt };
  order.payments.push(payment);

  if (method === 'DEBT') {
    order.status = 'PAID';
    order.debt = Math.max(0, order.total - order.paid);
    if (order.customerId) {
      const c = db.customers.find((x) => x.id === order.customerId);
      if (c) c.debt = (c.debt || 0) + amount;
      db.debts.unshift({
        id: uid(),
        type: 'CUSTOMER',
        customerId: order.customerId,
        customerName: c?.name || 'Khách lẻ',
        amount,
        balance: c?.debt || amount,
        note: `Ghi nợ đơn #${order.code}`,
        createdAt: paidAt,
      });
    }
  } else {
    order.paid += amount;
    order.debt = Math.max(0, order.total - order.paid);
    if (order.paid >= order.total) order.status = 'PAID';
  }

  if (method === 'CASH') {
    const openShift = db.shifts.find((s) => s.storeId === order.storeId && s.status === 'OPEN');
    if (openShift) {
      openShift.expectedCash = Number(openShift.expectedCash || 0) + amount;
    }
  }

  if (order.status === 'PAID') {
    freeTableForOrder(order);
    if (db.einvoiceConfig.autoIssue && !order.einvoiceId) {
      issueEInvoiceForOrder(order);
    }
  }

  const methodLabels = {
    CASH: 'Tiền mặt',
    CARD: 'Thẻ',
    DEBT: 'Ghi nợ',
    VIETQR: 'VietQR',
  };
  const methodLabel = methodLabels[method] || method;
  const orderType = order.orderType || (isTakeawayOrder(order) ? 'TAKEAWAY' : 'DINE_IN');
  const placeLabel = formatOrderPlaceLabel(order);
  const displayTableName = isTakeawayOrder(order)
    ? `Mang về${order.takeawayCode ? ` #${order.takeawayCode}` : ''}`
    : (order.tableName || 'Mang về');
  const speechText =
    method === 'DEBT'
      ? `Đã ghi nợ ${displayTableName} ${amount.toLocaleString('vi-VN')} đồng`
      : buildPaymentSpeechText(amount);
  const payTitle = `Quan Thit • Thanh toán ${methodLabel} (${placeLabel})`;
  const payMessage = `${actorUser.name} vừa thanh toán ${amount.toLocaleString('vi-VN')}đ (${methodLabel}) • ${placeLabel} (#${order.code})`;

  realtime.to(`store:${order.storeId}`).emit('payment.received', {
    orderId: order.id,
    orderCode: order.code,
    orderType,
    takeawayCode: order.takeawayCode || null,
    tableName: displayTableName,
    method,
    amount,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    at: paidAt,
    speechText,
    title: payTitle,
    message: payMessage,
  });
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  pushAndBroadcastNotification(order.storeId, {
    type: 'PAYMENT_RECEIVED',
    title: payTitle,
    message: payMessage,
    amount,
    orderId: order.id,
    orderCode: order.code,
    tableName: displayTableName,
    orderType,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: paidAt,
  });
  res.json(order);
});

api.post('/orders/:id/cancel', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  order.status = 'CANCELLED';
  freeTableForOrder(order);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  realtime.to(`store:${order.storeId}`).emit('sync.money', computeLiveMoneySummary(order.storeId));
  res.json(order);
});

api.post('/orders/:id/refund', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  order.status = 'REFUNDED';
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  realtime.to(`store:${order.storeId}`).emit('sync.money', computeLiveMoneySummary(order.storeId));
  res.json(order);
});

// ======================== HÓA ĐƠN ĐIỆN TỬ & CHỮ KÝ SỐ (NĐ 70) ========================
api.get('/einvoice/config', (_req, res) => {
  res.json(db.einvoiceConfig);
});

api.put('/einvoice/config', (req, res) => {
  const body = req.body || {};
  if (body.provider && !VALID_EINVOICE_PROVIDERS.includes(body.provider)) {
    return res.status(400).json({
      statusCode: 400,
      message: `Nhà cung cấp không hợp lệ. Hỗ trợ: ${VALID_EINVOICE_PROVIDERS.join(', ')}`,
    });
  }
  db.einvoiceConfig = {
    ...db.einvoiceConfig,
    ...body,
    updatedAt: nowIso(),
  };
  res.json(db.einvoiceConfig);
});

api.get('/einvoice/invoices', (req, res) => {
  const storeId = getStoreId(req);
  const list = db.einvoices.filter((e) => !storeId || e.storeId === storeId);
  res.json(paged(list, req));
});

api.post('/einvoice/issue/:orderId', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.orderId);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng để xuất HĐĐT' });
  const invoice = issueEInvoiceForOrder(order, req.body || {});
  res.status(201).json(invoice);
});

// ======================== VIETQR ĐỘNG + TỰ ĐỘNG XÁC NHẬN SAU 6 GIÂY ========================
async function confirmVietQrPayment(order, bankAccount, providerTxId) {
  if (!order || order.status === 'PAID' || order.status === 'CANCELLED') return;
  const remaining = Math.max(0, order.total - order.paid);
  if (remaining <= 0) return;

  order.payments.push({ id: uid(), method: 'VIETQR', amount: remaining, status: 'SUCCESS', providerTxId, createdAt: nowIso() });
  order.paid += remaining;
  order.debt = 0;
  order.status = 'PAID';

  // Giải phóng bàn về EMPTY ngay khi thanh toán VietQR thành công
  freeTableForOrder(order);

  if (db.einvoiceConfig.autoIssue && !order.einvoiceId) {
    issueEInvoiceForOrder(order);
  }

  const speechText = buildPaymentSpeechText(remaining);
  const orderType = order.orderType || (isTakeawayOrder(order) ? 'TAKEAWAY' : 'DINE_IN');
  const placeLabel = formatOrderPlaceLabel(order);
  const displayTableName = isTakeawayOrder(order)
    ? `Mang về${order.takeawayCode ? ` #${order.takeawayCode}` : ''}`
    : (order.tableName || 'Mang về');
  const at = nowIso();
  const title = `Quan Thit • VietQR MB Bank +${remaining.toLocaleString('vi-VN')}đ`;
  const message = `Nhận chuyển khoản VietQR MB Bank ${remaining.toLocaleString('vi-VN')}đ • ${placeLabel} (#${order.code})`;
  const payload = {
    orderId: order.id,
    orderCode: order.code,
    orderType,
    takeawayCode: order.takeawayCode || null,
    tableName: displayTableName,
    method: 'VIETQR',
    amount: remaining,
    actorName: 'VietQR MB Bank',
    actorRole: 'SYSTEM',
    bankAccountNo: bankAccount.accountNo,
    content: `QT${order.code}`,
    at,
    speechText,
    title,
    message,
  };
  realtime.to(`store:${order.storeId}`).emit('payment.received', payload);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  pushAndBroadcastNotification(order.storeId, {
    type: 'VIETQR_CONFIRMED',
    title,
    message,
    amount: remaining,
    orderId: order.id,
    orderCode: order.code,
    tableName: displayTableName,
    orderType,
    actorName: 'VietQR MB Bank',
    actorRole: 'SYSTEM',
    createdAt: at,
  });
  console.log(`[QUAN THIT VIETQR] Đã khớp tự động đơn ${order.code} (+${remaining.toLocaleString('vi-VN')}đ) -> "${speechText}"`);
}

api.post('/orders/:id/vietqr', async (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  const bankAccount = getDefaultBankAccount(req.body?.bankAccountId);
  const amount = Math.max(0, Number(req.body?.amount ?? (order.total - order.paid)));
  const content = `QT${order.code}`;
  const qr = await generateVietQr({
    bankBin: bankAccount.bankBin,
    accountNo: bankAccount.accountNo,
    accountName: bankAccount.accountName,
    amount,
    content,
  });

  // Mặc định KHÔNG tự giả lập xác nhận — chỉ đóng QR khi nhận webhook ngân hàng thật
  // (SePay/Casso/PayOS) hoặc thu ngân bấm xác nhận. Chỉ tự giả lập nếu bật DEMO_AUTO_CONFIRM_VIETQR=true.
  if (process.env.DEMO_AUTO_CONFIRM_VIETQR === 'true') {
    setTimeout(() => {
      confirmVietQrPayment(order, bankAccount, `DEMO_SEPAY_${Date.now()}`);
    }, 6000);
  }

  res.json({ ...qr, isStatic: false, bankAccount });
});

// WEBHOOKS (SePay / Casso / PayOS) — khớp cả QT và MS
api.post('/webhooks/:provider', (req, res) => {
  const content = String(req.body?.content || req.body?.description || '');
  const amount = Number(req.body?.transferAmount || req.body?.amount || 0);
  const match = content.toUpperCase().match(/(?:QT|MS)([A-Z0-9]+)/);
  if (match) {
    const code = match[1];
    const order = db.orders.find(
      (o) =>
        (o.code.toUpperCase() === code || `QT${o.code.toUpperCase()}` === `QT${code}`) &&
        o.status !== 'PAID' &&
        o.status !== 'CANCELLED',
    );
    if (order && amount >= order.total - order.paid) {
      confirmVietQrPayment(order, getDefaultBankAccount(), `WH_${Date.now()}`);
      return res.json({ matched: true, orderId: order.id, orderCode: order.code });
    }
  }
  res.json({ matched: false });
});

// ======================== SHIFTS ========================
api.get('/shifts/current', (req, res) => {
  const storeId = getStoreId(req);
  const open = db.shifts.find((s) => s.storeId === storeId && s.status === 'OPEN') || null;
  res.json(open);
});
api.get('/shifts', (req, res) => res.json(paged(db.shifts, req)));
api.post('/shifts/open', (req, res) => {
  const storeId = req.body.storeId || getStoreId(req);
  const actorUser = getActorUser(req);
  const shift = {
    id: uid(),
    storeId,
    userId: actorUser.id,
    userName: actorUser.name,
    status: 'OPEN',
    openingCash: Number(req.body.openingCash || 0),
    expectedCash: Number(req.body.openingCash || 0),
    closingCash: null,
    openedAt: nowIso(),
    closedAt: null,
  };
  db.shifts.unshift(shift);
  pushAndBroadcastNotification(storeId, {
    type: 'SHIFT_OPENED',
    title: 'Quan Thit • Mở ca làm việc',
    message: `${actorUser.name} vừa mở ca mới • Tiền đầu ca ${shift.openingCash.toLocaleString('vi-VN')}đ`,
    amount: shift.openingCash,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: shift.openedAt,
  });
  res.status(201).json(shift);
});
api.post('/shifts/:id/close', (req, res) => {
  const s = db.shifts.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy ca' });
  const actorUser = getActorUser(req);
  s.status = 'CLOSED';
  s.closingCash = Number(req.body.closingCash ?? s.expectedCash);
  s.closedAt = nowIso();
  pushAndBroadcastNotification(s.storeId || getStoreId(req), {
    type: 'SHIFT_CLOSED',
    title: 'Quan Thit • Đóng ca làm việc',
    message: `${actorUser.name} vừa chốt ca • Tiền thực kiểm ${s.closingCash.toLocaleString('vi-VN')}đ`,
    amount: s.closingCash,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: s.closedAt,
  });
  res.json(s);
});

// ======================== DEBTS ========================
api.get('/debts', (req, res) => res.json(paged(db.debts, req)));
api.post('/debts/pay', (req, res) => {
  const { customerId, supplierId, amount, note } = req.body;
  const val = Number(amount || 0);
  if (customerId) {
    const c = db.customers.find((x) => x.id === customerId);
    if (c) c.debt = Math.max(0, (c.debt || 0) - val);
    const tx = { id: uid(), type: 'CUSTOMER_PAYMENT', customerId, customerName: c?.name || '', amount: -val, balance: c?.debt || 0, note: note || 'Thu công nợ', createdAt: nowIso() };
    db.debts.unshift(tx);
    return res.json(tx);
  }
  if (supplierId) {
    const s = db.suppliers.find((x) => x.id === supplierId);
    if (s) s.debt = Math.max(0, (s.debt || 0) - val);
    const tx = { id: uid(), type: 'SUPPLIER_PAYMENT', supplierId, supplierName: s?.name || '', amount: -val, balance: s?.debt || 0, note: note || 'Trả nợ NCC', createdAt: nowIso() };
    db.debts.unshift(tx);
    return res.json(tx);
  }
  res.json({ ok: true });
});

// ======================== CASHBOOK (SỔ THU CHI THEO TỪNG NGƯỜI) ========================
function computeCashbookSummary(storeId) {
  const storeEntries = db.cashbook.filter((c) => !storeId || !c.storeId || c.storeId === storeId);
  const totalIncome = storeEntries
    .filter((c) => c.type === 'INCOME')
    .reduce((s, c) => s + Number(c.amount || 0), 0);
  const totalExpense = storeEntries
    .filter((c) => c.type === 'EXPENSE')
    .reduce((s, c) => s + Number(c.amount || 0), 0);
  const netCashflow = totalIncome - totalExpense;
  const salesRevenue = computeLiveMoneySummary(storeId).todayRevenue;
  const netProfit = salesRevenue + totalIncome - totalExpense;

  const personMap = new Map();
  for (const entry of storeEntries) {
    const key = String(entry.personName || 'Khác').trim() || 'Khác';
    const cur = personMap.get(key) || { personName: key, totalExpense: 0, totalIncome: 0, count: 0 };
    const amt = Number(entry.amount || 0);
    if (entry.type === 'INCOME') cur.totalIncome += amt;
    else cur.totalExpense += amt;
    cur.count += 1;
    personMap.set(key, cur);
  }
  const byPerson = [...personMap.values()].sort(
    (a, b) => (b.totalExpense + b.totalIncome) - (a.totalExpense + a.totalIncome),
  );

  return {
    totalIncome,
    totalExpense,
    netCashflow,
    salesRevenue,
    netProfit,
    byPerson,
  };
}

api.get('/cashbook', (req, res) => {
  const storeId = getStoreId(req);
  let list = db.cashbook.filter((c) => !storeId || !c.storeId || c.storeId === storeId);

  const typeFilter = String(req.query.type || '').trim().toUpperCase();
  if (typeFilter === 'INCOME' || typeFilter === 'EXPENSE') {
    list = list.filter((c) => c.type === typeFilter);
  }

  const personFilter = String(req.query.person || '').trim().toLowerCase();
  if (personFilter) {
    list = list.filter(
      (c) =>
        String(c.personName || '').toLowerCase().includes(personFilter) ||
        String(c.personId || '').toLowerCase() === personFilter,
    );
  }

  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    list = list.filter((c) =>
      `${c.category || ''} ${c.personName || ''} ${c.note || ''} ${c.method || ''} ${c.date || ''} ${c.amount || ''}`
        .toLowerCase()
        .includes(q),
    );
  }

  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.max(1, Number(req.query.limit || 200));
  const start = (page - 1) * limit;

  res.json({
    data: list.slice(start, start + limit),
    total: list.length,
    page,
    limit,
    summary: computeCashbookSummary(storeId),
  });
});

api.post('/cashbook', (req, res) => {
  const storeId = req.body?.storeId || getStoreId(req);
  const actorUser = getActorUser(req);
  const type = String(req.body?.type || 'EXPENSE').trim().toUpperCase();
  if (type !== 'INCOME' && type !== 'EXPENSE') {
    return res.status(400).json({ statusCode: 400, message: 'Loại phiếu phải là INCOME hoặc EXPENSE' });
  }
  const amount = Number(req.body?.amount || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ statusCode: 400, message: 'Số tiền phải lớn hơn 0' });
  }

  const method = String(req.body?.method || 'CASH').trim().toUpperCase() === 'VIETQR' ? 'VIETQR' : 'CASH';
  const personId = req.body?.personId || null;
  const linkedPerson = personId ? db.users.find((u) => u.id === personId) : null;
  const personName = String(req.body?.personName || linkedPerson?.name || actorUser.name).trim();
  const category = String(req.body?.category || (type === 'INCOME' ? 'Thu khác' : 'Chi khác')).trim();
  const note = String(req.body?.note || '').trim();
  const date = String(req.body?.date || nowIso().slice(0, 10)).trim();
  const createdAt = nowIso();

  const entry = {
    id: uid(),
    storeId,
    type,
    category,
    amount: Math.round(amount),
    method,
    personId: personId || linkedPerson?.id || null,
    personName,
    note,
    date,
    createdById: actorUser.id,
    createdByName: actorUser.name,
    createdAt,
  };
  db.cashbook.unshift(entry);

  const label = type === 'INCOME' ? 'Phiếu thu' : 'Phiếu chi';
  const sign = type === 'INCOME' ? '+' : '-';
  pushAndBroadcastNotification(storeId, {
    type: type === 'INCOME' ? 'CASHBOOK_INCOME' : 'CASHBOOK_EXPENSE',
    title: `Quan Thit • ${label} (${category})`,
    message: `${personName} ghi ${label.toLowerCase()} ${sign}${entry.amount.toLocaleString('vi-VN')}đ • ${category}${note ? ` (${note})` : ''}`,
    amount: entry.amount,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt,
  });

  res.status(201).json(entry);
});

function updateCashbookEntry(req, res) {
  const idx = db.cashbook.findIndex((c) => c.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy phiếu thu chi' });

  const current = db.cashbook[idx];
  const body = req.body || {};
  const nextType = body.type !== undefined ? String(body.type).trim().toUpperCase() : current.type;
  if (nextType !== 'INCOME' && nextType !== 'EXPENSE') {
    return res.status(400).json({ statusCode: 400, message: 'Loại phiếu phải là INCOME hoặc EXPENSE' });
  }
  const nextAmount = body.amount !== undefined ? Number(body.amount) : current.amount;
  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    return res.status(400).json({ statusCode: 400, message: 'Số tiền phải lớn hơn 0' });
  }
  const nextMethod = body.method !== undefined
    ? (String(body.method).trim().toUpperCase() === 'VIETQR' ? 'VIETQR' : 'CASH')
    : current.method;

  const updated = {
    ...current,
    type: nextType,
    category: body.category !== undefined ? String(body.category).trim() : current.category,
    amount: Math.round(nextAmount),
    method: nextMethod,
    personId: body.personId !== undefined ? body.personId : current.personId,
    personName: body.personName !== undefined ? String(body.personName).trim() : current.personName,
    note: body.note !== undefined ? String(body.note).trim() : current.note,
    date: body.date !== undefined ? String(body.date).trim() : current.date,
    updatedAt: nowIso(),
  };
  db.cashbook[idx] = updated;
  realtime.to(`store:${updated.storeId || 'store-1'}`).emit('sync.money', computeLiveMoneySummary(updated.storeId || 'store-1'));
  res.json(updated);
}

api.patch('/cashbook/:id', updateCashbookEntry);
api.put('/cashbook/:id', updateCashbookEntry);

api.delete('/cashbook/:id', (req, res) => {
  const idx = db.cashbook.findIndex((c) => c.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy phiếu thu chi' });
  const [removed] = db.cashbook.splice(idx, 1);
  realtime.to(`store:${removed.storeId || 'store-1'}`).emit('sync.money', computeLiveMoneySummary(removed.storeId || 'store-1'));
  res.json({ deleted: true, id: removed.id });
});

// ======================== STAFF PAYROLL (TÍNH LƯƠNG TỪNG NHÂN VIÊN) ========================
const VALID_SALARY_TYPES = ['THEO_CA', 'THEO_NGAY', 'THEO_GIO', 'CO_DINH'];
const DEFAULT_PAYROLL_MONTH = '2026-12';

function computePayrollTotal(p) {
  const salaryType = VALID_SALARY_TYPES.includes(p.salaryType) ? p.salaryType : 'THEO_CA';
  const baseRate = Math.max(0, Number(p.baseRate || 0));
  const workUnits = Math.max(0, Number(p.workUnits || 0));
  const bonus = Math.max(0, Number(p.bonus || 0));
  const allowance = Math.max(0, Number(p.allowance || 0));
  const advance = Math.max(0, Number(p.advance || 0));
  const penalty = Math.max(0, Number(p.penalty || 0));
  const basePay = salaryType === 'CO_DINH' ? baseRate : baseRate * workUnits;
  return Math.max(0, Math.round(basePay + bonus + allowance - advance - penalty));
}

function defaultPayrollConfigForUser(user, month) {
  const existingTemplate = db.payrolls.find((p) => p.userId === user.id && p.month === DEFAULT_PAYROLL_MONTH);
  if (existingTemplate) {
    return {
      salaryType: existingTemplate.salaryType,
      baseRate: existingTemplate.baseRate,
      workUnits: existingTemplate.workUnits,
      bonus: existingTemplate.bonus,
      allowance: existingTemplate.allowance,
      advance: existingTemplate.advance,
      penalty: existingTemplate.penalty,
      note: existingTemplate.note || '',
    };
  }
  if (user.role === 'OWNER') {
    return { salaryType: 'CO_DINH', baseRate: 15000000, workUnits: 26, bonus: 0, allowance: 0, advance: 0, penalty: 0, note: 'Lương cố định chủ quán' };
  }
  if (user.role === 'MANAGER') {
    return { salaryType: 'CO_DINH', baseRate: 9000000, workUnits: 26, bonus: 0, allowance: 500000, advance: 0, penalty: 0, note: 'Quản lý ca tối ngoài sân' };
  }
  return { salaryType: 'THEO_CA', baseRate: 250000, workUnits: 0, bonus: 0, allowance: 0, advance: 0, penalty: 0, note: `Bảng lương tháng ${month}` };
}

function ensurePayrollEntriesForMonth(month, storeId = 'store-1') {
  const targetMonth = String(month || DEFAULT_PAYROLL_MONTH).trim();
  for (const user of db.users) {
    if (user.active === false) continue;
    const existing = db.payrolls.find((p) => p.userId === user.id && p.month === targetMonth);
    if (!existing) {
      const defaults = defaultPayrollConfigForUser(user, targetMonth);
      const entry = {
        id: `pay-${targetMonth}-${user.id}`,
        storeId,
        userId: user.id,
        staffName: user.name || user.fullName || 'Nhân viên',
        staffPhone: user.phone || '',
        role: user.role || 'CASHIER',
        month: targetMonth,
        salaryType: defaults.salaryType,
        baseRate: defaults.baseRate,
        workUnits: defaults.workUnits,
        bonus: defaults.bonus,
        allowance: defaults.allowance,
        advance: defaults.advance,
        penalty: defaults.penalty,
        totalSalary: 0,
        status: 'DRAFT',
        paidAt: null,
        paidMethod: null,
        cashbookId: null,
        note: defaults.note,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      entry.totalSalary = computePayrollTotal(entry);
      db.payrolls.push(entry);
    } else if (existing.status !== 'PAID') {
      existing.staffName = user.name || user.fullName || existing.staffName;
      existing.staffPhone = user.phone || existing.staffPhone;
      existing.role = user.role || existing.role;
      existing.totalSalary = computePayrollTotal(existing);
    }
  }
}

api.get('/payroll', (req, res) => {
  const storeId = getStoreId(req);
  const month = String(req.query.month || DEFAULT_PAYROLL_MONTH).trim() || DEFAULT_PAYROLL_MONTH;
  ensurePayrollEntriesForMonth(month, storeId);

  const monthAll = db.payrolls.filter((p) => p.month === month);
  let list = monthAll;
  const statusFilter = String(req.query.status || '').trim().toUpperCase();
  if (statusFilter === 'DRAFT' || statusFilter === 'PAID') {
    list = list.filter((p) => p.status === statusFilter);
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    list = list.filter((p) =>
      `${p.staffName || ''} ${p.staffPhone || ''} ${p.role || ''} ${p.note || ''}`
        .toLowerCase()
        .includes(q),
    );
  }

  const totalPayroll = monthAll.reduce((s, p) => s + Number(p.totalSalary || 0), 0);
  const totalPaid = monthAll
    .filter((p) => p.status === 'PAID')
    .reduce((s, p) => s + Number(p.totalSalary || 0), 0);
  const totalUnpaid = monthAll
    .filter((p) => p.status !== 'PAID')
    .reduce((s, p) => s + Number(p.totalSalary || 0), 0);

  res.json({
    data: list,
    month,
    total: list.length,
    summary: {
      totalPayroll,
      totalPaid,
      totalUnpaid,
      staffCount: monthAll.length,
    },
  });
});

api.post('/payroll', (req, res) => {
  const storeId = req.body?.storeId || getStoreId(req);
  const body = req.body || {};
  const month = String(body.month || DEFAULT_PAYROLL_MONTH).trim() || DEFAULT_PAYROLL_MONTH;
  const salaryType = String(body.salaryType || 'THEO_CA').trim().toUpperCase();
  if (!VALID_SALARY_TYPES.includes(salaryType)) {
    return res.status(400).json({
      statusCode: 400,
      message: `Hình thức lương không hợp lệ. Hỗ trợ: ${VALID_SALARY_TYPES.join(', ')}`,
    });
  }

  const linkedUser = body.userId ? db.users.find((u) => u.id === body.userId) : null;
  const existing = body.userId
    ? db.payrolls.find((p) => p.userId === body.userId && p.month === month)
    : null;

  if (existing) {
    existing.staffName = String(body.staffName || linkedUser?.name || existing.staffName).trim();
    existing.staffPhone = body.staffPhone !== undefined ? String(body.staffPhone).trim() : (linkedUser?.phone || existing.staffPhone);
    existing.role = body.role || linkedUser?.role || existing.role;
    existing.salaryType = salaryType;
    existing.baseRate = Math.max(0, Number(body.baseRate ?? existing.baseRate));
    existing.workUnits = Math.max(0, Number(body.workUnits ?? existing.workUnits));
    existing.bonus = Math.max(0, Number(body.bonus ?? existing.bonus));
    existing.allowance = Math.max(0, Number(body.allowance ?? existing.allowance));
    existing.advance = Math.max(0, Number(body.advance ?? existing.advance));
    existing.penalty = Math.max(0, Number(body.penalty ?? existing.penalty));
    if (body.note !== undefined) existing.note = String(body.note).trim();
    existing.totalSalary = computePayrollTotal(existing);
    existing.updatedAt = nowIso();
    return res.status(200).json(existing);
  }

  const staffName = String(body.staffName || linkedUser?.name || '').trim();
  if (!staffName) {
    return res.status(400).json({ statusCode: 400, message: 'Tên nhân viên không được để trống' });
  }

  const entry = {
    id: uid(),
    storeId,
    userId: linkedUser?.id || body.userId || null,
    staffName,
    staffPhone: String(body.staffPhone || linkedUser?.phone || '').trim(),
    role: body.role || linkedUser?.role || 'CASHIER',
    month,
    salaryType,
    baseRate: Math.max(0, Number(body.baseRate || 0)),
    workUnits: Math.max(0, Number(body.workUnits || 0)),
    bonus: Math.max(0, Number(body.bonus || 0)),
    allowance: Math.max(0, Number(body.allowance || 0)),
    advance: Math.max(0, Number(body.advance || 0)),
    penalty: Math.max(0, Number(body.penalty || 0)),
    totalSalary: 0,
    status: 'DRAFT',
    paidAt: null,
    paidMethod: null,
    cashbookId: null,
    note: String(body.note || '').trim(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  entry.totalSalary = computePayrollTotal(entry);
  db.payrolls.push(entry);
  res.status(201).json(entry);
});

function updatePayrollEntry(req, res) {
  const entry = db.payrolls.find((p) => p.id === req.params.id);
  if (!entry) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bảng lương nhân viên' });

  const body = req.body || {};
  if (body.salaryType !== undefined) {
    const nextType = String(body.salaryType).trim().toUpperCase();
    if (!VALID_SALARY_TYPES.includes(nextType)) {
      return res.status(400).json({
        statusCode: 400,
        message: `Hình thức lương không hợp lệ. Hỗ trợ: ${VALID_SALARY_TYPES.join(', ')}`,
      });
    }
    entry.salaryType = nextType;
  }
  if (body.staffName !== undefined) entry.staffName = String(body.staffName).trim() || entry.staffName;
  if (body.staffPhone !== undefined) entry.staffPhone = String(body.staffPhone).trim();
  if (body.role !== undefined) entry.role = String(body.role).trim() || entry.role;
  if (body.baseRate !== undefined) entry.baseRate = Math.max(0, Number(body.baseRate || 0));
  if (body.workUnits !== undefined) entry.workUnits = Math.max(0, Number(body.workUnits || 0));
  if (body.bonus !== undefined) entry.bonus = Math.max(0, Number(body.bonus || 0));
  if (body.allowance !== undefined) entry.allowance = Math.max(0, Number(body.allowance || 0));
  if (body.advance !== undefined) entry.advance = Math.max(0, Number(body.advance || 0));
  if (body.penalty !== undefined) entry.penalty = Math.max(0, Number(body.penalty || 0));
  if (body.note !== undefined) entry.note = String(body.note).trim();
  if (body.status === 'DRAFT' || body.status === 'PAID') entry.status = body.status;

  entry.totalSalary = computePayrollTotal(entry);
  entry.updatedAt = nowIso();
  res.json(entry);
}

api.patch('/payroll/:id', updatePayrollEntry);
api.put('/payroll/:id', updatePayrollEntry);

api.delete('/payroll/:id', (req, res) => {
  const idx = db.payrolls.findIndex((p) => p.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bảng lương nhân viên' });
  const [removed] = db.payrolls.splice(idx, 1);
  res.json({ deleted: true, id: removed.id });
});

api.post('/payroll/:id/pay', (req, res) => {
  const entry = db.payrolls.find((p) => p.id === req.params.id);
  if (!entry) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bảng lương nhân viên' });
  if (entry.status === 'PAID') {
    return res.status(400).json({ statusCode: 400, message: 'Nhân viên này đã được thanh toán lương trong tháng' });
  }

  const actorUser = getActorUser(req);
  const storeId = entry.storeId || getStoreId(req);
  const method = String(req.body?.method || 'CASH').trim().toUpperCase() === 'VIETQR' ? 'VIETQR' : 'CASH';
  const payNote = String(req.body?.note || '').trim();
  const paidAt = nowIso();

  entry.totalSalary = computePayrollTotal(entry);
  entry.status = 'PAID';
  entry.paidAt = paidAt;
  entry.paidMethod = method;
  if (payNote) {
    entry.note = entry.note ? `${entry.note} | ${payNote}` : payNote;
  }
  entry.updatedAt = paidAt;

  const cashbookEntry = {
    id: uid(),
    storeId,
    type: 'EXPENSE',
    category: 'Trả lương nhân viên',
    amount: entry.totalSalary,
    method,
    personId: entry.userId || null,
    personName: entry.staffName,
    note: payNote || `Trả lương tháng ${entry.month} - ${entry.staffName}`,
    date: paidAt.slice(0, 10),
    payrollId: entry.id,
    createdById: actorUser.id,
    createdByName: actorUser.name,
    createdAt: paidAt,
  };
  db.cashbook.unshift(cashbookEntry);
  entry.cashbookId = cashbookEntry.id;

  const methodLabel = method === 'VIETQR' ? 'Chuyển khoản VietQR' : 'Tiền mặt';
  pushAndBroadcastNotification(storeId, {
    type: 'PAYROLL_PAID',
    title: `Quan Thit • Trả lương nhân viên (${entry.staffName})`,
    message: `${actorUser.name} đã trả lương tháng ${entry.month} cho ${entry.staffName}: ${entry.totalSalary.toLocaleString('vi-VN')}đ (${methodLabel})`,
    amount: entry.totalSalary,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: paidAt,
  });

  res.json({ ok: true, payroll: entry, cashbookEntry });
});

// ======================== NOTIFICATIONS & REALTIME MONEY SYNC ========================
api.get('/notifications', (req, res) => {
  const storeId = getStoreId(req);
  const limit = Math.max(1, Math.min(100, Number(req.query.limit || 100)));
  const list = db.notifications.filter((n) => !storeId || !n.storeId || n.storeId === storeId);
  res.json({ data: list.slice(0, limit), total: list.length });
});

api.get('/sync/realtime-state', (req, res) => {
  const storeId = getStoreId(req);
  const money = computeLiveMoneySummary(storeId);
  const notifications = db.notifications
    .filter((n) => !storeId || !n.storeId || n.storeId === storeId)
    .slice(0, 50);
  res.json({
    money,
    notifications,
    occupiedTables: money.occupiedTables,
    activeTakeawayCount: money.activeTakeawayCount,
    serverTime: nowIso(),
  });
});

// ======================== REPORTS ========================
api.get('/reports/summary', (req, res) => {
  const storeId = getStoreId(req);
  const money = computeLiveMoneySummary(storeId);
  const revenue = money.todayRevenue;
  const ordersCount = money.paidOrdersCount;
  const profit = Math.round(revenue * 0.36);
  const totalDebt = db.customers.reduce((s, c) => s + (c.debt || 0), 0);
  res.json({
    revenue,
    todayRevenue: money.todayRevenue,
    ordersCount,
    paidOrdersCount: money.paidOrdersCount,
    pendingOrdersCount: money.pendingOrdersCount,
    totalOrdersCount: money.ordersCount,
    profit,
    avgOrderValue: ordersCount ? Math.round(revenue / ordersCount) : 0,
    totalDebt,
    cashTotal: money.cashTotal,
    vietqrTotal: money.vietqrTotal,
    cardTotal: money.cardTotal,
    debtTotal: money.debtTotal,
    totalPaid: money.totalPaid,
    pendingAmount: money.totalPending,
    totalPending: money.totalPending,
    occupiedTables: money.occupiedTables,
    totalTables: money.totalTables,
    activeTakeawayCount: money.activeTakeawayCount,
    einvoicesIssued: db.einvoices.length,
    updatedAt: money.updatedAt,
  });
});

api.get('/reports/sales-by-day', (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const todayRev = db.orders.filter((o) => o.status === 'PAID').reduce((s, o) => s + o.total, 0);
  res.json([
    { date: '2026-12-20', revenue: 6850000, orders: 18 },
    { date: '2026-12-21', revenue: 8420000, orders: 22 },
    { date: '2026-12-22', revenue: 7150000, orders: 19 },
    { date: '2026-12-23', revenue: 9890000, orders: 26 },
    { date: '2026-12-24', revenue: 12640000, orders: 34 },
    { date: today, revenue: todayRev, orders: db.orders.filter((o) => o.status === 'PAID').length },
  ]);
});

api.get('/reports/top-products', (_req, res) => {
  const map = new Map();
  for (const o of db.orders.filter((x) => x.status === 'PAID')) {
    for (const it of o.items) {
      const cur = map.get(it.productId) || { productId: it.productId, name: it.productName, qty: 0, revenue: 0 };
      cur.qty += it.qty;
      cur.revenue += it.total;
      map.set(it.productId, cur);
    }
  }
  res.json([...map.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10));
});

api.get('/reports/inventory-value', (req, res) => {
  const storeId = getStoreId(req);
  const items = db.inventory.filter((i) => i.storeId === storeId);
  let totalQty = 0;
  let totalCostValue = 0;
  let totalRetailValue = 0;
  for (const i of items) {
    const p = db.products.find((x) => x.id === i.productId);
    if (!p || p.trackStock === false) continue;
    totalQty += i.qty;
    totalCostValue += i.qty * (p.cost || 0);
    totalRetailValue += i.qty * (p.price || 0);
  }
  res.json({ totalQty, totalCostValue, totalRetailValue, skuCount: items.length });
});

// ======================== SYNC & DEVICES ========================
api.post('/sync/push', (req, res) => {
  const synced = [];
  for (const o of req.body?.orders || []) {
    if (!db.orders.find((x) => x.clientId === o.clientId)) {
      db.orders.unshift({ ...o, id: uid(), code: `QT${orderSeq++}`, status: 'PAID', createdAt: nowIso() });
    }
    synced.push(o.clientId);
  }
  res.json({ syncedOrders: synced, syncedCustomers: [] });
});

api.get('/sync/pull', (_req, res) => {
  res.json({
    products: db.products,
    customers: db.customers,
    categories: db.categories,
    areas: db.areas,
    tables: db.tables.map(enrichTable),
    einvoiceConfig: db.einvoiceConfig,
    serverTime: nowIso(),
  });
});

api.post('/devices', (req, res) => res.json({ id: uid(), ...req.body }));

// ======================== ROUTE ALIASES FOR WEB POS COMPATIBILITY ========================
api.get('/einvoices/config', (_req, res) => {
  res.json({
    ...db.einvoiceConfig,
    symbol: db.einvoiceConfig.symbol || db.einvoiceConfig.serial || '1C26TQT',
    templateNo: db.einvoiceConfig.templateNo || db.einvoiceConfig.templateCode || '1',
    signatureType: db.einvoiceConfig.signatureType || 'HSM_CLOUD',
  });
});

api.put('/einvoices/config', (req, res) => {
  Object.assign(db.einvoiceConfig, req.body, {
    serial: req.body?.symbol || req.body?.serial || db.einvoiceConfig.serial,
    templateCode: req.body?.templateNo || req.body?.templateCode || db.einvoiceConfig.templateCode,
    connected: req.body?.connected !== undefined ? Boolean(req.body.connected) : true,
  });
  res.json({
    ...db.einvoiceConfig,
    symbol: db.einvoiceConfig.symbol || db.einvoiceConfig.serial,
    templateNo: db.einvoiceConfig.templateNo || db.einvoiceConfig.templateCode,
  });
});

api.get('/einvoices', (req, res) => {
  const list = db.einvoices.map((inv) => ({
    ...inv,
    symbol: inv.symbol || inv.serial || '1C26TQT',
    templateNo: inv.templateNo || inv.templateCode || '1',
  }));
  res.json(paged(list, req));
});

api.post('/einvoices/issue', (req, res) => {
  const order = db.orders.find((o) => o.id === req.body?.orderId);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  const inv = issueEInvoiceForOrder(order, req.body || {});
  res.status(201).json({
    ...inv,
    symbol: inv.symbol || inv.serial || '1C26TQT',
    templateNo: inv.templateNo || inv.templateCode || '1',
  });
});

api.post('/tables/:id/kitchen', (req, res) => {
  const table = db.tables.find((t) => t.id === req.params.id);
  const order = table?.activeOrderId ? db.orders.find((o) => o.id === table.activeOrderId) : null;
  if (!order) return res.status(400).json({ statusCode: 400, message: 'Bàn chưa có đơn để gửi bếp' });
  const actorUser = getActorUser(req);
  order.items.forEach((it) => { it.kitchenStatus = 'SENT'; it.kitchenSentAt = nowIso(); });
  const ticket = createKitchenTicket(order, order.items, actorUser, req.body?.note);
  realtime.to(`store:${order.storeId}`).emit('kitchen.sent', { tableName: table.name, orderCode: order.code, ticket });
  res.json({ ok: true, ticket });
});

api.post('/tables/:id/transfer', (req, res) => {
  const from = db.tables.find((t) => t.id === req.params.id);
  const to = db.tables.find((t) => t.id === req.body?.targetTableId);
  if (!from || !to || !from.activeOrderId) return res.status(400).json({ statusCode: 400, message: 'Không thể chuyển bàn' });
  const order = db.orders.find((o) => o.id === from.activeOrderId);
  if (order) { order.tableId = to.id; order.tableName = to.name; }
  to.status = 'OCCUPIED'; to.activeOrderId = from.activeOrderId; to.openedAt = from.openedAt || nowIso();
  from.status = 'EMPTY'; from.activeOrderId = null; from.openedAt = null;
  emitTableUpdated(from); emitTableUpdated(to);
  res.json({ ok: true, from: enrichTable(from), to: enrichTable(to) });
});

api.post('/tables/:id/merge', (req, res) => {
  const target = db.tables.find((t) => t.id === req.params.id);
  const sources = (req.body?.sourceTableIds || []).map((id) => db.tables.find((t) => t.id === id)).filter(Boolean);
  if (!target || !target.activeOrderId || !sources.length) return res.status(400).json({ statusCode: 400, message: 'Chọn ít nhất 1 bàn để gộp' });
  const targetOrder = db.orders.find((o) => o.id === target.activeOrderId);
  for (const src of sources) {
    if (src.id === target.id || !src.activeOrderId) continue;
    const srcOrder = db.orders.find((o) => o.id === src.activeOrderId);
    if (srcOrder && targetOrder) {
      targetOrder.items.push(...srcOrder.items);
      srcOrder.status = 'CANCELLED';
      srcOrder.note = `Đã gộp sang ${target.name}`;
    }
    src.status = 'EMPTY'; src.activeOrderId = null; src.openedAt = null;
    emitTableUpdated(src);
  }
  if (targetOrder) recalculateOrderTotals(targetOrder);
  emitTableUpdated(target);
  res.json({ ok: true, target: enrichTable(target) });
});

api.post('/tables/:id/split', (req, res) => {
  const from = db.tables.find((t) => t.id === req.params.id);
  const fromOrder = from?.activeOrderId ? db.orders.find((o) => o.id === from.activeOrderId) : null;
  if (!from || !fromOrder) return res.status(400).json({ statusCode: 400, message: 'Không tìm thấy đơn để tách' });
  const to = req.body?.targetTableId ? db.tables.find((t) => t.id === req.body.targetTableId) : null;
  const splitItems = [];
  for (const spec of req.body?.items || []) {
    const idx = fromOrder.items.findIndex((it) => it.id === (spec.orderItemId || spec.itemId));
    if (idx < 0) continue;
    const item = fromOrder.items[idx];
    const take = Math.min(item.qty, Number(spec.qty || 0));
    if (take <= 0) continue;
    splitItems.push({ ...item, id: uid(), qty: take, total: Math.max(0, (item.price + (item.modifierTotal || 0)) * take) });
    item.qty -= take;
    if (item.qty <= 0) fromOrder.items.splice(idx, 1);
    else item.total = Math.max(0, (item.price + (item.modifierTotal || 0)) * item.qty - (item.discount || 0));
  }
  if (!splitItems.length) return res.status(400).json({ statusCode: 400, message: 'Chưa chọn món để tách' });
  recalculateOrderTotals(fromOrder);
  const actorUser = getActorUser(req);
  const newOrder = {
    id: uid(),
    code: `QT${orderSeq++}`,
    storeId: fromOrder.storeId,
    tableId: to?.id || null,
    tableName: to?.name || `${from.name} (Tách)`,
    createdById: actorUser.id,
    createdByName: actorUser.name,
    createdByRole: actorUser.role,
    status: 'PENDING_PAYMENT',
    subtotal: 0,
    discount: 0,
    total: 0,
    paid: 0,
    debt: 0,
    note: `Tách từ ${from.name}`,
    items: splitItems,
    payments: [],
    createdAt: nowIso(),
  };
  recalculateOrderTotals(newOrder);
  db.orders.unshift(newOrder);
  if (to) { to.status = 'OCCUPIED'; to.activeOrderId = newOrder.id; to.openedAt = nowIso(); emitTableUpdated(to); }
  if (!fromOrder.items.length) { fromOrder.status = 'CANCELLED'; from.status = 'EMPTY'; from.activeOrderId = null; from.openedAt = null; }
  emitTableUpdated(from);
  res.status(201).json({ ok: true, from: enrichTable(from), newOrder });
});

api.post('/orders/:id/items', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  const actorUser = getActorUser(req);
  const rawItems = Array.isArray(req.body?.items)
    ? req.body.items
    : (req.body?.productName || req.body?.productId ? [req.body] : []);
  const sendToKitchen = Boolean(req.body?.sendToKitchen);
  const newItems = rawItems.map((it) => buildOrderItem(it, { sendToKitchen }));
  order.items.push(...newItems);
  recalculateOrderTotals(order);
  deductInventoryForItems(order.storeId, newItems);
  const table = db.tables.find((t) => t.activeOrderId === order.id);
  if (table) emitTableUpdated(table);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  const addedQty = newItems.reduce((s, i) => s + Number(i.qty || 0), 0);
  const placeLabel = formatOrderPlaceLabel(order);
  pushAndBroadcastNotification(order.storeId, {
    type: 'ORDER_ITEMS_ADDED',
    title: `Quan Thit • Thêm món (${placeLabel})`,
    message: `${actorUser.name} vừa thêm ${addedQty} món cho ${placeLabel} (#${order.code}) — Tổng ${order.total.toLocaleString('vi-VN')}đ`,
    amount: order.total,
    orderId: order.id,
    orderCode: order.code,
    tableName: isTakeawayOrder(order)
      ? `Mang về${order.takeawayCode ? ` #${order.takeawayCode}` : ''}`
      : (order.tableName || 'Mang về'),
    orderType: order.orderType || (isTakeawayOrder(order) ? 'TAKEAWAY' : 'DINE_IN'),
    actorName: actorUser.name,
    actorRole: actorUser.role,
  });
  res.json(order);
});

api.post('/orders/:id/kitchen', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  const actorUser = getActorUser(req);
  order.items.forEach((it) => { it.kitchenStatus = 'SENT'; it.kitchenSentAt = nowIso(); });
  const ticket = createKitchenTicket(order, order.items, actorUser, req.body?.note);
  realtime.to(`store:${order.storeId}`).emit('kitchen.sent', { tableName: order.tableName, orderCode: order.code, ticket });
  res.json({ ok: true, ticket });
});

app.use('/api/v1', api);

// Serve Web POS build
app.use(express.static(WEB_DIST));
app.get('*', (_req, res) => {
  res.sendFile(path.join(WEB_DIST, 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n=============================================================`);
  console.log(`  Quan Thit POS DEMO đang chạy!`);
  console.log(`  Web POS (PC & Mobile): http://localhost:${PORT}`);
  console.log(`  Tài khoản đăng nhập:   admin@demo.vn / 123456`);
  console.log(`  VietQR MB Bank:        6522082003 (BUI VAN DAT)`);
  console.log(`  Sơ đồ bàn:             15 bàn (Ngoài sân — Bàn 01 → Bàn 15)`);
  console.log(`  Thực đơn:              Món nướng & Đồ uống (17 món)`);
  console.log(`  Sổ Thu Chi & Lương:    /api/v1/cashbook & /api/v1/payroll`);
  console.log(`  Hóa đơn điện tử NĐ70:  MobiFone / CyberLotus / XCyber / VNPT / Viettel`);
  console.log(`  VietQR Demo:           Tự động xác nhận, phát loa & trống bàn sau 6s!`);
  console.log(`=============================================================\n`);
});
