/**
 * Quan Thit POS — Demo Server (Chạy thử đầy đủ tính năng không cần PostgreSQL/Redis/Docker)
 * Phục vụ đồng thời:
 *   - Web POS & Quản trị (từ ../web/dist) tại http://localhost:3000
 *   - REST API /api/v1/* (Sơ đồ bàn, Thực đơn, Chuyển/Gộp/Tách bàn, Topping/Modifiers,
 *     Gửi bếp, Sổ Thu Chi theo từng người, Tính lương từng nhân viên, Hóa đơn điện tử NĐ70,
 *     VietQR tĩnh & động)
 *   - Socket.IO /realtime + VietQR EMVCo thật
 *   - Khởi tạo sạch: chỉ có tài khoản Chủ sở hữu (OWNER), 1 cơ sở, 2 danh mục trống & ngân hàng tùy cấu hình
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

let Pool = null;
try {
  ({ Pool } = require('pg'));
} catch {
  Pool = null;
}

const { generateVietQr } = require('./dist/common/utils/vietqr');
const { buildPaymentSpeechText } = require('./dist/common/utils/vietnamese-number');

const PORT = Number(process.env.PORT || process.env.DEMO_PORT || 3000);
const WEB_DIST = path.resolve(__dirname, '../web/dist');
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'quanthit-db.json');

const pgPool = process.env.DATABASE_URL && Pool
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 10000,
      statement_timeout: 15000,
      ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    })
  : null;
if (pgPool) {
  pgPool.on('error', (err) => {
    console.error('[QUAN THIT DB] Lỗi kết nối PostgreSQL nền:', err?.message || err);
  });
}
let pgReady = false;
if ((process.env.RENDER || process.env.DATABASE_URL || process.env.POS_REQUIRE_PG === '1') && !pgPool) {
  throw Error('Cần DATABASE_URL và gói pg. Không khởi động với tệp tạm.');
}
const posStorage = pgPool && require('./pos-storage.cjs').storage(pgPool, serializeDbState);

const app = express();
app.disable('x-powered-by');
app.set('json replacer',(key,value)=>['webhookSecret','secretKey','apiKey','password'].includes(key)?undefined:value);
const allowedOrigins = new Set((process.env.POS_ALLOWED_ORIGINS || '').split(',').map(s=>s.trim()).filter(Boolean));
function allowedOrigin(origin,host) {
  if (!origin || allowedOrigins.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.host===host && (url.protocol==='https:' || (!process.env.RENDER && url.protocol==='http:'));
  } catch { return false; }
}
app.use((req,res,next)=>{
  res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'self'"});
  if (process.env.RENDER) res.set('Strict-Transport-Security','max-age=31536000');
  if (!allowedOrigin(req.headers.origin,req.headers.host)) return res.sendStatus(403);
  res.vary('Origin');
  if (req.headers.origin) res.header('Access-Control-Allow-Origin',req.headers.origin);
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Store-Id');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use('/api/v1/admin/restore',express.json({limit:'25mb'}));
app.use(express.json({limit:'2mb'}));
const server = http.createServer(app);
const io = new Server(server, {
  allowRequest:(req,done)=>done(null,allowedOrigin(req.headers.origin,req.headers.host)),
});

const realtime = io.of('/realtime');
const connectedDevices = new Map();

function getOnlineDevices(storeId) {
  const uniqueDevices = [];
  for (const device of connectedDevices.values()) {
    if (!storeId || device.storeId === storeId) {
      uniqueDevices.push({ ...device });
    }
  }
  return {
    count: uniqueDevices.length,
    devices: uniqueDevices,
    updatedAt: nowIso(),
  };
}

function broadcastOnlineDevices(storeId) {
  const targetStoreId = storeId || 'store-1';
  const payload = getOnlineDevices(targetStoreId);
  realtime.to(`store:${targetStoreId}`).emit('devices.online', payload);
  return payload;
}

realtime.on('connection', (socket) => {
  const initialStoreId = String(socket.handshake.auth?.storeId || socket.handshake.query?.storeId || 'store-1');
  const rawToken =
    socket.handshake.auth?.token ||
    socket.handshake.query?.token ||
    socket.handshake.headers?.authorization ||
    '';
  const user = resolveUserFromToken(rawToken);

  if (!user || !canAccess(user,initialStoreId)) return socket.disconnect(true);
  socket.data.session = extractToken(rawToken);
  const expiry = setInterval(()=>{if (!resolveUserFromToken(rawToken)) socket.disconnect(true);},30000);
  socket.once('disconnect',()=>clearInterval(expiry));
  connectedDevices.set(socket.id, {
    socketId: socket.id,
    storeId: initialStoreId,
    userId: user?.id || null,
    userName: user?.name || 'Khách / Chưa đăng nhập',
    userRole: user?.role || 'GUEST',
    connectedAt: nowIso(),
  });

  socket.join(`store:${initialStoreId}`);
  socket.emit('sync.money', computeLiveMoneySummary(initialStoreId));
  broadcastOnlineDevices(initialStoreId);

  const joinStore = (payload) => {
    const current = connectedDevices.get(socket.id);
    const nextStoreId = String(payload?.storeId || current?.storeId || 'store-1');
    const prevStoreId = current?.storeId || initialStoreId;
    const nextUser = resolveUserFromToken(rawToken);
    if (!nextUser || !canAccess(nextUser,nextStoreId)) return socket.disconnect(true);

    if (prevStoreId && prevStoreId !== nextStoreId) {
      socket.leave(`store:${prevStoreId}`);
    }
    socket.join(`store:${nextStoreId}`);

    connectedDevices.set(socket.id, {
      socketId: socket.id,
      storeId: nextStoreId,
      userId: nextUser ? nextUser.id : (current?.userId || null),
      userName: nextUser ? nextUser.name : (current?.userName || 'Khách / Chưa đăng nhập'),
      userRole: nextUser ? nextUser.role : (current?.userRole || 'GUEST'),
      connectedAt: current?.connectedAt || nowIso(),
    });

    socket.emit('sync.money', computeLiveMoneySummary(nextStoreId));
    broadcastOnlineDevices(nextStoreId);
    if (prevStoreId && prevStoreId !== nextStoreId) {
      broadcastOnlineDevices(prevStoreId);
    }
  };
  socket.on('join',joinStore);
  socket.on('join.store',joinStore);

  socket.on('disconnect', () => {
    const info = connectedDevices.get(socket.id);
    connectedDevices.delete(socket.id);
    if (info?.storeId) {
      broadcastOnlineDevices(info.storeId);
    }
  });
});

// ======================== DỮ LIỆU QUAN THIT (AUTO-PERSIST DISK) ========================
const nowIso = () => new Date(Date.now()).toISOString();
const uid = () => crypto.randomUUID();

const VALID_EINVOICE_PROVIDERS = ['MOBIFONE', 'CYBER_LOTUS', 'XCYBER', 'VNPT', 'VIETTEL'];

const OFFICIAL_CATEGORIES = [
  { id: 'cat-1', name: 'Món nướng', sortOrder: 1 },
  { id: 'cat-3', name: 'Combo nướng', sortOrder: 2 },
  { id: 'cat-4', name: 'Đồ ăn kèm', sortOrder: 3 },
  { id: 'cat-2', name: 'Đồ uống', sortOrder: 4 },
];

const OFFICIAL_MENU_PRODUCTS = [
  // 1. MÓN NƯỚNG (nhỏ / to)
  { id: 'prod-qt-mn01', sku: 'QT-MN01', name: 'Bò nhỏ', price: 89000, cost: 45000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn02', sku: 'QT-MN02', name: 'Bò to', price: 178000, cost: 90000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn03', sku: 'QT-MN03', name: 'Nầm nhỏ', price: 79000, cost: 40000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn04', sku: 'QT-MN04', name: 'Nầm to', price: 158000, cost: 80000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn05', sku: 'QT-MN05', name: 'Vai nhỏ', price: 89000, cost: 45000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn06', sku: 'QT-MN06', name: 'Vai to', price: 178000, cost: 90000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn07', sku: 'QT-MN07', name: 'Diềm nhỏ', price: 79000, cost: 40000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn08', sku: 'QT-MN08', name: 'Diềm to', price: 158000, cost: 80000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn09', sku: 'QT-MN09', name: 'Dẻ sườn nhỏ', price: 79000, cost: 40000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn10', sku: 'QT-MN10', name: 'Dẻ sườn to', price: 158000, cost: 80000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn11', sku: 'QT-MN11', name: 'U hoa nhỏ', price: 99000, cost: 50000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn12', sku: 'QT-MN12', name: 'U hoa to', price: 198000, cost: 100000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn13', sku: 'QT-MN13', name: 'Ba chỉ nhỏ', price: 69000, cost: 34000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn14', sku: 'QT-MN14', name: 'Ba chỉ to', price: 138000, cost: 68000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn15', sku: 'QT-MN15', name: 'Nọng nhỏ', price: 69000, cost: 34000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn16', sku: 'QT-MN16', name: 'Nọng to', price: 138000, cost: 68000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn17', sku: 'QT-MN17', name: 'Má heo nhỏ', price: 69000, cost: 34000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn18', sku: 'QT-MN18', name: 'Má heo to', price: 138000, cost: 68000, unit: 'Đĩa', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },
  { id: 'prod-qt-mn19', sku: 'QT-MN19', name: 'Rau củ nướng', price: 20000, cost: 8000, unit: 'Set', categoryId: 'cat-1', categoryName: 'Món nướng', trackStock: false },

  // 2. COMBO NƯỚNG
  { id: 'prod-qt-cb01', sku: 'QT-CB01', name: 'Combo 2 người', price: 299000, cost: 150000, unit: 'Combo', categoryId: 'cat-3', categoryName: 'Combo nướng', trackStock: false, description: '1 thịt bò, 2 thịt lợn, 1 bánh mì bơ mật ong, 1 kim chi, 2 lon nước / 1 bình sâm dứa' },
  { id: 'prod-qt-cb02', sku: 'QT-CB02', name: 'Combo 3-4 người', price: 599000, cost: 300000, unit: 'Combo', categoryId: 'cat-3', categoryName: 'Combo nướng', trackStock: false, description: '2 thịt bò, 4 thịt lợn, 2 bánh mì bơ mật ong, 1 dưa chuột chẻ/củ đậu, 1 kim chi, 4 lon coca / 2 bình sâm dứa' },

  // 3. ĐỒ ĂN KÈM
  { id: 'prod-qt-ak01', sku: 'QT-AK01', name: 'Kim chi', price: 20000, cost: 8000, unit: 'Đĩa', categoryId: 'cat-4', categoryName: 'Đồ ăn kèm', trackStock: false },
  { id: 'prod-qt-ak02', sku: 'QT-AK02', name: 'Bánh mì bơ', price: 15000, cost: 6000, unit: 'Phần', categoryId: 'cat-4', categoryName: 'Đồ ăn kèm', trackStock: false },
  { id: 'prod-qt-ak03', sku: 'QT-AK03', name: 'Củ đậu / Dưa chuột', price: 15000, cost: 6000, unit: 'Đĩa', categoryId: 'cat-4', categoryName: 'Đồ ăn kèm', trackStock: false },
  { id: 'prod-qt-ak04', sku: 'QT-AK04', name: 'Khoai tây', price: 35000, cost: 14000, unit: 'Đĩa', categoryId: 'cat-4', categoryName: 'Đồ ăn kèm', trackStock: false },
  { id: 'prod-qt-ak05', sku: 'QT-AK05', name: 'Gà vòng chiên', price: 50000, cost: 22000, unit: 'Đĩa', categoryId: 'cat-4', categoryName: 'Đồ ăn kèm', trackStock: false },

  // 4. ĐỒ UỐNG
  { id: 'prod-qt-du01', sku: 'QT-DU01', name: 'Sâm dứa ca', price: 20000, cost: 6000, unit: 'Ca', categoryId: 'cat-2', categoryName: 'Đồ uống', trackStock: false },
  { id: 'prod-qt-du02', sku: 'QT-DU02', name: 'Sâm dứa cốc', price: 7000, cost: 2500, unit: 'Cốc', categoryId: 'cat-2', categoryName: 'Đồ uống', trackStock: false },
  { id: 'prod-qt-du03', sku: 'QT-DU03', name: 'Coca', price: 15000, cost: 8000, unit: 'Lon', categoryId: 'cat-2', categoryName: 'Đồ uống', trackStock: false },
  { id: 'prod-qt-du04', sku: 'QT-DU04', name: 'Nước cam', price: 15000, cost: 8000, unit: 'Lon', categoryId: 'cat-2', categoryName: 'Đồ uống', trackStock: false },
  { id: 'prod-qt-du05', sku: 'QT-DU05', name: 'Nước lọc', price: 10000, cost: 4000, unit: 'Chai', categoryId: 'cat-2', categoryName: 'Đồ uống', trackStock: false },
  { id: 'prod-qt-du06', sku: 'QT-DU06', name: 'Bia Sài Gòn', price: 20000, cost: 12000, unit: 'Chai', categoryId: 'cat-2', categoryName: 'Đồ uống', trackStock: false },
];

function cloneOfficialMenuProducts() {
  const ts = nowIso();
  return OFFICIAL_MENU_PRODUCTS.map((item) => ({
    ...item,
    modifiers: [],
    isTimed: false,
    hourlyRate: 0,
    roundMinutes: 15,
    active: true,
    createdAt: ts,
  }));
}

function ensureOfficialMenuSeeded(targetDb = db) {
  if (!targetDb || typeof targetDb !== 'object') return false;
  let changed = false;

  if (!Array.isArray(targetDb.categories)) {
    targetDb.categories = [];
  }
  const catIdByName = new Map();
  for (const existingCat of targetDb.categories) {
    if (existingCat && existingCat.name) {
      catIdByName.set(String(existingCat.name).trim().toLowerCase(), existingCat.id);
    }
  }
  for (const offCat of OFFICIAL_CATEGORIES) {
    const key = offCat.name.trim().toLowerCase();
    const byId = targetDb.categories.find((c) => c && c.id === offCat.id);
    const byName = targetDb.categories.find(
      (c) => c && String(c.name || '').trim().toLowerCase() === key,
    );
    if (!byId && !byName) {
      targetDb.categories.push({ ...offCat });
      catIdByName.set(key, offCat.id);
      changed = true;
    } else {
      const found = byName || byId;
      catIdByName.set(key, found.id);
    }
  }

  if (!Array.isArray(targetDb.products)) {
    targetDb.products = [];
  }
  const ts = nowIso();
  for (const offProd of OFFICIAL_MENU_PRODUCTS) {
    const normSku = String(offProd.sku).trim().toLowerCase();
    const normName = String(offProd.name).trim().toLowerCase();
    const exists = targetDb.products.find(
      (p) =>
        p &&
        (p.id === offProd.id ||
          String(p.sku || p.code || '').trim().toLowerCase() === normSku ||
          String(p.name || '').trim().toLowerCase() === normName),
    );
    if (!exists) {
      const resolvedCatId =
        catIdByName.get(String(offProd.categoryName).trim().toLowerCase()) || offProd.categoryId;
      targetDb.products.push({
        ...offProd,
        categoryId: resolvedCatId,
        modifiers: [],
        isTimed: false,
        hourlyRate: 0,
        roundMinutes: 15,
        active: true,
        createdAt: ts,
      });
      changed = true;
    }
  }

  if (Array.isArray(targetDb.stores) && targetDb.stores.length > 0) {
    const mainStore = targetDb.stores[0];
    if (mainStore && !String(mainStore.address || '').trim()) {
      mainStore.address = 'Kiot 50, HH02-2B Khu đô thị Thanh Hà';
      changed = true;
    }
    if (mainStore && !mainStore.phone && process.env.POS_STORE_PHONE) {
      mainStore.phone = process.env.POS_STORE_PHONE;
      changed = true;
    }
  }

  return changed;
}

function createDefaultOwner() {
  return {
    id: 'user-1',
    email: process.env.POS_OWNER_EMAIL || '',
    name: 'Chủ quán',
    phone: process.env.POS_OWNER_PHONE || '',
    password: process.env.POS_OWNER_PASSWORD || crypto.randomUUID(),
    role: 'OWNER',
    storeIds: ['store-1'],
    active: true,
  };
}

function createDefaultEinvoiceConfig() {
  return {
    provider: 'MOBIFONE',
    taxCode: '',
    companyName: 'Quán Thịt',
    address: '',
    serial: '1C26TQT',
    templateCode: '1/001',
    username: '',
    password: '',
    autoIssue: false,
    connected: false,
    digitalSignature: {
      provider: '',
      serialNumber: '',
      validTo: '',
      status: 'INACTIVE',
    },
    updatedAt: nowIso(),
  };
}

function createDefaultDb() {
  return {
    tenant: {
      id: 'tenant-1',
      code: 'QUANTHIT',
      name: 'Quán Thịt',
    },
    stores: [
      { id: 'store-1', code: 'QT01', name: 'Quán Thịt', address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà', phone: process.env.POS_STORE_PHONE || '', createdAt: nowIso() },
    ],
    users: [createDefaultOwner()],
    areas: [
      { id: 'area-1', name: 'Ngoài sân' },
    ],
    categories: OFFICIAL_CATEGORIES.map((c) => ({ ...c })),
    bankAccounts: process.env.POS_BANK_BIN && process.env.POS_BANK_ACCOUNT ? [{
      id:'bank-1',bankBin:process.env.POS_BANK_BIN,bankName:process.env.POS_BANK_NAME || '',
      accountNo:process.env.POS_BANK_ACCOUNT,accountName:process.env.POS_BANK_HOLDER || '',
      provider:'SEPAY',active:true,
    }]:[],
    products: cloneOfficialMenuProducts(),
    inventory: [],
    tables: [],
    orders: [],
    purchaseOrders: [],
    suppliers: [],
    customers: [],
    promotions: [],
    audit: [], dailyOffers: [],
    shifts: [],
    debts: [],
    cashbook: [],
    payrolls: [],
    einvoices: [],
    kitchenTickets: [],
    notifications: [],
    einvoiceConfig: createDefaultEinvoiceConfig(),
  };
}

const db = createDefaultDb();

let orderSeq = 1001;
let takeawaySeq = 1;
let kitchenSeq = 1;
let einvoiceSeq = 1;

const DB_ARRAY_KEYS = [
  'stores', 'users', 'areas', 'categories', 'bankAccounts', 'products',
  'inventory', 'tables', 'orders', 'purchaseOrders', 'suppliers',
  'customers', 'promotions', 'audit', 'dailyOffers', 'shifts', 'debts', 'cashbook', 'payrolls',
  'einvoices', 'kitchenTickets', 'notifications',
];

function serializeDbState() {
  return {
    tenant: db.tenant,
    stores: db.stores,
    users: db.users,
    areas: db.areas,
    categories: db.categories,
    bankAccounts: db.bankAccounts,
    products: db.products,
    inventory: db.inventory,
    tables: db.tables,
    orders: db.orders,
    purchaseOrders: db.purchaseOrders,
    suppliers: db.suppliers,
    customers: db.customers,
    promotions: db.promotions,
    audit: db.audit, dailyOffers: db.dailyOffers,
    shifts: db.shifts,
    debts: db.debts,
    cashbook: db.cashbook,
    payrolls: db.payrolls,
    einvoices: db.einvoices,
    kitchenTickets: db.kitchenTickets,
    notifications: db.notifications,
    einvoiceConfig: db.einvoiceConfig,
    _seq: {
      orderSeq,
      takeawaySeq,
      kitchenSeq,
      einvoiceSeq,
    },
    _savedAt: nowIso(),
  };
}

function hydrateDbState(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  const source = parsed.snapshot && typeof parsed.snapshot === 'object'
    ? parsed.snapshot
    : (parsed.db && typeof parsed.db === 'object' ? parsed.db : parsed);
  const defaults = createDefaultDb();

  for (const key of DB_ARRAY_KEYS) {
    db[key] = Array.isArray(source[key]) ? source[key] : defaults[key];
  }

  db.tenant = {
    ...defaults.tenant,
    ...(source.tenant && typeof source.tenant === 'object' ? source.tenant : {}),
  };

  const srcEinv = source.einvoiceConfig && typeof source.einvoiceConfig === 'object'
    ? source.einvoiceConfig
    : {};
  db.einvoiceConfig = {
    ...defaults.einvoiceConfig,
    ...srcEinv,
    digitalSignature: {
      ...defaults.einvoiceConfig.digitalSignature,
      ...(srcEinv.digitalSignature && typeof srcEinv.digitalSignature === 'object' ? srcEinv.digitalSignature : {}),
    },
  };

  // Đảm bảo luôn có ít nhất 1 tài khoản OWNER đang hoạt động
  const hasActiveOwner = db.users.some((u) => u && u.role === 'OWNER' && u.active !== false);
  if (!hasActiveOwner) {
    const existingOwner = db.users.find((u) => u && (u.role === 'OWNER' || u.id === 'user-1'));
    if (existingOwner) {
      existingOwner.role = 'OWNER';
      existingOwner.active = true;
    } else {
      db.users.unshift(createDefaultOwner());
    }
  }
  if (!db.stores.length) {
    db.stores.push(...defaults.stores);
  }

  const seq = (source && typeof source._seq === 'object' && source._seq)
    || (source && typeof source.seq === 'object' && source.seq)
    || (parsed && typeof parsed._seq === 'object' && parsed._seq)
    || (parsed && typeof parsed.seq === 'object' && parsed.seq)
    || {};
  orderSeq = Math.max(1001, Number(seq.orderSeq || 1001), 1001 + db.orders.length);
  takeawaySeq = Math.max(1, Number(seq.takeawaySeq || 1));
  kitchenSeq = Math.max(1, Number(seq.kitchenSeq || 1), 1 + db.kitchenTickets.length);
  einvoiceSeq = Math.max(1, Number(seq.einvoiceSeq || 1), 1 + db.einvoices.length);

  // Tôn trọng thực đơn đã chỉnh sửa khi tải lại.
  return true;
}

function loadDbFromDisk() {
  const backup = DATA_FILE + '.before-upgrade';
  if (!fs.existsSync(DATA_FILE)) {
    if (fs.existsSync(backup) || process.env.POS_REQUIRE_EXISTING_DATA === '1') {
      throw Error('Không tìm thấy dữ liệu POS. Kiểm tra ổ lưu trữ trước khi khởi động.');
    }
    return;
  }
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  const source = parsed?.snapshot ?? parsed?.db ?? parsed;
  for (const key of ['users', 'stores', 'orders', 'products']) {
    if (!Array.isArray(source?.[key])) throw Error('Bản lưu POS thiếu ' + key);
  }
  for (const key of DB_ARRAY_KEYS) {
    if (key in source && !Array.isArray(source[key])) throw Error('Dữ liệu POS lỗi tại ' + key);
  }
  if (!source.users.length || !source.stores.length || !hydrateDbState(parsed)) {
    throw Error('Bản lưu POS không hợp lệ. Dừng để tránh ghi đè.');
  }
  // Save the last valid startup snapshot outside the normal write path.
  const tmp = backup + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, raw, { mode: 0o600, flush: true });
  fs.renameSync(tmp, backup);
}

let saveDbTimer = null;
async function initPgStorage() {
  if (!pgPool) return false;
  const previous = await posStorage.load();
  if (!hydrateDbState(previous)) throw Error('Không đọc được dữ liệu cũ');
  pgReady = true;
  return true;
}

function writeDbSnapshotSync() {
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const snapshot = JSON.stringify(serializeDbState(), null, 2);
    const tmpFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, snapshot, { mode: 0o600, flush: true });
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error('[QUAN THIT DB] Lỗi lưu dữ liệu xuống đĩa:', err?.message || err);
    throw err;
  }
}

function saveDbToDisk(options = false) {
  if (pgPool) return pgReady ? posStorage.save() : Promise.resolve(false);
  const immediate = typeof options === 'boolean' ? options : Boolean(options && options.immediate);
  if (immediate) {
    if (saveDbTimer) {
      clearTimeout(saveDbTimer);
      saveDbTimer = null;
    }
    writeDbSnapshotSync();
    return Promise.resolve();
  }
  if (saveDbTimer) clearTimeout(saveDbTimer);
  saveDbTimer = setTimeout(() => {
    saveDbTimer = null;
    writeDbSnapshotSync();
  }, 100);

  return Promise.resolve();
}

function flushDbToDiskSync() {
  if (saveDbTimer) {
    clearTimeout(saveDbTimer);
    saveDbTimer = null;
    writeDbSnapshotSync();
  }
}
function flushPendingSave() { flushDbToDiskSync(); }
let closing = false;
async function shutdownGracefully() {
  if (closing) return;
  closing = true;
  const stopped = new Promise(resolve => server.close(resolve));
  io.close();
  await stopped;
  flushDbToDiskSync();
  if (pgPool) {
    const ok = await posStorage.drain();
    await pgPool.end();
    process.exit(ok ? 0 : 1);
  }
  process.exit(0);
}

process.on('SIGINT', () => {
  shutdownGracefully();
});
process.on('SIGTERM', () => {
  shutdownGracefully();
});
process.on('beforeExit', () => {
  flushDbToDiskSync();
});

if (!pgPool) loadDbFromDisk();

function emitDataChanged(storeId, resource, action, actorUser, extra = {}) {
  const targetStoreId = storeId || 'store-1';
  const { immediateSave, skipSave, ...restExtra } = extra || {};
  if (!skipSave) {
    if (!['notifications','sync'].includes(resource)) {
      const order=resource==='orders' && db.orders.find(o=>o.id===extra.id);
      db.audit.unshift({at:nowIso(),storeId:targetStoreId,resource,action,
        actor:actorUser?.name || 'Hệ thống',actorId:actorUser?.id,ref:order?.code||extra.id||extra.orderId,
        total:order?.total,discount:order?.discount,paid:order?.paid,
        items:order ? order.items.map(i=>String(i.qty)+' × '+(i.productName||i.name||'Món')).join(', ').slice(0,500):undefined});
      if(db.audit.length>2000) db.audit.length=2000;
    }
    saveDbToDisk(Boolean(immediateSave));
  }
  const payload = {
    resource,
    action,
    actorName: actorUser?.name || 'Hệ thống',
    at: nowIso(),
    ...restExtra,
  };
  realtime.to(`store:${targetStoreId}`).emit('data.changed', payload);
  return payload;
}

function emitUserPermissionsUpdated({ userId, active, role, deleted = false, storeIds = [] }) {
  const payload = {
    userId,
    active: Boolean(active),
    role: role || null,
    deleted: Boolean(deleted),
    storeIds: Array.isArray(storeIds) ? storeIds : [],
    at: nowIso(),
  };
  realtime.emit('user.permissions.updated', payload);
  return payload;
}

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
  return String(value || '').replace(/[\s\-().]/g, '').trim().replace(/^\+84/, '0');
}

function sanitizeUser(user) {
  if (!user) return null;
  const { password: _password, credential, invitation, resetInvite, sessions, salaryBank, ...safe } = user;
  return {...safe, pendingActivation: !!invitation};
}

function extractToken(raw) {
  if (!raw) return '';
  return String(raw).trim().replace(/^Bearer\s+/i, '').trim();
}

function canAccess(user,storeId) {
  return db.stores.some(store=>store.id===storeId) &&
    (user.role==='OWNER' || (Array.isArray(user.storeIds)&&user.storeIds.length ? user.storeIds.includes(storeId) : storeId==='store-1'));
}

function resolveUserFromToken(rawToken, { allowInactive = false, refresh = false } = {}) {
  const token = extractToken(rawToken);
  if (!token) return null;

  const user = db.users.find(u=>!u.invitation && Array.isArray(u.sessions) &&
    u.sessions.some(pair=>(refresh ? pair.refreshToken : pair.accessToken)===token && pair.expiresAt>Date.now()));
  if (!user) return null;
  if (!allowInactive && user.active === false) return null;
  return user;
}

function getActorUser(req) {
  const resolved = resolveUserFromToken(req.headers.authorization, { allowInactive: true });
  if (!resolved) throw Error('Phiên không hợp lệ');
  return resolved;
}

function requireOwner(req, res) {
  const token = extractToken(req.headers.authorization);
  const actor = resolveUserFromToken(token);
  if (!actor || actor.active === false || (actor.role !== 'OWNER' && actor.role !== 'MANAGER')) {
    res.status(403).json({
      statusCode: 403,
      message: 'Chỉ Chủ sở hữu hoặc Quản lý mới có quyền thực hiện thao tác này',
    });
    return null;
  }
  return actor;
}

function mergeArrayByKeys(existing, incoming, keyFns = []) {
  if (!Array.isArray(existing)) return Array.isArray(incoming) ? JSON.parse(JSON.stringify(incoming)) : [];
  if (!Array.isArray(incoming) || !incoming.length) return existing;

  const extractKeys = (item) => {
    const keys = [];
    if (!item || typeof item !== 'object') return keys;
    if (item.id !== undefined && item.id !== null && String(item.id).trim() !== '') {
      keys.push(`id:${String(item.id).trim()}`);
    }
    for (let i = 0; i < keyFns.length; i += 1) {
      try {
        const val = keyFns[i](item);
        if (val !== undefined && val !== null) {
          const normalized = String(val).trim().toLowerCase();
          if (normalized) {
            keys.push(`k${i}:${normalized}`);
          }
        }
      } catch { /* ignore */ }
    }
    return keys;
  };

  const seenKeys = new Set();
  for (const item of existing) {
    for (const k of extractKeys(item)) {
      seenKeys.add(k);
    }
  }

  for (const rawItem of incoming) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const itemKeys = extractKeys(rawItem);
    const exists = itemKeys.some((k) => seenKeys.has(k));
    if (exists) continue;
    const cloned = JSON.parse(JSON.stringify(rawItem));
    existing.push(cloned);
    for (const k of itemKeys) {
      seenKeys.add(k);
    }
  }

  return existing;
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

function isOpenTakeaway(order) {
  return ['DRAFT', 'PENDING_PAYMENT'].includes(order.status) &&
    (Number(order.total) > Number(order.paid || 0) || Number(order.total) === 0);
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

function businessDay(time=Date.now()){
  const ms=new Date(time).getTime();
  return Number.isFinite(ms)?new Date(ms+25200000).toISOString().slice(0,10):'';
}
function settledDay(order){return businessDay(order.payments?.at(-1)?.createdAt||order.createdAt||null);}
function collectedAmount(o){return Number(o.paid??(o.total-Number(o.debt||0)));}
function computeLiveMoneySummary(storeId = 'store-1') {
  const today=businessDay();
  const storeOrders = db.orders.filter(
    (o) => (!storeId || o.storeId === storeId) && o.status !== 'CANCELLED' && o.status !== 'REFUNDED',
  );
  const paidOrders = storeOrders.filter((o) => o.status === 'PAID' && settledDay(o)===today);
  const pendingOrders = storeOrders.filter((o) => o.status !== 'PAID');

  let cashTotal = 0;
  let vietqrTotal = 0;
  let cardTotal = 0;
  let debtTotal = 0;

  for (const o of paidOrders) {
    for (const pay of o.payments || []) {
      if (pay.status === 'FAILED') continue;
      const amt = Number(pay.amount || 0);
      if (pay.method === 'CASH') cashTotal += amt;
      else if (['VIETQR','TRANSFER','BANK_TRANSFER'].includes(pay.method)) vietqrTotal += amt;
      else if (pay.method === 'CARD') cardTotal += amt;
      else if (pay.method === 'DEBT') debtTotal += amt;
    }
  }

  const todayRevenue = paidOrders.reduce((s, o) => s + collectedAmount(o), 0);
  const totalPaid = cashTotal + vietqrTotal + cardTotal;
  const totalPending = pendingOrders.reduce(
    (s, o) => s + Math.max(0, Number(o.total || 0) - Number(o.paid || 0)),
    0,
  );
  const storeTables = db.tables.filter((t) => !storeId || t.storeId === storeId);
  const occupiedTables = storeTables.filter((t) => t.status === 'OCCUPIED').length;
  const activeTakeawayCount = pendingOrders.filter((o) => isTakeawayOrder(o)).length;
  const storeCashbook = (db.cashbook || []).filter(c=>(!storeId || !c.storeId || c.storeId === storeId) && (c.date || businessDay(c.createdAt))===today);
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
    ordersCount: paidOrders.length,
    todayOrderCount: paidOrders.length,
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

  if (notif.method) entry.method=notif.method;
  const receipt=paymentReceipt(entry);
  if (receipt) entry.receipt=receipt;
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

function computeOrderDiscount(subtotal, rawDiscount, discountType, rawPercent) {
  const safeSub = Math.max(0, Number(subtotal || 0));
  const mode = String(discountType || '').toUpperCase() === 'PERCENT' ? 'PERCENT' : 'AMOUNT';
  if (mode === 'PERCENT') {
    const pct = Math.min(100, Math.max(0, Number(rawPercent ?? rawDiscount ?? 0)));
    const amount = Math.min(safeSub, Math.round((safeSub * pct) / 100));
    return { discountType: 'PERCENT', discountPercent: pct, discount: amount };
  }
  const amount = Math.min(safeSub, Math.max(0, Math.round(Number(rawDiscount || 0))));
  const pct = safeSub > 0 ? Math.round((amount / safeSub) * 10000) / 100 : 0;
  return { discountType: 'AMOUNT', discountPercent: pct, discount: amount };
}

function applyDiscountUpdatesToOrder(order, body = {}) {
  if (!order || !body || typeof body !== 'object') return false;
  let changed = false;

  if (body.surcharge !== undefined) {
    const nextSurcharge = Math.max(0, Math.round(Number(body.surcharge || 0)));
    if (Number(order.surcharge || 0) !== nextSurcharge) {
      order.surcharge = nextSurcharge;
      changed = true;
    }
  }
  if (body.surchargeNote !== undefined) {
    const nextNote = String(body.surchargeNote || '').trim();
    if (String(order.surchargeNote || '') !== nextNote) {
      order.surchargeNote = nextNote;
      changed = true;
    }
  }

  const hasDiscountUpdate =
    !order.dailyPercent &&
    (body.discount !== undefined ||
      body.discountType !== undefined ||
      body.discountPercent !== undefined);

  const subtotal = order.items.reduce((s, i) => s + Number(i.total || 0), 0);
  if (hasDiscountUpdate) {
    const nextMode =
      body.discountType !== undefined
        ? body.discountType
        : (body.discountPercent !== undefined ? 'PERCENT' : (order.discountType || 'AMOUNT'));
    const resolved = computeOrderDiscount(
      subtotal,
      body.discount !== undefined ? body.discount : order.discount,
      nextMode,
      body.discountPercent !== undefined ? body.discountPercent : order.discountPercent,
    );
    order.subtotal = subtotal;
    order.discountType = resolved.discountType;
    order.discountPercent = resolved.discountPercent;
    order.discount = resolved.discount;
    changed = true;
  }

  if (changed) {
    order.subtotal = subtotal;
    order.surcharge = Math.max(0, Math.round(Number(order.surcharge || 0)));
    order.total = Math.max(0, subtotal - Number(order.discount || 0) + order.surcharge);
    order.debt = Math.max(0, order.total - Number(order.paid || 0));
  }
  return changed;
}

function recalculateOrderTotals(order) {
  if (order.dailyPercent) {
    order.discountType = 'PERCENT';
    order.discountPercent = order.dailyPercent;
  }
  order.subtotal = order.items.reduce((s, i) => s + Number(i.total || 0), 0);
  if (String(order.discountType || '').toUpperCase() === 'PERCENT' && Number(order.discountPercent || 0) > 0) {
    const pct = Math.min(100, Math.max(0, Number(order.discountPercent || 0)));
    order.discountPercent = pct;
    order.discount = Math.min(order.subtotal, Math.round((order.subtotal * pct) / 100));
  } else {
    order.discount = Math.min(order.subtotal, Math.max(0, Math.round(Number(order.discount || 0))));
  }
  order.surcharge = Math.max(0, Math.round(Number(order.surcharge || 0)));
  order.total = Math.max(0, order.subtotal - order.discount + order.surcharge);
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
  const flatItems = activeOrder
    ? activeOrder.items.map((it) => ({
        lineId: it.id,
        id: it.id,
        productId: it.productId,
        name: it.name || it.productName || 'Món ăn',
        productName: it.productName || it.name || 'Món ăn',
        unit: it.unit || 'Đĩa',
        qty: Number(it.qty || 1),
        price: Number(it.price || 0),
        discount: Number(it.discount || 0),
        total: Number(it.total || 0),
        modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
        note: it.note || '',
        sentToKitchen: it.kitchenStatus === 'SENT' || Boolean(it.sentToKitchen),
        isTimed: Boolean(it.isTimed),
        roundingMinutes: Number(it.roundMinutes || 15),
        startedAt: it.startedAt || null,
        product: {
          id: it.productId,
          name: it.productName || it.name || 'Món ăn',
          unit: it.unit || 'Đĩa',
          price: Number(it.basePrice ?? it.price ?? 0),
          isTimed: Boolean(it.isTimed),
          roundingMinutes: Number(it.roundMinutes || 15),
        },
      }))
    : [];
  return {
    ...table,
    area: table.area || table.areaName || 'Ngoài sân',
    seats: table.seats || 4,
    guestCount: table.guestCount || 0,
    isTimed: Boolean(table.isTimed),
    isTimedRoom: Boolean(table.isTimedRoom ?? table.isTimed),
    startedAt: table.openedAt || activeOrder?.createdAt || null,
    dailyPercent: activeOrder?.dailyPercent || 0,
    discount: activeOrder ? Number(activeOrder.discount || 0) : 0,
    surcharge: activeOrder ? Number(activeOrder.surcharge || 0) : 0,
    surchargeNote: activeOrder ? String(activeOrder.surchargeNote || '') : '',
    note: activeOrder ? String(activeOrder.note || '') : '',
    customer: activeOrder?.customer || null,
    items: flatItems,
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
if (pgPool) api.use(posStorage.guard);
else api.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const json = res.json.bind(res);
  res.json = function (body) {
    if (res.statusCode < 400) {
      try {
        saveDbToDisk(true);
      } catch {
        return res.status(503).send('Không lưu được dữ liệu POS. Kiểm tra ổ đĩa và đơn trước khi thử lại.');
      }
    }
    return json(body);
  };
  next();
});

const failures=new Map();
setInterval(()=>{for(const [k,v] of failures) if(v.until<=Date.now()) failures.delete(k);},60000).unref();
const webhookLogs = [];
function pushWebhookLog(entry) {
  webhookLogs.unshift({ at: nowIso(), ...entry });
  if (webhookLogs.length > 20) webhookLogs.length = 20;
}

api.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  const route=req.path.toLowerCase().replace(/\/+$/,'');
  if (['/health','/ping','/ios/quanthit-iphone.mobileconfig','/ios/manifest.plist'].includes(route)) return next();
  if (route.startsWith('/webhooks/')) {
    const envSecret = String(process.env.POS_WEBHOOK_SECRET || '').trim();
    const bankSecrets = (db.bankAccounts || [])
      .filter((b) => b && b.active !== false && b.webhookSecret && String(b.webhookSecret).trim().length >= 8 && String(b.webhookSecret).trim() !== 'demo-sepay-key')
      .map((b) => String(b.webhookSecret).trim());
    const validSecrets = [
      ...(envSecret.length >= 16 ? [envSecret] : []),
      ...bankSecrets,
    ];
    const authHeader = String(req.headers.authorization || '').trim();
    const strippedAuth = authHeader.replace(/^(?:apikey|api-key|bearer|token)\s+/i, '').trim();
    const altHeader = String(
      req.headers['secure-token'] ||
        req.headers['x-webhook-secret'] ||
        req.headers['x-api-key'] ||
        '',
    ).trim();
    const querySecret = String(req.query?.key || req.query?.apikey || req.query?.token || '').trim();
    const pathParts = req.path.replace(/^\/+|\/+$/g, '').split('/');
    const pathSecret = pathParts.length >= 3 ? decodeURIComponent(pathParts[2] || '').trim() : '';
    const candidates = [authHeader, strippedAuth, altHeader, querySecret, pathSecret].filter(Boolean);
    const matchedSecret = validSecrets.some((sec) =>
      candidates.some((cand) => validSecret(cand, sec)),
    );
    if (!validSecrets.length || !matchedSecret) {
      pushWebhookLog({
        provider: pathParts[1] || 'sepay',
        status: 'AUTH_FAILED',
        reason: validSecrets.length
          ? 'Sai mã API Key (kiểm tra lại API Key hoặc link Webhook trên SePay)'
          : 'Chưa lưu API Key trong Cài đặt quán',
      });
      return res.status(401).json({ message: 'Chưa xác thực nguồn thanh toán.' });
    }
    return next();
  }
  const write=!['GET','HEAD'].includes(req.method);
  if (write && (route.startsWith('/auth/') || req.body?.confirmPassword || req.body?.password || req.body?.ownerPassword)) {
    const key=route==='/auth/login' ? 'login:'+normalizePhone(req.body?.identifier||req.body?.phone||req.body?.email||'').trim().toLowerCase().replace(/[ ().-]/g,'').slice(0,120)
      : route==='/auth/refresh' ? 'refresh:'+String(req.body?.refreshToken||'').slice(-16) : 'confirm:'+String(req.headers.authorization||req.ip).slice(-24);
    const now=Date.now();
    let slot=failures.get(key);
    if (!slot || now>=slot.until) {
      if(failures.size>=5000) return res.sendStatus(429);
      slot={count:0,until:now+600000};failures.set(key,slot);
    }
    if(slot.count>=15) return res.status(429).json({message:'Thử lại sau 10 phút.'});
    slot.count++;
    res.once('finish',()=>{if(res.statusCode<400)slot.count=Math.max(0,slot.count-1);});
  }
  if (['/auth/login','/auth/refresh','/auth/register','/auth/logout'].includes(route)) return next();
  const actor=resolveUserFromToken(req.headers.authorization);
  if(!actor) return res.status(401).json({message:'Vui lòng đăng nhập lại.'});
  const denied=()=>res.status(403).json({message:'Bạn không có quyền thực hiện thao tác này.'});
  if(!['OWNER','MANAGER','CASHIER'].includes(actor.role))return denied();
  if(actor.role==='CASHIER' && ['/reports/top-products','/reports/inventory-value'].includes(route))return denied();
  if(!canAccess(actor,getStoreId(req)) || (req.body?.storeId && !canAccess(actor,req.body.storeId)))return denied();
  if(write && route==='/admin/restore' && req.body?.mode==='replace' && !checkPassword(actor,req.body?.confirmPassword))
    return res.status(403).json({message:'Cần xác nhận mật khẩu chủ quán trước khi thay dữ liệu.'});
  if(actor.role!=='OWNER' && (/^\/(admin|operations|staff-invitations|auth\/change-owner-password)(\/|$)/.test(route) ||
    (write && /^\/(stores|bank-accounts|einvoices?\/config)(\/|$)/.test(route)))) return denied();
  if(actor.role==='CASHIER' && (/^\/(users|inventory|purchase-orders|suppliers|shifts|cashbook|payroll)(\/|$)/.test(route) ||
    (write && /^\/(products|categories)(\/|$)/.test(route)))) return denied();
  const [,collection,id]=route.split('/');
  if(['orders','tables','shifts','cashbook'].includes(collection) && id){
    let key;try{key=decodeURIComponent(id);}catch{return denied();}
    const item=db[collection].find(x=>String(x.id).toLowerCase()===key);
    if(item?.storeId && (!canAccess(actor,item.storeId) || item.storeId!==getStoreId(req))) return denied();
    if(write && item && req.body?.expectedTotal!==undefined && item.total!==req.body.expectedTotal)
      return res.status(409).json({message:'Máy khác đã sửa đơn. Vui lòng tải lại.'});
  }
  next();
});

api.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    brand: 'Quan Thit',
    mode: 'demo-persistent',
    storageMode: pgReady ? 'postgresql' : 'local-file',
    persistentDb: pgReady,
    onlineDevices: connectedDevices.size,
    timestamp: nowIso(),
  });
});

api.get('/ping', (_req, res) => {
  res.json({
    ok: true,
    brand: 'Quan Thit',
    onlineDevices: connectedDevices.size,
    serverTime: nowIso(),
  });
});

// AUTH
const smsTemplate = (process.env.ESMS_TEMPLATE || 'Quan Thit POS. So dang nhap: {phone}. Mat khau tam: {code}. Hieu luc 10 phut. Khong chia se ma.').trim();
const smsReady = !!(process.env.ESMS_API_KEY?.trim() && process.env.ESMS_SECRET_KEY?.trim() &&
  process.env.ESMS_BRANDNAME?.trim() && smsTemplate.includes('{phone}') && smsTemplate.includes('{code}'));
const sending = new Set();
const smsAttempts = [];
function digestPassword(value, salt = crypto.randomBytes(16).toString('hex')) {
  return {salt, hash:crypto.scryptSync(value, salt, 32).toString('hex')};
}
function validSecret(value,expected) {
  if (typeof value!=='string'||!value||!expected) return false;
  const a=Buffer.from(value), b=Buffer.from(expected);
  return a.length===b.length && crypto.timingSafeEqual(a,b);
}
function checkPassword(user,value) {
  return !!user && typeof value==='string' && value.length>0 && value.length<=256 &&
    (user.credential ? matches(value,user.credential) : validSecret(value,user.password));
}
function protectUsers(){
  for(const user of db.users) {
    if (user.password && !user.credential) user.credential=digestPassword(String(user.password));
    user.password='';
    user.sessions=(user.sessions||[]).filter(pair=>pair.expiresAt>Date.now());
  }
}
function matches(value, digest) {
  if (typeof digest?.salt!=='string'||typeof digest?.hash!=='string'||!/^[a-f0-9]{64}$/.test(digest.hash)) return false;
  return crypto.timingSafeEqual(Buffer.from(digestPassword(value,digest.salt).hash),Buffer.from(digest.hash));
}
function setStaffPassword(user, value) {
  user.password = '';
  user.credential = digestPassword(value);
  user.sessions = [];
  delete user.invitation;
  delete user.resetInvite;
}
function issueTokens(user,req) {
  const pair = {accessToken:crypto.randomUUID(),refreshToken:crypto.randomUUID(),
    id:uid(),device:/iphone|ipad/i.test(req.get('user-agent'))?'iPhone / iPad':/android/i.test(req.get('user-agent'))?'Android':/dart/i.test(req.get('user-agent'))?'Ứng dụng':'Web',issuedAt:Date.now(),expiresAt:Date.now()+7*86400000};
  user.sessions = [...(user.sessions || []).slice(-19),pair];
  return pair;
}
api.get('/staff-invitations/status', (_req,res)=>res.json({configured:smsReady}));
api.post('/staff-invitations', async (req,res)=>{
  const actor = resolveUserFromToken(req.headers.authorization);
  const {confirmPassword,role='CASHIER',storeIds} = req.body || {};
  const phone = normalizePhone(req.body?.phone);
  const name = String(req.body?.name || req.body?.fullName || '').trim();
  if (actor?.role !== 'OWNER' || !checkPassword(actor,confirmPassword))
    return res.status(403).json({message:'Hãy xác nhận mật khẩu chủ quán.'});
  const zalo = req.body.channel === 'zalo';
  // Zalo drafts are handed to the owner, never to a paid gateway.
  if (zalo && req.body.delivery !== 'device') return res.status(400).json({message:'Hãy tạo lời mời trên thiết bị.'});
  const device = req.body.delivery==='device';
  res.set('Cache-Control','private, no-store');
  if (!device && !smsReady) return res.status(503).json({message:'Chưa cấu hình eSMS. Chưa tạo tài khoản.'});
  const ids = storeIds?.length ? storeIds : [getStoreId(req)];
  if (!name || !/^0[35789]\d{8}$/.test(phone) || !['CASHIER','MANAGER'].includes(role) ||
      !Array.isArray(ids) || !ids.every(id=>db.stores.some(s=>s.id===id)))
    return res.status(400).json({message:'Kiểm tra tên, số di động Việt Nam, vai trò và cửa hàng.'});
  const email = phone+'@staff.quanthit.vn';
  const existing = db.users.find(u=>normalizePhone(u.phone)===phone || u.email===email);
  const reset = !!(existing && !existing.invitation && req.body.employeeId===existing.id);
  if ((req.body.employeeId && existing?.id!==req.body.employeeId) ||
      (existing && ((!existing.invitation && !reset) || existing.active===false || normalizePhone(existing.phone)!==phone ||
       existing.role!==role || (existing.name || existing.fullName)!==name)))
    return res.status(409).json({message:'Số đã đăng ký. Chỉ gửi lại cho đúng tên và vai trò đang chờ.'});
  const now = Date.now();
  while (smsAttempts.length && smsAttempts[0].at <= now-3600000) smsAttempts.shift();
  if (sending.has(phone) || smsAttempts.length>=30 || smsAttempts.some(a=>a.phone===phone && now-a.at<60000) ||
      now-(existing?.invitation?.sentAt || existing?.resetInvite?.sentAt || 0)<60000)
    return res.status(429).json({message:'Vui lòng chờ trước khi cấp lại mã. Mỗi số cách nhau ít nhất 60 giây.'});
  sending.add(phone);
  smsAttempts.push({phone,at:now});
  try {
    const code = String(crypto.randomInt(10000000,100000000));
    const body = zalo ? [
      'QUÁN THỊT POS · Lời mời đăng nhập',
      'Tài khoản: ' + phone,
      'Mã tạm: ' + code,
      '',
      'Mở ứng dụng hoặc https://quan-thit-pos.onrender.com/login',
      'Nhập mã vào ô mật khẩu rồi đặt mật khẩu riêng trong vòng 10 phút. Không chia sẻ mã này.',
    ].join('\n') : 'Quan Thit POS. SDT: '+phone+'. Mat khau tam: '+code+' (10 phut). Mo app hoac https://quan-thit-pos.onrender.com/login de dat mat khau rieng. Khong chia se ma.';
    if (!device) {
      const Content = smsTemplate.replaceAll('{phone}',phone).replaceAll('{code}',code);
      const response = await fetch('https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ApiKey:process.env.ESMS_API_KEY,SecretKey:process.env.ESMS_SECRET_KEY,
          Brandname:process.env.ESMS_BRANDNAME,Phone:phone,Content,SmsType:'2',IsUnicode:/[^\x00-\x7f]/.test(Content)?'1':'0',
          RequestId:crypto.randomUUID(),Sandbox:'0'})
      });
      const result = await response.json();
      if (!response.ok || String(result.CodeResult)!=='100' || !result.SMSID)
        return res.status(502).json({message:'eSMS chưa xác nhận tiếp nhận. Chưa cấp mật khẩu mới.'});
    }
    if (existing && (!db.users.includes(existing) || (!reset && !existing.invitation)))
      return res.status(409).json({message:'Tài khoản đã thay đổi. Mã vừa gửi không có hiệu lực.'});
    const item = existing || {id:uid(),name,fullName:name,phone,email,password:'',role,storeIds:ids,active:true,createdAt:nowIso()};
    item[reset?'resetInvite':'invitation'] = {...digestPassword(code),sentAt:now,until:now+600000,attempts:0};
    if (!existing) db.users.unshift(item);
    emitDataChanged(getStoreId(req),'users',existing?'updated':'created',actor,{id:item.id});
    return res.status(201).json({...sanitizeUser(item), smsAccepted:!device,
      ...(device ? {draft:{phone,body,until:now+600000,...(zalo ? {channel: 'zalo', name:item.fullName || item.name} : {})}} : {})});
  } catch {
    return res.status(502).json({message:'Chưa xác nhận được lời mời. Kiểm tra danh sách trước khi thử lại.'});
  } finally { sending.delete(phone); }
});

api.post('/auth/login', async (req, res) => {
  const rawIdentifier = String(
    req.body?.identifier || req.body?.phone || req.body?.email || '',
  ).trim();
  const identifierLower = rawIdentifier.toLowerCase();
  const normalizedPhone = normalizePhone(rawIdentifier);
  const password = String(req.body?.password ?? '');

  if (!rawIdentifier || !password || password.length>256) {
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

  const validPassword = user && !user.invitation &&
    (user.credential ? matches(password,user.credential) : user.password===password);
  if (user?.invitation || (!validPassword && user?.resetInvite && /^\d{8}$/.test(password))) {
    const pending = user.invitation || user.resetInvite;
    if (pending.until <= Date.now() || pending.attempts >= 5 || !matches(password,pending)) {
      pending.attempts = Math.min(5,pending.attempts+1);
      if (pgPool) await posStorage.save();
      else saveDbToDisk(true);
      return res.status(401).json({message:'Mật khẩu tạm sai hoặc hết hạn. Liên hệ chủ quán để gửi lại.'});
    }
    const next = req.body.newPassword;
    if (next === undefined) return res.json({requiresNewPassword:true});
    if (typeof next !== 'string' || next.trim().length<8 || next.length>128 || next===password)
      return res.status(400).json({message:'Đặt mật khẩu khác mã tạm, từ 8 đến 128 ký tự.'});
    setStaffPassword(user,next);
    emitDataChanged(getStoreId(req),'users','activated',user,{id:user.id});
  } else if (!validPassword) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Sai số điện thoại/email hoặc mật khẩu',
    });
  }

  res.json({
    ...issueTokens(user,req),
    user: { ...sanitizeUser(user), tenant: db.tenant, stores: db.stores },
  });
});

api.post('/auth/change-owner-password', (req, res) => {
  const owner = db.users.find((u) => u.role === 'OWNER') || db.users[0];
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '').trim();

  if (!owner || !checkPassword(owner,currentPassword)) {
    return res.status(401).json({ statusCode: 401, message: 'Mật khẩu hiện tại không đúng' });
  }
  if (newPassword.length < 8 || newPassword.length>128) {
    return res.status(400).json({ statusCode: 400, message: 'Mật khẩu mới phải có ít nhất 8 ký tự' });
  }

  setStaffPassword(owner,newPassword);
  emitDataChanged(getStoreId(req), 'users', 'password_changed', owner, { id: owner.id });
  res.json({ ok: true, message: 'Đã đổi mật khẩu thành công' });
});

api.post('/auth/change-password', (req, res) => {
  const token = extractToken(req.headers.authorization);
  const user = resolveUserFromToken(token);
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '').trim();

  if (!checkPassword(user,currentPassword)) {
    return res.status(401).json({ statusCode: 401, message: 'Mật khẩu hiện tại không đúng' });
  }
  if (newPassword.length < 8 || newPassword.length>128) {
    return res.status(400).json({ statusCode: 400, message: 'Mật khẩu mới phải có ít nhất 8 ký tự' });
  }

  setStaffPassword(user,newPassword);
  delete user.resetInvite;
  emitDataChanged(getStoreId(req), 'users', 'password_changed', user, { id: user.id });
  res.json({ ok: true, message: 'Đã đổi mật khẩu thành công' });
});

api.post('/auth/verify-owner-password', (req, res) => {
  const owner = db.users.find((u) => u.role === 'OWNER') || db.users[0];
  const password = String(req.body?.password ?? '');

  if (!owner || !password || !checkPassword(owner,password)) {
    return res.status(401).json({
      statusCode: 401,
      valid: false,
      message: 'Mật khẩu chủ quán không đúng',
    });
  }

  res.json({ valid: true });
});

api.post('/auth/register', (_req,res)=>res.status(403).json({message:'Chủ quán cấp tài khoản trong Nhân viên.'}));

api.post('/auth/refresh', (req, res) => {
  const token = extractToken(req.body?.refreshToken || req.headers.authorization);
  const user = resolveUserFromToken(token, { refresh:true });
  if (!user) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Phiên đăng nhập không hợp lệ hoặc tài khoản đã bị khóa',
    });
  }
  user.sessions = user.sessions.filter(pair=>pair.refreshToken!==token);
  res.json(issueTokens(user,req));
});

api.post('/auth/logout', (req, res) => {
  const token = extractToken(req.headers.authorization);
  const user = resolveUserFromToken(token);
  if (user) user.sessions = user.sessions.filter(pair=>pair.accessToken!==token);
  for(const socket of realtime.sockets.values())if(socket.data.session===token)socket.disconnect(true);
  res.json({ok:true});
});
api.get('/auth/me', (req, res) => {
  const token = extractToken(req.headers.authorization);
  if (!token) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Chưa đăng nhập',
    });
  }
  const user = resolveUserFromToken(token, { allowInactive: true });
  if (!user || user.active === false) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Tài khoản đã bị khóa hoặc không tồn tại',
    });
  }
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
    if (key === 'bankAccounts' && req.body?.isDefault) {
      db.bankAccounts.forEach((b) => { b.isDefault = false; });
    }
    const item = { id: uid(), ...defaults(req), ...req.body, createdAt: nowIso() };
    if (key === 'bankAccounts' && db.bankAccounts.length === 0) {
      item.isDefault = true;
    }
    db[key].unshift(item);
    emitDataChanged(item.storeId || getStoreId(req), pathName, 'created', getActorUser(req), {
      id: item.id,
      ...(key === 'bankAccounts' ? { immediateSave: true } : {}),
    });
    res.status(201).json(item);
  });
  api.patch(`/${pathName}/:id`, (req, res) => {
    const idx = db[key].findIndex((x) => x.id === req.params.id);
    if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy' });
    if (key === 'bankAccounts' && req.body?.isDefault) {
      db.bankAccounts.forEach((b) => { b.isDefault = false; });
    }
    db[key][idx] = { ...db[key][idx], ...req.body };
    emitDataChanged(db[key][idx].storeId || getStoreId(req), pathName, 'updated', getActorUser(req), {
      id: db[key][idx].id,
      ...(key === 'bankAccounts' ? { immediateSave: true } : {}),
    });
    res.json(db[key][idx]);
  });
  api.put(`/${pathName}/:id`, (req, res) => {
    const idx = db[key].findIndex((x) => x.id === req.params.id);
    if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy' });
    if (key === 'bankAccounts' && req.body?.isDefault) {
      db.bankAccounts.forEach((b) => { b.isDefault = false; });
    }
    db[key][idx] = { ...db[key][idx], ...req.body };
    emitDataChanged(db[key][idx].storeId || getStoreId(req), pathName, 'updated', getActorUser(req), {
      id: db[key][idx].id,
      ...(key === 'bankAccounts' ? { immediateSave: true } : {}),
    });
    res.json(db[key][idx]);
  });
  api.delete(`/${pathName}/:id`, (req, res) => {
    const removed = db[key].find((x) => x.id === req.params.id) || null;
    db[key] = db[key].filter((x) => x.id !== req.params.id);
    emitDataChanged(removed?.storeId || getStoreId(req), pathName, 'deleted', getActorUser(req), { id: req.params.id });
    res.json({ deleted: true });
  });
}

// Nhận thông báo biến động số dư trực tiếp từ App MB Bank / ngân hàng trên máy Android Chủ quán (không cần SePay!)
// MUST come BEFORE mountCrud('bank-accounts') so `:id` does not capture `bank-notification`
api.post('/bank-accounts/bank-notification', (req, res) => {
  const actor = getActorUser(req);
  if (!actor || (actor.role !== 'OWNER' && actor.role !== 'MANAGER')) {
    return res.status(403).json({ message: 'Chỉ Chủ quán hoặc Quản lý mới được bật đồng bộ thông báo ngân hàng.' });
  }
  const amount = Math.round(Number(req.body?.amount ?? 0));
  const content = String(req.body?.content || req.body?.rawText || '').trim();
  const bankApp = String(req.body?.bankApp || 'mbbank-app').trim();
  const accountNumber = String(req.body?.accountNumber || '').trim();
  const reference = String(req.body?.reference || `APP_${Date.now()}_${amount}`).trim();
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return res.status(400).json({ message: 'Số tiền không hợp lệ.' });
  }
  const result = processIncomingBankTransactions(
    [
      {
        id: reference,
        transferType: 'in',
        transferAmount: amount,
        content,
        accountNumber,
      },
    ],
    bankApp,
  );
  return res.json(result);
});

// Trạng thái cấu hình Webhook tự động xác nhận chuyển khoản (không lộ mã bí mật)
// MUST come BEFORE mountCrud('bank-accounts') so `:id` does not capture `webhook-status`
api.get('/bank-accounts/webhook-status', (req, res) => {
  const bank = getDefaultBankAccount(req.query.bankAccountId);
  const envConfigured = String(process.env.POS_WEBHOOK_SECRET || '').trim().length >= 16;
  const bankConfigured = Boolean(
    bank?.webhookSecret &&
      String(bank.webhookSecret).trim().length >= 8 &&
      String(bank.webhookSecret).trim() !== 'demo-sepay-key',
  );
  const origin = getPublicOrigin(req);
  const providerName = String(bank?.provider || bank?.webhookProvider || 'SEPAY').toUpperCase();
  const providerSlug = providerName.toLowerCase();
  res.json({
    configured: envConfigured || bankConfigured,
    source: envConfigured ? 'env' : bankConfigured ? 'bank-account' : 'none',
    provider: providerName,
    webhookUrl: `${origin}/api/v1/webhooks/${providerSlug}`,
    bankAccountNo: bank?.accountNo || '',
    bankName: bank?.bankName || '',
    recentLogs: webhookLogs.slice(0, 10),
  });
});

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
  const connected=new Set(getOnlineDevices(getStoreId(req)).devices.map(d=>d.userId));
  res.json(paged(db.users.map(u=>({...sanitizeUser(u),online:connected.has(u.id)})),req));
});

api.get('/users/:id', (req, res) => {
  const item = db.users.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy nhân viên' });
  res.json(sanitizeUser(item));
});

function canManageStaff(req, target) {
  const actor = resolveUserFromToken(req.headers.authorization);
  return actor && (actor.role==='OWNER' || (actor.role==='MANAGER' && (!target || target.role==='CASHIER') &&
    (!req.body?.role || req.body.role==='CASHIER') && (target?.storeIds||['store-1']).every(id=>canAccess(actor,id)))) && target?.role!=='OWNER' &&
    (req.body?.storeIds===undefined || (Array.isArray(req.body.storeIds) && req.body.storeIds.length>0 && req.body.storeIds.every(id=>canAccess(actor,id)))) &&
    (!req.body?.role || ['CASHIER','MANAGER'].includes(req.body.role)) &&
    !sending.has(normalizePhone(req.body?.phone)) && !sending.has(target?.phone);
}
api.post('/users', (req, res) => {
  if (!canManageStaff(req)) return res.status(403).json({message:'Không thể tạo nhân viên.'});
  const name = String(req.body?.name || req.body?.fullName || '').trim();
  const phone = normalizePhone(req.body?.phone);
  const rawEmail = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password ?? '').trim();

  if (!name) {
    return res.status(400).json({ statusCode: 400, message: 'Tên nhân viên không được để trống' });
  }
  if (!phone && !rawEmail) {
    return res.status(400).json({ statusCode: 400, message: 'Vui lòng nhập số điện thoại' });
  }
  if (password.length < 8 || password.length>128) {
    return res.status(400).json({ statusCode: 400, message: 'Mật khẩu phải có ít nhất 8 ký tự' });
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
  setStaffPassword(item,password);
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
  emitDataChanged(storeId, 'users', 'created', actorUser, { id: safeUser.id });

  res.status(201).json(safeUser);
});

function syncConnectedDevicesForUser(updatedUser) {
  const touchedStores = new Set();
  for (const dev of connectedDevices.values()) {
    if (dev.userId === updatedUser.id) {
      dev.userName = updatedUser.name || dev.userName;
      dev.userRole = updatedUser.role || dev.userRole;
      if (dev.storeId) touchedStores.add(dev.storeId);
    }
  }
  for (const sId of touchedStores) {
    broadcastOnlineDevices(sId);
  }
}

function handleUpdateUser(req, res) {
  const idx = db.users.findIndex((x) => x.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy nhân viên' });

  const target = db.users[idx];
  if (!canManageStaff(req,target)) return res.status(403).json({message:'Không thể sửa nhân viên.'});
  const updates = Object.fromEntries(Object.entries(req.body).filter(([k])=>['phone','name','fullName','email','password','active','role','storeIds'].includes(k)));
  if (target.invitation && (updates.password || (updates.phone !== undefined && normalizePhone(updates.phone)!==target.phone)))
    return res.status(409).json({message:'Tài khoản chờ kích hoạt. Cấp lại mã bằng đúng số đã đăng ký.'});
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
    } else if (pwd.length < 8 || pwd.length>128) {
      return res.status(400).json({ statusCode: 400, message: 'Mật khẩu phải có ít nhất 8 ký tự' });
    } else {
      setStaffPassword(updates,pwd);
    }
  }

  if (updates.credential || (updates.phone!==undefined && updates.phone!==target.phone) ||
      (updates.role!==undefined && updates.role!==target.role) || updates.active===false ||
      (updates.storeIds && JSON.stringify(updates.storeIds)!==JSON.stringify(target.storeIds))) {
    delete target.resetInvite;
    updates.sessions=[];
  }
  db.users[idx] = { ...db.users[idx], ...updates };
  const updated = db.users[idx];
  const actorUser = getActorUser(req);
  const storeId = getStoreId(req);

  syncConnectedDevicesForUser(updated);
  emitDataChanged(storeId, 'users', 'updated', actorUser, { id: updated.id });
  emitUserPermissionsUpdated({
    userId: updated.id,
    active: updated.active !== false,
    role: updated.role,
    deleted: false,
    storeIds: updated.storeIds || ['store-1'],
  });

  res.json(sanitizeUser(updated));
}

api.patch('/users/:id', handleUpdateUser);
api.put('/users/:id', handleUpdateUser);

api.delete('/users/:id', (req, res) => {
  const removed = db.users.find((x) => x.id === req.params.id) || null;
  if (!canManageStaff(req,removed)) return res.status(403).json({message:'Không thể xóa nhân viên.'});
  db.users = db.users.filter((x) => x.id !== req.params.id);
  const actorUser = getActorUser(req);
  const storeId = getStoreId(req);

  emitDataChanged(storeId, 'users', 'deleted', actorUser, { id: req.params.id });
  emitUserPermissionsUpdated({
    userId: req.params.id,
    active: false,
    role: removed?.role || null,
    deleted: true,
    storeIds: removed?.storeIds || [],
  });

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
// Only an authenticated active owner can change a promotion. No demo fallback.
function promotionOwner(req,res,next) {
  const user = resolveUserFromToken(req.headers.authorization);
  if (user?.role !== 'OWNER') return res.status(403).json({message:'Chỉ chủ quán được sửa khuyến mại.'});
  req.promotionOwner = user;
  next();
}
api.use('/promotions', (req,res,next) => req.method === 'GET' ? next() : promotionOwner(req,res,next));
mountCrud('promotions', 'promotions', () => ({ active: true }));

function dailyOffer(storeId, now = Date.now()) {
  // Vietnam civil time, UTC+07. End is exclusive, even on a year boundary.
  const day = new Date(now + 7 * 3600000).toISOString().slice(0,10);
  const entry = db.dailyOffers.find(o => o.storeId === storeId && o.day === day);
  return {day, storeId, percent: entry?.percent ?? 0,
    canDelete: Boolean(entry && !entry.deleted), revision: entry?.id ?? null,
    expiresAt: Date.parse(day + 'T00:00:00+07:00') + 86400000, serverTime: now};
}
api.get('/daily-offer', (req,res) => res.set('Cache-Control','no-store').json(dailyOffer(getStoreId(req))));
api.post('/daily-offer', promotionOwner, (req,res) => {
  const actor = req.promotionOwner;
  const storeId = getStoreId(req);
  const {percent, day, revision, password} = req.body || {};
  if (!db.stores.some(s => s.id === storeId) || !checkPassword(actor,password)) {
    return res.status(403).json({message:'Kiểm tra cửa hàng và mật khẩu chủ quán.'});
  }
  if (!Number.isInteger(percent) || percent < 0 || percent > 99) {
    return res.status(400).json({message:'Nhập số nguyên từ 1 đến 99 hoặc 0 để tắt.'});
  }
  const current = dailyOffer(storeId);
  if (current.day !== day || current.revision !== revision) {
    return res.status(409).json({message:'Ngày hoặc chương trình đã thay đổi. Tải lại để xác nhận.'});
  }
  const deleted = req.body.action==='delete';
  if (deleted && (!current.canDelete || percent!==0))
    return res.status(409).json({message:'Không còn chương trình để xóa.'});
  // Retain immutable revisions for settled and open tickets. Never reactivate an older offer.
  const entry = {id:uid(), storeId, day, percent, deleted, createdById:actor.id, createdAt:nowIso()};
  db.dailyOffers.unshift(entry);
  emitDataChanged(storeId,'promotions',deleted?'deleted':'updated',actor,{id:entry.id});
  res.json(dailyOffer(storeId));
});

function stampOffer(order, offer) {
  if (!offer?.percent) return;
  order.dailyPercent = offer.percent;
  order.dailyOfferId = offer.revision;
  order.dailyDay = offer.day;
  recalculateOrderTotals(order);
}
function checkOffer(req,res,offer) {
  const expected = req.body?.expectedDailyPercent;
  if (expected === undefined || expected === offer.percent) return true;
  res.status(409).json({message:'Khuyến mại đã thay đổi. Kiểm tra lại tổng tiền trước khi lưu.'});
  return false;
}
function compatibleOffers(res, tables) {
  const rates = new Set(tables.filter(t=>t?.activeOrderId)
    .map(t=>db.orders.find(o=>o.id===t.activeOrderId)?.dailyPercent || 0));
  if (rates.size <= 1) return true;
  res.status(409).json({message:'Hai đơn có mức khuyến mại khác nhau. Hãy thanh toán riêng.'});
  return false;
}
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
  emitDataChanged(area.storeId, 'areas', 'created', getActorUser(req), { id: area.id });
  res.status(201).json(area);
});

api.get('/tables', (req, res) => {
  let list = db.tables.filter(t=>!t.storeId||t.storeId===getStoreId(req));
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
  emitDataChanged(table.storeId, 'tables', 'created', actorUser, { id: table.id });
  res.status(201).json(enrichTable(table));
});

api.patch('/tables/:id', (req, res) => {
  const table = db.tables.find((t) => t.id === req.params.id);
  if (!table) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn' });

  const actorUser = getActorUser(req);
  const body = req.body || {};
  const storeId = table.storeId || getStoreId(req);

  const currentOrder=db.orders.find(o=>o.id===table.activeOrderId);
  if (currentOrder && Number(currentOrder.paid || 0) > 0 && (String(body.status).toUpperCase()==='EMPTY'||body.items?.length===0))
    return res.status(409).json({message:'Đơn đã có thanh toán, hãy tất toán trước khi dọn bàn.'});
  if (currentOrder && Array.isArray(body.items) && body.items.length === 0 && Number(currentOrder.paid || 0) === 0) {
    // Cho phép nhân viên xóa hết món thêm nhầm trên bàn chưa thanh toán -> tự dọn bàn trống
    currentOrder.status = 'CANCELLED';
    currentOrder.items = [];
    recalculateOrderTotals(currentOrder);
    freeTableForOrder(currentOrder);
    emitDataChanged(storeId, 'tables', 'updated', getActorUser(req), { id: table.id });
    return res.json(enrichTable(table));
  }
  const offer = dailyOffer(storeId);
  if (body.expectedOrderId !== undefined && (table.activeOrderId ?? null) !== body.expectedOrderId) {
    return res.status(409).json({message:'Bàn đã đổi đơn. Hãy tải lại bàn trước khi lưu.'});
  }
  if (!table.activeOrderId && body.items?.length && !checkOffer(req,res,offer)) return;
  if (body.name !== undefined && String(body.name).trim()) {
    table.name = String(body.name).trim();
  }
  if (body.area !== undefined || body.areaName !== undefined) {
    const nextArea = String(body.area || body.areaName || 'Ngoài sân').trim() || 'Ngoài sân';
    table.area = nextArea;
    table.areaName = nextArea;
  }
  if (body.seats !== undefined) {
    table.seats = Math.max(1, Number(body.seats || 4));
  }
  if (body.guestCount !== undefined) {
    table.guestCount = Math.max(0, Number(body.guestCount || 0));
  }
  if (body.isTimed !== undefined || body.isTimedRoom !== undefined) {
    const timed = Boolean(body.isTimedRoom ?? body.isTimed);
    table.isTimed = timed;
    table.isTimedRoom = timed;
  }
  if (body.hourlyRate !== undefined) {
    table.hourlyRate = Math.max(0, Number(body.hourlyRate || 0));
  }
  if (body.roundingMinutes !== undefined) {
    table.roundingMinutes = Math.max(1, Number(body.roundingMinutes || 15));
  }

  const nextStatus = body.status ? String(body.status).toUpperCase() : null;
  const incomingItems = Array.isArray(body.items) ? body.items : null;

  if (nextStatus === 'EMPTY' || (incomingItems && incomingItems.length === 0 && !table.isTimed)) {
    table.status = 'EMPTY';
    table.activeOrderId = null;
    table.openedAt = null;
    table.guestCount = 0;
  } else if (nextStatus === 'OCCUPIED' || (incomingItems && incomingItems.length > 0)) {
    let order = table.activeOrderId
      ? db.orders.find((o) => o.id === table.activeOrderId && o.status !== 'PAID' && o.status !== 'CANCELLED')
      : null;

    const normalizedItems = (incomingItems || []).map((raw) => {
      const prod = raw.product && typeof raw.product === 'object' ? raw.product : null;
      return buildOrderItem(
        {
          productId: raw.productId || prod?.id,
          productName: raw.productName || raw.name || prod?.name || 'Món ăn',
          unit: raw.unit || prod?.unit || 'Đĩa',
          qty: Number(raw.qty || 1),
          price: Number(raw.price ?? prod?.price ?? 0),
          discount: Number(raw.discount || 0),
          modifiers: raw.modifiers || [],
          note: raw.note || '',
          isTimed: Boolean(raw.isTimed ?? prod?.isTimed ?? false),
          hourlyRate: Number(raw.hourlyRate ?? prod?.hourlyRate ?? 0),
          roundMinutes: Number(raw.roundMinutes ?? raw.roundingMinutes ?? prod?.roundMinutes ?? 15),
          startedAt: raw.startedAt,
        },
        { sendToKitchen: Boolean(raw.sentToKitchen) },
      );
    });

    if (!order) {
      const code = `QT${orderSeq++}`;
      order = {
        id: uid(),
        code,
        storeId,
        orderType: 'DINE_IN',
        takeawayCode: null,
        tableId: table.id,
        tableName: table.name,
        areaName: table.areaName || 'Ngoài sân',
        createdById: actorUser.id,
        createdByName: actorUser.name,
        createdByRole: actorUser.role,
        customerId: body.customer?.id || null,
        customer: body.customer || null,
        status: 'PENDING_PAYMENT',
        subtotal: 0,
        discountType: String(body.discountType || '').toUpperCase() === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
        discountPercent: Number(body.discountPercent || 0),
        discount: Number(body.discount || 0),
        total: 0,
        paid: 0,
        debt: 0,
        note: String(body.note || ''),
        clientId: uid(),
        items: normalizedItems,
        payments: [],
        createdAt: body.startedAt || nowIso(),
      };
      stampOffer(order, offer);
      recalculateOrderTotals(order);
      db.orders.unshift(order);
    } else {
      if (incomingItems !== null) {
        order.items = normalizedItems;
      }
      if (body.note !== undefined) order.note = String(body.note || '');
      if (body.customer !== undefined) {
        order.customer = body.customer || null;
        order.customerId = body.customer?.id || null;
      }
      applyDiscountUpdatesToOrder(order, body);
      recalculateOrderTotals(order);
    }

    table.status = 'OCCUPIED';
    table.activeOrderId = order.id;
    table.openedAt = table.openedAt || body.startedAt || nowIso();
    realtime.to(`store:${storeId}`).emit('order.updated', order);
  }

  emitTableUpdated(table, { actorName: actorUser.name, at: nowIso() });
  emitDataChanged(storeId, 'tables', 'updated', actorUser, { id: table.id, status: table.status });
  res.json(enrichTable(table));
});

api.delete('/tables/:id', (req, res) => {
  if(db.tables.some(t=>t.id===req.params.id && t.activeOrderId))
    return res.status(409).json({message:'Bàn còn đơn đang phục vụ.'});
  const idx = db.tables.findIndex((t) => t.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bàn' });
  const [removed] = db.tables.splice(idx, 1);
  realtime.to(`store:${removed.storeId || 'store-1'}`).emit('table.updated', { ...removed, deleted: true });
  emitDataChanged(removed.storeId || 'store-1', 'tables', 'deleted', getActorUser(req), { id: removed.id });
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
  const offer = dailyOffer(storeId);
  if (!order && !checkOffer(req,res,offer)) return;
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
    stampOffer(order, offer);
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
  emitDataChanged(storeId, 'tables', isNewOrder ? 'opened' : 'updated', actorUser, { tableId: table.id, orderId: order.id });
  emitDataChanged(storeId, 'orders', isNewOrder ? 'created' : 'updated', actorUser, { id: order.id, tableId: table.id });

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
  emitDataChanged(order.storeId, 'tables', 'transferred', getActorUser(req), { fromTableId, toTableId, orderId: order.id });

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

  if (!compatibleOffers(res,[targetTable,...sourceTables])) return;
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
  emitDataChanged(targetOrder.storeId, 'tables', 'merged', actorUser, { targetTableId, freedTableIds, orderId: targetOrder.id });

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

  if (!compatibleOffers(res,[fromTable,toTable])) return;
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
    stampOffer(toOrder, {percent:fromOrder.dailyPercent,revision:fromOrder.dailyOfferId,day:fromOrder.dailyDay});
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
  emitDataChanged(fromOrder.storeId, 'tables', 'split', actorUser, { fromTableId, toTableId, fromOrderId: fromOrder.id, toOrderId: toOrder.id });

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
  emitDataChanged(storeId, 'inventory', 'adjusted', getActorUser(req), { productId, qty: inv.qty });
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
  const actorUser = getActorUser(req);
  emitDataChanged(fromStoreId || getStoreId(req), 'inventory', 'transferred', actorUser, { fromStoreId, toStoreId, productId, qty: amount });
  if (toStoreId && toStoreId !== fromStoreId) {
    emitDataChanged(toStoreId, 'inventory', 'transferred', actorUser, { fromStoreId, toStoreId, productId, qty: amount });
  }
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
  const actorUser = getActorUser(req);
  emitDataChanged(storeId, 'purchase-orders', 'received', actorUser, { id: po.id });
  emitDataChanged(storeId, 'inventory', 'updated', actorUser, { purchaseOrderId: po.id });
  res.json(po);
});

// ======================== ORDERS, TAKEAWAY, KITCHEN & TIMED ITEMS ========================
api.get('/orders/takeaway', (req, res) => {
  const storeId = getStoreId(req);
  let list = db.orders.filter((o) => (!storeId || o.storeId === storeId) && isTakeawayOrder(o));
  if (!req.query.status) list = list.filter(isOpenTakeaway);
  else if (req.query.status !== 'ALL') list = list.filter((o) => o.status === req.query.status);
  const activeCount = list.filter(isOpenTakeaway).length;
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
  if(req.body.clientId && db.orders.some(o=>o.clientId===req.body.clientId))
    return res.status(409).json({message:'Đơn đã tồn tại. Kiểm tra lại trước khi thu tiền.'});
  const offer = dailyOffer(storeId);
  if (!checkOffer(req,res,offer)) return;
  const actorUser = getActorUser(req);
  const sendToKitchen = Boolean(req.body.sendToKitchen);
  const items = (req.body.items || []).map((it) => buildOrderItem(it, { sendToKitchen }));
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const resolvedDiscount = computeOrderDiscount(
    subtotal,
    req.body.discount,
    req.body.discountType,
    req.body.discountPercent,
  );
  const discount = resolvedDiscount.discount;
  const surcharge = Math.max(0, Math.round(Number(req.body.surcharge || 0)));
  const surchargeNote = String(req.body.surchargeNote || '').trim();
  const total = Math.max(0, subtotal - discount + surcharge);
  const code = `QT${orderSeq++}`;
  const customer = db.customers.find((c) => c.id === req.body.customerId) || null;
  const linkedTable = req.body.tableId ? db.tables.find((t) => t.id === req.body.tableId) : null;

  const rawOrderType = String(req.body.orderType || '').toUpperCase();
  if (req.body.tableId && rawOrderType !== 'TAKEAWAY' && (!linkedTable || linkedTable.activeOrderId || linkedTable.storeId !== storeId)) {
    return res.status(409).json({message:'Bàn không còn trống. Tải lại bàn trước khi gọi món.'});
  }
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
    discountType: resolvedDiscount.discountType,
    discountPercent: resolvedDiscount.discountPercent,
    discount,
    surcharge,
    surchargeNote,
    total,
    paid: 0,
    debt: total,
    note: req.body.note || packagingNote || '',
    clientId: req.body.clientId || uid(),
    items,
    payments: [],
    createdAt: nowIso(),
  };
  stampOffer(order, offer);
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
  emitDataChanged(storeId, 'orders', 'created', actorUser, { id: order.id, orderType, tableId: order.tableId });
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
  emitDataChanged(order.storeId, 'orders', 'timer_stopped', getActorUser(req), { id: order.id });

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
  emitDataChanged(order.storeId, 'orders', 'kitchen_sent', actorUser, { id: order.id, ticketId: ticket.id });

  res.json({ ok: true, ticket, order });
});

api.get('/kitchen/tickets', (req, res) => {
  const storeId = getStoreId(req);
  const list = db.kitchenTickets.filter((t) => !storeId || t.storeId === storeId);
  res.json(paged(list, req));
});

api.patch('/orders/:id', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  if (!['DRAFT','PENDING_PAYMENT'].includes(order.status)) return res.status(409).json({message:'Đơn đã đóng.'});
  const actorUser = getActorUser(req);
  if (Array.isArray(req.body?.items)) {
    if (req.body.items.length === 0) {
      if (Number(order.paid || 0) > 0) {
        return res.status(409).json({ message: 'Đơn đã có tiền thanh toán, không thể xóa hết món.' });
      }
      order.items = [];
      order.status = 'CANCELLED';
      recalculateOrderTotals(order);
      freeTableForOrder(order);
      realtime.to(`store:${order.storeId}`).emit('order.updated', order);
      emitDataChanged(order.storeId, 'orders', 'updated', actorUser, { id: order.id });
      return res.json(order);
    }
    const nextItems = [];
    for (const raw of req.body.items) {
      if (!raw || typeof raw !== 'object') continue;
      const prod = raw.product && typeof raw.product === 'object' ? raw.product : null;
      const built = buildOrderItem(
        {
          productId: raw.productId || prod?.id,
          productName: raw.productName || raw.name || prod?.name || 'Món ăn',
          unit: raw.unit || prod?.unit || 'Đĩa',
          qty: Math.max(1, Number(raw.qty || 1)),
          price: Math.max(0, Number(raw.price ?? prod?.price ?? 0)),
          discount: Math.max(0, Number(raw.discount || 0)),
          modifiers: Array.isArray(raw.modifiers) ? raw.modifiers : [],
          note: raw.note || '',
          isTimed: Boolean(raw.isTimed ?? prod?.isTimed ?? false),
          hourlyRate: Number(raw.hourlyRate ?? prod?.hourlyRate ?? 0),
          roundMinutes: Number(raw.roundMinutes ?? raw.roundingMinutes ?? prod?.roundMinutes ?? 15),
          startedAt: raw.startedAt,
        },
        { sendToKitchen: Boolean(raw.sentToKitchen || raw.kitchenStatus === 'SENT') },
      );
      if (built) {
        if (raw.id) built.id = String(raw.id);
        nextItems.push(built);
      }
    }
    if (nextItems.length > 0) {
      order.items = nextItems;
    }
  }
  applyDiscountUpdatesToOrder(order, req.body || {});
  if (req.body?.note !== undefined) order.note = String(req.body.note);
  if (req.body?.recipientName !== undefined) order.recipientName = String(req.body.recipientName || '').trim();
  if (req.body?.recipientPhone !== undefined) order.recipientPhone = normalizePhone(req.body.recipientPhone);
  if (req.body?.pickupNote !== undefined) order.pickupNote = String(req.body.pickupNote || '').trim();
  if (req.body?.pickupTime !== undefined) order.pickupTime = String(req.body.pickupTime || '').trim();
  if (req.body?.deliveryAddress !== undefined) order.deliveryAddress = String(req.body.deliveryAddress || '').trim();
  if (req.body?.packagingNote !== undefined) order.packagingNote = String(req.body.packagingNote || '').trim();
  recalculateOrderTotals(order);
  const tbl = order.tableId ? db.tables.find((t) => t.id === order.tableId) : null;
  if (tbl) emitTableUpdated(tbl);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  emitDataChanged(order.storeId, 'orders', 'updated', actorUser, { id: order.id });
  res.json(order);
});

api.post('/orders/:id/pay', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  if (!['DRAFT', 'PENDING_PAYMENT'].includes(order.status) ||
      (order.total > 0 && Number(order.paid || 0) >= order.total)) {
    return res.status(409).json({ message: 'Đơn đã đóng. Vui lòng tải lại danh sách.' });
  }
  if (order.tableId && !db.tables.some(t => t.id === order.tableId && t.activeOrderId === order.id)) {
    return res.status(409).json({ message: 'Đơn không còn gắn với bàn. Vui lòng tải lại.' });
  }
  const actorUser = getActorUser(req);
  if(!['CASH','VIETQR','CARD','DEBT','TRANSFER','BANK_TRANSFER'].includes(req.body?.method||'CASH'))
    return res.status(400).json({message:'Phương thức thanh toán không hợp lệ.'});
  const next = { ...order, paid: Number(order.paid || 0) };
  const changed = applyDiscountUpdatesToOrder(next, req.body || {});
  const due = next.total - next.paid;
  const amount = Number(req.body?.amount ?? due);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > due ||
      (amount === 0 && due !== 0) ||
      ((order.dailyPercent || isTakeawayOrder(order) || req.body?.settle === true) && amount !== due)) {
    return res.status(409).json({ message: 'Số tiền không khớp. Vui lòng tải lại đơn.' });
  }
  if(req.body.method==='DEBT' && (amount!==due || !order.customerId || !db.customers.some(c=>c.id===order.customerId)))
    return res.status(409).json({message:'Cần chọn khách hàng và xác nhận đúng số tiền ghi nợ.'});
  if (changed) Object.assign(order, next);
  order.paid = next.paid;

  const method = req.body.method || 'CASH';
  const paidAt = nowIso();
  const payment = { id: uid(), actorName:actorUser.name, method, amount, status: 'SUCCESS', createdAt: paidAt };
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

  // A fully discounted order is closed, but no money was received.
  if (amount === 0) {
    realtime.to(`store:${order.storeId}`).emit('order.updated', order);
    emitDataChanged(order.storeId, 'orders', 'closed', actorUser, { id: order.id });
    return res.json(order);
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
  const defaultBank = getDefaultBankAccount(req.body?.bankAccountId);
  const bankAccountNo = defaultBank?.accountNo || '';
  const bankName = defaultBank?.bankName || '';
  const bankAccountName = defaultBank?.accountName || '';
  const speechText =
    method === 'DEBT'
      ? `Đã ghi nợ ${displayTableName} ${amount.toLocaleString('vi-VN')} đồng`
      : buildPaymentSpeechText(amount);
  const payTitle = `Quan Thit • Thanh toán ${methodLabel} (${placeLabel})`;
  const bankPart = bankAccountNo ? ` • TK: ${bankAccountNo}${bankName ? ` (${bankName})` : ''}` : '';
  const payMessage = `${actorUser.name} vừa thanh toán ${amount.toLocaleString('vi-VN')}đ (${methodLabel})${bankPart} • ${placeLabel} (#${order.code})`;

  realtime.to(`store:${order.storeId}`).emit('payment.received', {
    orderId: order.id,
    orderCode: order.code,
    orderType,
    takeawayCode: order.takeawayCode || null,
    tableName: displayTableName,
    method,
    amount,
    bankAccountNo,
    bankName,
    bankAccountName,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    at: paidAt,
    speechText,
    title: payTitle,
    message: payMessage,
  });
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  pushAndBroadcastNotification(order.storeId, {
    type: 'PAYMENT_RECEIVED', method,
    title: payTitle,
    message: payMessage,
    amount,
    method,
    bankAccountNo,
    bankName,
    orderId: order.id,
    orderCode: order.code,
    tableName: displayTableName,
    orderType,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: paidAt,
  });
  emitDataChanged(order.storeId, 'orders', 'paid', actorUser, { id: order.id, method, amount });
  res.json(order);
});

api.post('/orders/:id/cancel', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  if (!['DRAFT','PENDING_PAYMENT'].includes(order.status) || Number(order.paid)>0)
    return res.status(409).json({message:'Không thể hủy đơn đã thu tiền hoặc đã đóng.'});
  if (order.items?.some(i=>i.kitchenSentAt || i.sentToKitchen || i.kitchenStatus==='SENT') &&
      getActorUser(req).role!=='OWNER' && !checkPassword(db.users.find(u=>u.active!==false && u.role==='OWNER'),req.body?.ownerPassword))
    return res.status(403).json({message:'Đơn đã báo bếp. Chủ quán cần xác nhận hủy.'});
  order.status = 'CANCELLED';
  freeTableForOrder(order);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  realtime.to(`store:${order.storeId}`).emit('sync.money', computeLiveMoneySummary(order.storeId));
  emitDataChanged(order.storeId, 'orders', 'cancelled', getActorUser(req), { id: order.id });
  res.json(order);
});

api.post('/orders/:id/refund', (_req,res) =>
  res.status(410).json({message:'Đã tắt hoàn tiền đơn hàng.'}));

// ======================== HÓA ĐƠN ĐIỆN TỬ & CHỮ KÝ SỐ (NĐ 70) ========================
api.get('/einvoice/config', (_req, res) => {
  res.json(db.einvoiceConfig);
});

api.put('/einvoice/config', (req, res) => {
  if (!requireOwner(req, res)) return;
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
  emitDataChanged(getStoreId(req), 'einvoices', 'config_updated', getActorUser(req));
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
  emitDataChanged(order.storeId, 'einvoices', 'issued', getActorUser(req), { id: invoice.id, orderId: order.id });
  res.status(201).json(invoice);
});

// ======================== VIETQR ĐỘNG + TỰ ĐỘNG XÁC NHẬN SAU 6 GIÂY ========================
async function confirmVietQrPayment(order, bankAccount, providerTxId) {
  if (!order || order.status === 'PAID' || order.status === 'CANCELLED') return;
  const remaining = Math.max(0, order.total - order.paid);
  if (remaining <= 0) return;

  order.payments.push({ id: uid(), actorName:'Ngân hàng', method: 'VIETQR', amount: remaining, status: 'SUCCESS', providerTxId, createdAt: nowIso() });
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
  const bankLabel = bankAccount?.bankName || 'VietQR';
  const title = `Quan Thit • VietQR ${bankLabel} +${remaining.toLocaleString('vi-VN')}đ`;
  const message = `Nhận chuyển khoản ${bankLabel} (TK: ${bankAccount?.accountNo || ''}) ${remaining.toLocaleString('vi-VN')}đ • ${placeLabel} (#${order.code})`;
  const payload = {
    orderId: order.id,
    orderCode: order.code,
    orderType,
    takeawayCode: order.takeawayCode || null,
    tableName: displayTableName,
    method: 'VIETQR',
    amount: remaining,
    actorName: `VietQR ${bankLabel}`,
    actorRole: 'SYSTEM',
    bankAccountNo: bankAccount?.accountNo || '',
    bankName: bankLabel,
    bankAccountName: bankAccount?.accountName || '',
    content: `QT${order.code}`,
    at,
    speechText,
    title,
    message,
  };
  realtime.to(`store:${order.storeId}`).emit('payment.received', payload);
  realtime.to(`store:${order.storeId}`).emit('order.updated', order);
  pushAndBroadcastNotification(order.storeId, {
    type: 'VIETQR_CONFIRMED', method:'VIETQR',
    title,
    message,
    amount: remaining,
    method: 'VIETQR',
    bankAccountNo: bankAccount?.accountNo || '',
    bankName: bankLabel,
    orderId: order.id,
    orderCode: order.code,
    tableName: displayTableName,
    orderType,
    actorName: `VietQR ${bankLabel}`,
    actorRole: 'SYSTEM',
    createdAt: at,
  });
  emitDataChanged(order.storeId, 'orders', 'paid', { name: 'VietQR MB Bank' }, { id: order.id, method: 'VIETQR', amount: remaining, immediateSave: true });
  console.log(`[QUAN THIT VIETQR] Đã khớp tự động đơn ${order.code} (+${remaining.toLocaleString('vi-VN')}đ) -> "${speechText}"`);
}

api.post('/orders/:id/vietqr', async (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  if (!['DRAFT', 'PENDING_PAYMENT'].includes(order.status) ||
      (order.total > 0 && Number(order.paid || 0) >= order.total)) {
    return res.status(409).json({ message: 'Đơn đã đóng. Vui lòng tải lại danh sách.' });
  }
  if (order.tableId && !db.tables.some(t => t.id === order.tableId && t.activeOrderId === order.id)) {
    return res.status(409).json({ message: 'Đơn không còn gắn với bàn. Vui lòng tải lại.' });
  }
  if(!['CASH','VIETQR','CARD','DEBT','TRANSFER','BANK_TRANSFER'].includes(req.body?.method||'CASH'))
    return res.status(400).json({message:'Phương thức thanh toán không hợp lệ.'});
  const next = { ...order, paid: Number(order.paid || 0) };
  const changed = applyDiscountUpdatesToOrder(next, req.body || {});
  const due = next.total - next.paid;
  const amount = Number(req.body?.amount ?? due);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > due ||
      amount === 0 ||
      ((order.dailyPercent || isTakeawayOrder(order) || req.body?.settle === true) && amount !== due)) {
    return res.status(409).json({ message: 'Số tiền không khớp. Vui lòng tải lại đơn.' });
  }
  if(req.body.method==='DEBT' && (amount!==due || !order.customerId || !db.customers.some(c=>c.id===order.customerId)))
    return res.status(409).json({message:'Cần chọn khách hàng và xác nhận đúng số tiền ghi nợ.'});
  if (changed) Object.assign(order, next);
  order.paid = next.paid;
  if (changed) {
    const tbl = order.tableId ? db.tables.find((t) => t.id === order.tableId) : null;
    if (tbl) emitTableUpdated(tbl);
    realtime.to(`store:${order.storeId}`).emit('order.updated', order);
    saveDbToDisk(false);
  }
  const bankAccount = getDefaultBankAccount(req.body?.bankAccountId);

  const content = order.code.startsWith('QT') ? order.code : `QT${order.code}`;
  const qr = await generateVietQr({
    bankBin: bankAccount.bankBin,
    accountNo: bankAccount.accountNo,
    accountName: bankAccount.accountName,
    amount,
    content,
  });

  // Mặc định KHÔNG tự giả lập xác nhận — chỉ đóng QR khi nhận webhook ngân hàng thật
  // (SePay/Casso/PayOS) hoặc thu ngân bấm xác nhận. Chỉ tự giả lập nếu bật DEMO_AUTO_CONFIRM_VIETQR=true.
  if (!pgPool && !process.env.RENDER && process.env.DEMO_AUTO_CONFIRM_VIETQR === 'true') {
    setTimeout(() => {
      confirmVietQrPayment(order, bankAccount, `DEMO_SEPAY_${Date.now()}`);
    }, 6000);
  }

  res.json({ ...qr, isStatic: false, bankAccount });
});

// Xử lý chung cho CẢ Webhook (SePay/Casso/PayOS) VÀ Thông báo biến động số dư từ App MB Bank trên máy Chủ quán
function processIncomingBankTransactions(rawTxList, provider = 'sepay') {
  const activeBanks = (db.bankAccounts || []).filter((b) => b && b.active !== false);
  const defaultBank = getDefaultBankAccount();
  const normalizeAcc = (v) => String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const stripLeadingZeros = (v) => normalizeAcc(v).replace(/^0+/, '');
  const accMatches = (a, b) => {
    const na = normalizeAcc(a);
    const nb = normalizeAcc(b);
    if (!na || !nb) return false;
    return na === nb || stripLeadingZeros(na) === stripLeadingZeros(nb);
  };
  const matchedOrders = [];

  for (const tx of rawTxList) {
    if (!tx || typeof tx !== 'object') continue;
    if (String(tx.transferType || '').toLowerCase() === 'out') continue;

    const rawCodeField = String(tx.code || '').trim();
    const content = String(tx.content || tx.description || tx.addInfo || '').trim();
    const combinedText = `${rawCodeField} ${content}`.trim();
    const compactUpper = combinedText.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const amount = Math.round(Number(tx.transferAmount ?? tx.amount ?? 0));
    const reference = String(
      tx.id || tx.referenceCode || tx.reference || tx.tid || `${Date.now()}_${amount}`,
    ).trim();
    const txAccounts = [
      tx.accountNumber,
      tx.subAccount,
      tx.subAccId,
      tx.bank_sub_acc_id,
    ]
      .map(normalizeAcc)
      .filter(Boolean);
    const txAccountDisplay = txAccounts[0] || '';

    if (amount <= 0 || !Number.isSafeInteger(amount)) {
      pushWebhookLog({
        provider,
        status: 'UNMATCHED',
        amount,
        accountNumber: txAccountDisplay,
        content: content.slice(0, 100),
        reason: 'Số tiền giao dịch không hợp lệ (<= 0)',
      });
      continue;
    }
    if (db.orders.some((o) => o.payments?.some((p) => p.providerTxId === `WH_${reference}`))) {
      continue;
    }

    let bank = defaultBank;
    let accountMatchedKnownBank = false;
    if (txAccounts.length > 0 && activeBanks.length > 0) {
      const exactBank = activeBanks.find((b) =>
        txAccounts.some((acc) => accMatches(b.accountNo, acc)),
      );
      if (exactBank) {
        bank = exactBank;
        accountMatchedKnownBank = true;
      }
    }
    if (!bank) continue;

    const openOrders = db.orders.filter((o) => ['DRAFT', 'PENDING_PAYMENT'].includes(o.status));
    let order = null;
    let matchedByCode = false;

    // 1. Khớp trực tiếp mã đơn (VD: QT1005) trong toàn bộ nội dung (tránh bị SMS/MS đứng trước cướp match!)
    for (const o of openOrders) {
      const rawCode = String(o.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!rawCode) continue;
      const withQt = rawCode.startsWith('QT') ? rawCode : `QT${rawCode}`;
      const withoutQt = rawCode.replace(/^QT/, '');
      if (compactUpper.includes(withQt) || (withoutQt.length >= 4 && compactUpper.includes(`MS${withoutQt}`))) {
        order = o;
        matchedByCode = true;
        break;
      }
    }

    // 2. Quét toàn bộ token QT/MS với flag /g
    if (!order) {
      const allMatches = [...combinedText.toUpperCase().matchAll(/(?:QT|MS)\s*[-#:]?\s*([A-Z0-9]+)/g)];
      for (const m of allMatches) {
        const candidate = m[1].replace(/^QT/, '');
        const found = openOrders.find(
          (o) => String(o.code || '').toUpperCase().replace(/^QT/, '') === candidate,
        );
        if (found) {
          order = found;
          matchedByCode = true;
          break;
        }
      }
    }

    // Nếu không khớp mã đơn mà STK cũng không khớp tài khoản quán -> bỏ qua để tránh nhận nhầm
    if (
      !matchedByCode &&
      txAccounts.length > 0 &&
      !accountMatchedKnownBank &&
      defaultBank &&
      normalizeAcc(defaultBank.accountNo) &&
      !txAccounts.some((acc) => accMatches(defaultBank.accountNo, acc))
    ) {
      pushWebhookLog({
        provider,
        status: 'UNMATCHED',
        amount,
        accountNumber: txAccountDisplay,
        content: content.slice(0, 100),
        reason: `STK ${txAccountDisplay} không khớp STK quán (${defaultBank.accountNo})`,
      });
      continue;
    }

    // 3. Dự phòng: nếu khách quét QR tĩnh / xóa nội dung CK, nhưng chỉ có đúng 1 đơn đang chờ khớp CHÍNH XÁC số tiền
    if (!order) {
      const exactAmountMatches = openOrders.filter((o) => {
        const due = Math.max(0, Number(o.total || 0) - Number(o.paid || 0));
        return due > 0 && due === amount;
      });
      if (exactAmountMatches.length === 1) {
        order = exactAmountMatches[0];
      }
    }

    if (!order) {
      pushWebhookLog({
        provider,
        status: 'UNMATCHED',
        amount,
        accountNumber: txAccountDisplay || bank.accountNo,
        content: content.slice(0, 100),
        reason: 'Không tìm thấy đơn chờ thanh toán khớp mã QT hoặc số tiền',
      });
      continue;
    }

    const due = Math.max(0, Number(order.total || 0) - Number(order.paid || 0));
    if (due > 0 && amount >= due) {
      confirmVietQrPayment(order, bank, `WH_${reference}`);
      matchedOrders.push({ orderId: order.id, orderCode: order.code, amount });
      pushWebhookLog({
        provider,
        status: 'MATCHED',
        amount,
        accountNumber: txAccountDisplay || bank.accountNo,
        content: content.slice(0, 100),
        orderCode: order.code,
        reason: `Đã tự động hoàn tất đơn #${order.code}`,
      });
    } else {
      pushWebhookLog({
        provider,
        status: 'UNMATCHED',
        amount,
        accountNumber: txAccountDisplay || bank.accountNo,
        content: content.slice(0, 100),
        orderCode: order.code,
        reason: `Chuyển thiếu tiền (${amount.toLocaleString('vi-VN')}đ < ${due.toLocaleString('vi-VN')}đ)`,
      });
    }
  }

  if (matchedOrders.length > 0) {
    return {
      success: true,
      matched: true,
      count: matchedOrders.length,
      orderId: matchedOrders[0].orderId,
      orderCode: matchedOrders[0].orderCode,
      matchedOrders,
    };
  }
  return { success: true, matched: false };
}

function handleIncomingBankWebhook(req, res) {
  const provider = String(req.params.provider || 'sepay').toLowerCase();
  const rawTxList = Array.isArray(req.body?.data)
    ? req.body.data
    : (req.body?.data && typeof req.body.data === 'object' ? [req.body.data] : [req.body || {}]);
  return res.json(processIncomingBankTransactions(rawTxList, provider));
}

api.post('/webhooks/:provider', handleIncomingBankWebhook);
api.post('/webhooks/:provider/:secret', handleIncomingBankWebhook);

// ======================== SHIFTS ========================
function summarizeShift(shift){
  const eligible=o=>o.storeId===shift.storeId && o.createdAt>=shift.openedAt && (!shift.closedAt||o.createdAt<=shift.closedAt);
  const orders=db.orders.filter(o=>o.storeId===shift.storeId);
  const payments=orders.flatMap(o=>(o.payments||[]).filter(p=>eligible({...p,storeId:o.storeId}) && p.status==='SUCCESS' && p.method!=='DEBT').map(p=>({...p,order:o.id})));
  const sum=list=>list.reduce((total,p)=>total+Number(p.amount),0);
  const cashSales=sum(payments.filter(p=>p.method==='CASH'));
  const movements=db.cashbook.filter(c=>eligible(c)&&c.method==='CASH');
  const income=sum(movements.filter(c=>c.type==='INCOME'));
  const expenses=sum(movements.filter(c=>c.type==='EXPENSE'));
  return {...shift,cashSales,income,expenses,totalSales:sum(payments),nonCash:sum(payments)-cashSales,
    orderCount:new Set(payments.map(p=>p.order)).size,expectedCash:shift.openingCash+cashSales+income-expenses};
}
api.get('/operations',(req,res)=>{
  const storeId=getStoreId(req);
  const devices=[];
  for(const u of db.users)for(const pair of u.sessions||[]){
    if(pair.expiresAt<=Date.now())continue;
    devices.push({id:pair.id,name:u.name,device:pair.device,issuedAt:pair.issuedAt,
      current:pair.accessToken===extractToken(req.headers.authorization),
      online:[...realtime.sockets.values()].some(s=>s.data.session===pair.accessToken)});
  }
  const day=businessDay;
  const today=day(Date.now()),yesterday=day(Date.now()-86400000);
  const staff=new Map(),hours=new Map(),items=new Map();
  const add=(map,k,n)=>map.set(k,(map.get(k)||0)+n);
  let sales=0,previous=0,discount=0;
  for(const o of db.orders.filter(o=>o.storeId===storeId&&o.status==='PAID')){
    const date=o.payments?.at(-1)?.createdAt||o.createdAt;
    if(!Number.isFinite(Date.parse(date)))continue;
    const collected=collectedAmount(o);
    if(day(date)===yesterday)previous+=collected;
    if(day(date)!==today)continue;
    sales+=collected;discount+=Number(o.discount||0);
    add(staff,o.payments?.at(-1)?.actorName||o.createdByName||'Khác',collected);
    add(hours,((new Date(date).getUTCHours()+7)%24)+'h',1);
    for(const it of o.items||[])add(items,it.productName||it.name||'Khác',Number(it.qty));
  }
  const sort=m=>[...m].sort((a,b)=>b[1]-a[1]);
  res.json({today,sales,previous,discount,staff:sort(staff),hours:sort(hours),items:sort(items),devices,
    audit:db.audit.filter(a=>a.storeId===storeId).slice(0,100)});
});
api.post('/operations/revoke',(req,res)=>{
  const user=db.users.find(u=>u.sessions?.some(p=>p.id===req.body?.id));
  const pair=user?.sessions.find(p=>p.id===req.body.id);
  if(!pair || !pair.id || pair.accessToken===extractToken(req.headers.authorization))
    return res.status(409).json({message:'Phiên không còn tồn tại hoặc đang sử dụng.'});
  user.sessions=user.sessions.filter(p=>p!==pair);
  for(const socket of realtime.sockets.values()) if(socket.data.session===pair.accessToken){
    socket.emit('session.revoked');socket.disconnect(true);
  }
  emitDataChanged(getStoreId(req),'sessions','revoked',getActorUser(req),{id:user.id});
  res.json({ok:true});
});
api.get('/shifts/current', (req, res) => {
  const storeId = getStoreId(req);
  const open = db.shifts.find((s) => s.storeId === storeId && s.status === 'OPEN') || null;
  res.json(open ? summarizeShift(open) : null);
});
api.get('/shifts', (req, res) => res.json(paged(db.shifts.filter(x=>x.storeId===getStoreId(req)), req)));
api.post('/shifts/open', (req, res) => {
  const storeId = req.body.storeId || getStoreId(req);
  const actorUser = getActorUser(req);
  if (db.shifts.some(x=>x.storeId===storeId && x.status==='OPEN'))return res.status(409).json({message:'Đang có ca mở.'});
  if (!Number.isSafeInteger(req.body.openingCash) || req.body.openingCash<0) return res.status(400).json({message:'Kiểm tra tiền đầu ca.'});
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
  emitDataChanged(storeId, 'shifts', 'opened', actorUser, { id: shift.id });
  res.status(201).json(shift);
});
api.post('/shifts/:id/close', (req, res) => {
  const s = db.shifts.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy ca' });
  const actorUser = getActorUser(req);
  if(s.status!=='OPEN')return res.status(409).json({message:'Ca đã đóng.'});
  if(!Number.isSafeInteger(req.body.closingCash)||req.body.closingCash<0)return res.status(400).json({message:'Kiểm tra tiền thực đếm.'});
  const live=summarizeShift(s);
  if(req.body.expectedCash!=null && req.body.expectedCash!==live.expectedCash)
    return res.status(409).json({message:'Số tiền đã thay đổi, tải lại trước khi chốt.'});
  Object.assign(s,live,{difference:req.body.closingCash-live.expectedCash,closedBy:actorUser.name});
  s.status = 'CLOSED';
  s.closingCash = Number(req.body.closingCash ?? s.expectedCash);
  s.note=String(req.body.note||'').slice(0,300);
  s.closedAt = nowIso();
  const shiftStoreId = s.storeId || getStoreId(req);
  pushAndBroadcastNotification(shiftStoreId, {
    type: 'SHIFT_CLOSED',
    title: 'Quan Thit • Đóng ca làm việc',
    message: `${actorUser.name} vừa chốt ca • Tiền thực kiểm ${s.closingCash.toLocaleString('vi-VN')}đ`,
    amount: s.closingCash,
    actorName: actorUser.name,
    actorRole: actorUser.role,
    createdAt: s.closedAt,
  });
  emitDataChanged(shiftStoreId, 'shifts', 'closed', actorUser, { id: s.id });
  res.json(s);
});

// ======================== DEBTS ========================
api.get('/debts', (req, res) => res.json(paged(db.debts, req)));
api.post('/debts/pay', (req, res) => {
  const { customerId, supplierId, amount, note } = req.body;
  const val = Number(amount || 0);
  const actorUser = getActorUser(req);
  const storeId = getStoreId(req);
  if (customerId) {
    const c = db.customers.find((x) => x.id === customerId);
    if (c) c.debt = Math.max(0, (c.debt || 0) - val);
    const tx = { id: uid(), type: 'CUSTOMER_PAYMENT', customerId, customerName: c?.name || '', amount: -val, balance: c?.debt || 0, note: note || 'Thu công nợ', createdAt: nowIso() };
    db.debts.unshift(tx);
    emitDataChanged(storeId, 'debts', 'paid', actorUser, { id: tx.id, customerId, amount: val });
    return res.json(tx);
  }
  if (supplierId) {
    const s = db.suppliers.find((x) => x.id === supplierId);
    if (s) s.debt = Math.max(0, (s.debt || 0) - val);
    const tx = { id: uid(), type: 'SUPPLIER_PAYMENT', supplierId, supplierName: s?.name || '', amount: -val, balance: s?.debt || 0, note: note || 'Trả nợ NCC', createdAt: nowIso() };
    db.debts.unshift(tx);
    emitDataChanged(storeId, 'debts', 'paid', actorUser, { id: tx.id, supplierId, amount: val });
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
  const date = String(req.body?.date || businessDay()).trim();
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
  emitDataChanged(storeId, 'cashbook', 'created', actorUser, { id: entry.id });

  res.status(201).json(entry);
});

function updateCashbookEntry(req, res) {
  const idx = db.cashbook.findIndex((c) => c.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy phiếu thu chi' });

  const current = db.cashbook[idx];
  if (current.payrollId) return res.status(409).json({message:'Phiếu chi lương đã chốt.'});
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
  const targetStoreId = updated.storeId || getStoreId(req);
  realtime.to(`store:${targetStoreId}`).emit('sync.money', computeLiveMoneySummary(targetStoreId));
  emitDataChanged(targetStoreId, 'cashbook', 'updated', getActorUser(req), { id: updated.id });
  res.json(updated);
}

api.patch('/cashbook/:id', updateCashbookEntry);
api.put('/cashbook/:id', updateCashbookEntry);

api.delete('/cashbook/:id', (req, res) => {
  const idx = db.cashbook.findIndex((c) => c.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy phiếu thu chi' });
  if (db.cashbook[idx].payrollId) return res.status(409).json({message:'Phiếu chi lương đã chốt.'});
  const [removed] = db.cashbook.splice(idx, 1);
  const targetStoreId = removed.storeId || getStoreId(req);
  realtime.to(`store:${targetStoreId}`).emit('sync.money', computeLiveMoneySummary(targetStoreId));
  emitDataChanged(targetStoreId, 'cashbook', 'deleted', getActorUser(req), { id: removed.id });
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
    return { salaryType: 'CO_DINH', baseRate: 0, workUnits: 0, bonus: 0, allowance: 0, advance: 0, penalty: 0, note: '' };
  }
  if (user.role === 'MANAGER') {
    return { salaryType: 'CO_DINH', baseRate: 0, workUnits: 0, bonus: 0, allowance: 0, advance: 0, penalty: 0, note: '' };
  }
  return { salaryType: 'THEO_CA', baseRate: 0, workUnits: 0, bonus: 0, allowance: 0, advance: 0, penalty: 0, note: '' };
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

// Salary beneficiaries are independent of the store's collection accounts.
// Supported domestic bank BINs from https://api.vietqr.io/v2/banks
const payrollBanks = {
  "970400": "SaigonBank",
  "970403": "Sacombank",
  "970405": "Agribank",
  "970407": "Techcombank",
  "970409": "BacABank",
  "970412": "PVcomBank",
  "970414": "MBV",
  "970415": "VietinBank",
  "970416": "ACB",
  "970418": "BIDV",
  "970419": "NCB",
  "970422": "MBBank",
  "970423": "TPBank",
  "970424": "ShinhanBank",
  "970425": "ABBANK",
  "970426": "MSB",
  "970427": "VietABank",
  "970428": "NamABank",
  "970429": "SCB",
  "970430": "PGBank",
  "970431": "Eximbank",
  "970432": "VPBank",
  "970433": "VietBank",
  "970434": "IndovinaBank",
  "970436": "Vietcombank",
  "970437": "HDBank",
  "970438": "BaoVietBank",
  "970440": "SeABank",
  "970441": "VIB",
  "970443": "SHB",
  "970444": "CBBank",
  "970446": "COOPBANK",
  "970448": "OCB",
  "970449": "LPBank",
  "970452": "KienLongBank",
  "970454": "VietCapitalBank",
  "970457": "Woori",
  "970462": "KookminHN",
  "970463": "KookminHCM"
};
function salaryOwner(req,res,next) {
  const owner=resolveUserFromToken(req.headers.authorization);
  res.set('Cache-Control','private, no-store');
  if (owner?.role!=='OWNER') return res.status(403).json({message:'Chỉ chủ quán được quản lý tài khoản nhận lương.'});
  req.salaryOwner=owner;
  next();
}
api.get('/salary-account/:id',salaryOwner,(req,res)=>{
  const employee=db.users.find(u=>u.id===req.params.id);
  if (!employee) return res.status(404).json({message:'Không tìm thấy nhân viên.'});
  res.json({banks:payrollBanks,account:employee.salaryBank || null});
});
api.put('/salary-account/:id',salaryOwner,(req,res)=>{
  const employee=db.users.find(u=>u.id===req.params.id);
  if (!employee) return res.status(404).json({message:'Không tìm thấy nhân viên.'});
  const {bankBin,accountNo,accountName,revision,confirmPassword}=req.body || {};
  if (!checkPassword(req.salaryOwner,confirmPassword))
    return res.status(403).json({message:'Sai mật khẩu chủ quán.'});
  if ((employee.salaryBank?.revision || '')!==revision)
    return res.status(409).json({message:'Tài khoản đã thay đổi. Đóng và mở lại để kiểm tra.'});
  if (typeof bankBin!=='string' || !Object.hasOwn(payrollBanks,bankBin) ||
      typeof accountNo!=='string' || !/^\d{5,19}$/.test(accountNo) || /^0+$/.test(accountNo) ||
      typeof accountName!=='string' || !/^[\p{L}\p{M} .'-]{2,80}$/u.test(accountName.trim()) || !/\p{L}/u.test(accountName))
    return res.status(400).json({message:'Kiểm tra ngân hàng, số tài khoản 5–19 chữ số và tên chủ tài khoản.'});
  employee.salaryBank={bankBin,bankName:payrollBanks[bankBin],accountNo,
    accountName:accountName.trim().toUpperCase(),revision:crypto.randomUUID()};
  emitDataChanged(getStoreId(req),'payroll','beneficiary',req.salaryOwner,{id:employee.id});
  res.json({ok:true});
});

api.use('/payroll',(req,res,next)=>{
  const actor=resolveUserFromToken(req.headers.authorization);
  if (!['OWNER','MANAGER'].includes(actor?.role)) return res.status(403).json({message:'Không có quyền xem bảng lương.'});
  const entry=db.payrolls.find(e=>encodeURIComponent(e.id)===req.path.split('/')[1] || e.id===req.path.split('/')[1]);
  if (entry && entry.storeId && entry.storeId!==getStoreId(req)) return res.status(403).json({message:'Sai cửa hàng.'});
  if (entry?.status==='PAID' && req.method!=='GET')
    return res.status(409).json({message:'Lương đã được thanh toán. Vui lòng tải lại.'});
  next();
});
function salaryTransfer(req,res,entry) {
  const employee=db.users.find(u=>u.id===entry.userId && u.active!==false);
  const bank=employee?.salaryBank;
  const amount=computePayrollTotal(entry);
  if (resolveUserFromToken(req.headers.authorization)?.role!=='OWNER') {
    res.status(403).json({message:'Chỉ chủ quán được chuyển khoản lương.'});return;
  }
  if (!bank) {
    res.status(409).json({message:'Chưa có tài khoản nhận lương. Vào Nhân viên để cập nhật.'});return;
  }
  if (!Number.isSafeInteger(amount) || amount<=0 || req.body?.amount!==amount ||
      req.body?.userId!==employee.id || req.body?.month!==entry.month ||
      (employee.name || employee.fullName)!==entry.staffName) {
    res.status(409).json({message:'Kiểm tra lại nhân viên, tháng và số tiền thực lĩnh. Vui lòng tải lại.'});return;
  }
  return {bank,amount};
}
api.post('/payroll/:id/transfer',salaryOwner,async(req,res)=>{
  const entry=db.payrolls.find(e=>e.id===req.params.id);
  if (!entry) return res.status(404).json({message:'Không tìm thấy bảng lương.'});
  const transfer=salaryTransfer(req,res,entry);
  if (!transfer) return;
  const {bank,amount}=transfer;
  try {
    const {qrDataUrl,content}=await generateVietQr({...bank,amount,content:'LUONG '+entry.month.replace('-','')+' '+entry.id.slice(-6).replace(/[^A-Za-z0-9]/g,'')});
    if (entry.status==='PAID' || computePayrollTotal(entry)!==amount ||
        db.users.find(u=>u.id===entry.userId)?.salaryBank!==bank)
      return res.status(409).json({message:'Thông tin đã thay đổi. Hãy tải lại.'});
    res.json({...bank,amount,qrDataUrl,content});
  } catch { res.status(503).json({message:'Không tạo được VietQR. Chưa ghi chi.'}); }
});

api.get('/payroll', (req, res) => {
  const storeId = getStoreId(req);
  const month = String(req.query.month || DEFAULT_PAYROLL_MONTH).trim() || DEFAULT_PAYROLL_MONTH;
  ensurePayrollEntriesForMonth(month, storeId);

  const monthAll = db.payrolls.filter((p) => p.month === month && (!p.storeId || p.storeId===storeId));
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
    if (existing.status==='PAID' || (existing.storeId && existing.storeId!==getStoreId(req)))
      return res.status(409).json({message:'Không thể sửa bảng lương đã trả hoặc khác cửa hàng.'});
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
    emitDataChanged(existing.storeId || storeId, 'payroll', 'updated', getActorUser(req), { id: existing.id });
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
  emitDataChanged(storeId, 'payroll', 'created', getActorUser(req), { id: entry.id });
  res.status(201).json(entry);
});

function updatePayrollEntry(req, res) {
  const entry = db.payrolls.find((p) => p.id === req.params.id);
  if (!entry) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bảng lương nhân viên' });

  const body = req.body || {};
  if (body.salaryType !== undefined) {
    const rawType=String(body.salaryType).trim().toUpperCase();
    const nextType=({SHIFT:'THEO_CA',DAY:'THEO_NGAY',HOUR:'THEO_GIO',MONTHLY:'CO_DINH'})[rawType] || rawType;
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


  entry.totalSalary = computePayrollTotal(entry);
  entry.updatedAt = nowIso();
  emitDataChanged(entry.storeId || getStoreId(req), 'payroll', 'updated', getActorUser(req), { id: entry.id });
  res.json(entry);
}

api.patch('/payroll/:id', updatePayrollEntry);
api.put('/payroll/:id', updatePayrollEntry);

api.delete('/payroll/:id', (req, res) => {
  const idx = db.payrolls.findIndex((p) => p.id === req.params.id);
  if (idx < 0) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy bảng lương nhân viên' });
  const [removed] = db.payrolls.splice(idx, 1);
  emitDataChanged(removed.storeId || getStoreId(req), 'payroll', 'deleted', getActorUser(req), { id: removed.id });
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
  const method = String(req.body?.method || req.body?.paymentMethod || '').toUpperCase();
  const amount=computePayrollTotal(entry);
  if (!['CASH','VIETQR'].includes(method) || !Number.isSafeInteger(amount) || amount<=0 ||
      req.body.amount!==amount || req.body.userId!==entry.userId || req.body.month!==entry.month)
    return res.status(409).json({message:'Thông tin chi trả không khớp. Cập nhật ứng dụng và tải lại bảng lương.'});
  if (method==='VIETQR') {
    const transfer=salaryTransfer(req,res,entry);
    if (!transfer) return;
    if (req.body.revision!==transfer.bank.revision || req.body.confirmed!==true)
      return res.status(409).json({message:'Chưa xác nhận chuyển khoản hoặc tài khoản đã thay đổi. Kiểm tra lịch sử ngân hàng trước khi tiếp tục.'});
    entry.beneficiary={bankName:transfer.bank.bankName,last4:transfer.bank.accountNo.slice(-4)};
  }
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
  emitDataChanged(storeId, 'payroll', 'paid', actorUser, { id: entry.id, cashbookId: cashbookEntry.id });
  emitDataChanged(storeId, 'cashbook', 'created', actorUser, { id: cashbookEntry.id });

  res.json({ ok: true, payroll: entry, cashbookEntry });
});

// ======================== NOTIFICATIONS & REALTIME MONEY SYNC ========================
function paymentReceipt(n) {
  if (!['PAYMENT_RECEIVED','VIETQR_CONFIRMED'].includes(n.type)) return undefined;
  const order = db.orders.find(o=>o.id===n.orderId && o.storeId===n.storeId);
  if (!order?.items?.length) return undefined;
  const money = value => Number(value || 0).toLocaleString('vi-VN')+' đ';
  const rows = order.items.map(i=>{
    const name = i.productName || i.product?.name || i.name || db.products.find(p=>p.id===i.productId)?.name || 'Món';
    const modifiers = (Array.isArray(i.modifiers) ? i.modifiers : []).map(m=>m?.name).filter(Boolean);
    return [name + (modifiers.length?' · '+modifiers.join(', '):''),
      i.qty+' × '+money(i.price)+(i.discount?' − '+money(i.discount):'')+' = '+money(i.total ?? i.qty*i.price-(i.discount||0)),
      i.note ? 'Ghi chú: '+i.note : null].filter(Boolean).join('\n');
  });
  return ['Đơn #'+order.code,...rows,
    'Tạm tính: '+money(order.subtotal),
    order.discount ? 'Giảm giá: −'+money(order.discount) : null,
    'Tổng đơn: '+money(order.total),
    (n.method==='DEBT' ? 'Ghi nợ: ' : 'Thanh toán lần này: ')+money(n.amount)
  ].filter(Boolean).join('\n\n');
}

function inbox(req) {
  const user = resolveUserFromToken(req.headers.authorization);
  const storeId = getStoreId(req);
  const hiddenIds = [], notifications = [];
  for (const n of db.notifications) {
    if (n.storeId && n.storeId!==storeId) continue;
    const {readBy=[],hiddenFor=[],...item} = n;
    if (hiddenFor.includes(user?.id)) { hiddenIds.push(n.id); continue; }
    const read = readBy.includes(user?.id);
    notifications.push({...item, read, isRead:read, receipt:item.receipt || paymentReceipt(item)});
  }
  return {notifications,hiddenIds};
}

api.post('/notifications/state', (req,res)=>{
  const user = resolveUserFromToken(req.headers.authorization);
  if (!user) return res.status(401).json({message:'Vui lòng đăng nhập lại.'});
  const {action,ids} = req.body || {};
  if (!['read','clear'].includes(action) || !Array.isArray(ids) || ids.length>250)
    return res.status(400).json({message:'Thao tác thông báo không hợp lệ.'});
  const storeId = getStoreId(req);
  const field = action==='clear'?'hiddenFor':'readBy';
  for (const n of db.notifications) {
    if ((n.storeId && n.storeId!==storeId) || !ids.includes(n.id)) continue;
    n[field] ||= [];
    if (!n[field].includes(user.id)) n[field].push(user.id);
  }
  emitDataChanged(storeId,'notifications',action,user);
  res.json({ok:true});
});
api.get('/notifications', (req,res)=>{
  const {notifications,hiddenIds}=inbox(req);
  const limit = Math.max(1,Math.min(100,Number(req.query.limit || 100)));
  res.json({data:notifications.slice(0,limit),total:notifications.length,hiddenIds});
});

api.get('/sync/online-devices', (req, res) => {
  const storeId = req.query.all === 'true' && getActorUser(req).role==='OWNER' ? null : getStoreId(req);
  const { count, devices, updatedAt } = getOnlineDevices(storeId);
  res.json({ count, devices, updatedAt });
});

api.get('/sync/realtime-state', (req, res) => {
  const storeId = getStoreId(req);
  const money = computeLiveMoneySummary(storeId);
  const {notifications,hiddenIds} = inbox(req);
  res.json({
    money,
    notifications, hiddenIds,
    onlineDevices: getOnlineDevices(storeId),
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
  const costById=new Map(db.products.map(p=>[p.id,p.cost]));
  let cost=0,complete=true;
  const today=businessDay();
  for(const order of db.orders.filter(o=>o.storeId===storeId && o.status==='PAID' && settledDay(o)===today)){
    for(const item of order.items||[]){
      const value=item.cost??costById.get(item.productId);
      if(value==null || !Number.isFinite(Number(value))) complete=false;
      else cost+=Number(value)*Number(item.qty);
    }
  }
  const profit=complete ? revenue-cost : null;
  const totalDebt = db.customers.reduce((s, c) => s + (c.debt || 0), 0);
  res.json({
    revenue,
    todayRevenue: money.todayRevenue,
    ordersCount,
    paidOrdersCount: money.paidOrdersCount,
    pendingOrdersCount: money.pendingOrdersCount,
    totalOrdersCount: money.ordersCount+money.pendingOrdersCount,
    profit, profitEstimated:true, costComplete:complete,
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

api.get('/reports/sales-by-day', (req, res) => {
  const storeId = getStoreId(req);
  const actor = getActorUser(req);
  // Nhân viên (CASHIER) chỉ được xem doanh thu NGÀY HÔM ĐÓ, không được xem 7 ngày
  const requestedDays = actor?.role === 'CASHIER' ? 1 : Number(req.query.days || 7);
  const days = Math.max(1, Math.min(90, requestedDays));
  const dayMap = new Map();
  const now = new Date(Date.now()+25200000);

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    dayMap.set(d, { date: d, revenue: 0, orders: 0 });
  }

  for (const o of db.orders) {
    if (o.status !== 'PAID') continue;
    if (storeId && o.storeId && o.storeId !== storeId) continue;
    const dateKey = settledDay(o);
    if (!dayMap.has(dateKey)) continue;
    const cur = dayMap.get(dateKey);
    cur.revenue += collectedAmount(o);
    cur.orders += 1;
    dayMap.set(dateKey, cur);
  }

  const result = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  res.json(result);
});

// ======================== ADMIN RESET DATA ========================
api.post('/admin/reset-data', (req, res) => {
  const owner = getActorUser(req);
  const password = String(req.body?.password ?? '');

  if (!owner || !password || !checkPassword(owner,password)) {
    return res.status(401).json({
      statusCode: 401,
      message: 'Mật khẩu chủ sở hữu không đúng',
    });
  }

  const keptOwner = {
    id: owner.id || 'user-1',
    email: owner.email || process.env.POS_OWNER_EMAIL || '',
    name: owner.name || 'Chủ quán',
    phone: owner.phone || process.env.POS_OWNER_PHONE || '',
    password: '', credential:owner.credential, sessions:owner.sessions,
    role: 'OWNER',
    storeIds: ['store-1'],
    active: true,
  };

  const removedStaffUsers = db.users.filter((u) => u && u.id !== keptOwner.id);

  db.tenant = { id: 'tenant-1', code: 'QUANTHIT', name: 'Quán Thịt' };
  db.stores = [
    { id: 'store-1', code: 'QT01', name: 'Quán Thịt', address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà', phone: process.env.POS_STORE_PHONE || '', createdAt: nowIso() },
  ];
  db.users = [keptOwner];
  db.areas = [{ id: 'area-1', name: 'Ngoài sân' }];
  db.categories = OFFICIAL_CATEGORIES.map((c) => ({ ...c }));
  // Retain configured payment accounts when resetting the menu.
  db.products = cloneOfficialMenuProducts();
  db.inventory = [];
  db.tables = [];
  db.orders = [];
  db.purchaseOrders = [];
  db.suppliers = [];
  db.customers = [];
  db.promotions = [];
  db.shifts = [];
  db.debts = [];
  db.cashbook = [];
  db.payrolls = [];
  db.einvoices = [];
  db.kitchenTickets = [];
  db.notifications = [];

  orderSeq = 1001;
  takeawaySeq = 1;
  kitchenSeq = 1;
  einvoiceSeq = 1;

  const storeId = getStoreId(req);
  const money = computeLiveMoneySummary('store-1');
  realtime.to('store:store-1').emit('sync.money', money);
  emitDataChanged('store-1', 'all', 'reset', keptOwner, { immediateSave: true });
  if (storeId && storeId !== 'store-1') {
    realtime.to(`store:${storeId}`).emit('sync.money', money);
    emitDataChanged(storeId, 'all', 'reset', keptOwner);
  }
  for (const removedUser of removedStaffUsers) {
    emitUserPermissionsUpdated({
      userId: removedUser.id,
      active: false,
      role: removedUser.role,
      deleted: true,
      storeIds: removedUser.storeIds || [],
    });
  }

  res.json({
    ok: true,
    message: 'Đã xóa toàn bộ dữ liệu, chỉ giữ lại Chủ sở hữu',
  });
});

// ======================== ADMIN BACKUP & NON-DESTRUCTIVE RESTORE ========================
api.get('/admin/backup', (req, res) => {
  const actorUser = requireOwner(req, res);
  if (!actorUser) return;
  if (actorUser.role!=='OWNER') return res.status(403).json({message:'Chỉ chủ quán có quyền quản lý bản sao.'});

  res.json({
    version: 1,
    exportedAt: nowIso(),
    storageMode: pgReady ? 'postgresql' : 'local-file',
    snapshot: {...serializeDbState(), users: db.users.map(({sessions,credential,password,invitation,resetInvite,...user})=>user)},
  });
});

api.post('/admin/restore', async (req, res) => {
  const actorUser = requireOwner(req, res);
  if (!actorUser) return;
  if (actorUser.role!=='OWNER') return res.status(403).json({message:'Chỉ chủ quán có quyền quản lý bản sao.'});

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const mode = body.mode === 'replace' ? 'replace' : 'merge';
  if(pgPool && mode==='merge' && !checkPassword(actorUser,body.confirmPassword))
    return res.status(403).json({message:'Dữ liệu trực tuyến được bảo vệ. Chủ quán cần xác nhận trước khi khôi phục.'});

  let rawSnapshot = body.snapshot && typeof body.snapshot === 'object'
    ? body.snapshot
    : (body.data && typeof body.data === 'object'
        ? body.data
        : (body.db && typeof body.db === 'object' ? body.db : body));

  if (rawSnapshot && typeof rawSnapshot === 'object' && rawSnapshot.snapshot && typeof rawSnapshot.snapshot === 'object') {
    rawSnapshot = rawSnapshot.snapshot;
  }

  const hasValidPayload = rawSnapshot && typeof rawSnapshot === 'object' && (
    DB_ARRAY_KEYS.some((k) => Array.isArray(rawSnapshot[k])) ||
    (rawSnapshot.einvoiceConfig && typeof rawSnapshot.einvoiceConfig === 'object') ||
    (rawSnapshot._seq && typeof rawSnapshot._seq === 'object')
  );

  if (!hasValidPayload) {
    return res.status(400).json({
      statusCode: 400,
      message: 'Dữ liệu sao lưu không hợp lệ hoặc bị trống',
    });
  }

  if (mode === 'replace') {
    if (!Array.isArray(rawSnapshot.users) || !Array.isArray(rawSnapshot.stores) || !rawSnapshot.stores.length ||
        !Array.isArray(rawSnapshot.orders) || !Array.isArray(rawSnapshot.products) ||
        !rawSnapshot.users.some(u=>u?.id===actorUser.id && u.role==='OWNER'))
      return res.status(400).json({message:'Bản sao thiếu dữ liệu hoặc khác chủ quán.'});
    // Restore business data only. Logins, roles and live permissions are managed separately.
    rawSnapshot.users=db.users;
    rawSnapshot.audit=db.audit;
    hydrateDbState(rawSnapshot);
    protectUsers();
  } else {
    // A merge must not replace the active owner password.
    mergeArrayByKeys(db.stores, rawSnapshot.stores, [
      (s) => s?.code,
    ]);
    mergeArrayByKeys(db.areas, rawSnapshot.areas, [
      (a) => a?.name,
    ]);
    mergeArrayByKeys(db.categories, rawSnapshot.categories, [
      (c) => c?.name,
    ]);
    mergeArrayByKeys(db.bankAccounts, rawSnapshot.bankAccounts, [
      (b) => String(b?.accountNo || '').replace(/\s+/g, ''),
    ]);
    mergeArrayByKeys(db.products, rawSnapshot.products, [
      (p) => p?.code || p?.sku,
    ]);
    mergeArrayByKeys(db.inventory, rawSnapshot.inventory, [
      (inv) => (inv?.productId ? `${inv.storeId || 'store-1'}::${inv.productId}` : ''),
    ]);
    mergeArrayByKeys(db.tables, rawSnapshot.tables, [
      (t) => (t?.name ? `${t.storeId || 'store-1'}::${String(t.name).trim().toLowerCase()}` : ''),
    ]);
    mergeArrayByKeys(db.orders, rawSnapshot.orders, [
      (o) => o?.code,
    ]);
    mergeArrayByKeys(db.purchaseOrders, rawSnapshot.purchaseOrders, [
      (po) => po?.code,
    ]);
    mergeArrayByKeys(db.suppliers, rawSnapshot.suppliers, [
      (s) => normalizePhone(s?.phone),
    ]);
    mergeArrayByKeys(db.customers, rawSnapshot.customers, [
      (c) => normalizePhone(c?.phone),
    ]);
    mergeArrayByKeys(db.promotions, rawSnapshot.promotions, [
      (p) => p?.code,
    ]);
    mergeArrayByKeys(db.shifts, rawSnapshot.shifts, []);
    mergeArrayByKeys(db.debts, rawSnapshot.debts, []);
    mergeArrayByKeys(db.cashbook, rawSnapshot.cashbook, []);
    mergeArrayByKeys(db.payrolls, rawSnapshot.payrolls, []);
    mergeArrayByKeys(db.einvoices, rawSnapshot.einvoices, [
      (e) => e?.orderId,
      (e) => e?.cqtCode,
    ]);
    mergeArrayByKeys(db.kitchenTickets, rawSnapshot.kitchenTickets, [
      (k) => k?.ticketNo,
    ]);
    mergeArrayByKeys(db.notifications, rawSnapshot.notifications, []);

    const srcEinv = rawSnapshot.einvoiceConfig && typeof rawSnapshot.einvoiceConfig === 'object'
      ? rawSnapshot.einvoiceConfig
      : null;
    if (srcEinv && srcEinv.connected) {
      db.einvoiceConfig = {
        ...db.einvoiceConfig,
        ...srcEinv,
        digitalSignature: {
          ...(db.einvoiceConfig?.digitalSignature || {}),
          ...(srcEinv.digitalSignature && typeof srcEinv.digitalSignature === 'object' ? srcEinv.digitalSignature : {}),
        },
      };
    }

    const seq = (rawSnapshot._seq && typeof rawSnapshot._seq === 'object' && rawSnapshot._seq)
      || (rawSnapshot.seq && typeof rawSnapshot.seq === 'object' && rawSnapshot.seq)
      || (body._seq && typeof body._seq === 'object' && body._seq)
      || {};
    orderSeq = Math.max(orderSeq, Number(seq.orderSeq || 0), 1001 + db.orders.length);
    takeawaySeq = Math.max(takeawaySeq, Number(seq.takeawaySeq || 0));
    kitchenSeq = Math.max(kitchenSeq, Number(seq.kitchenSeq || 0), 1 + db.kitchenTickets.length);
    einvoiceSeq = Math.max(einvoiceSeq, Number(seq.einvoiceSeq || 0), 1 + db.einvoices.length);
  }

  ensureOfficialMenuSeeded(db);
  await saveDbToDisk({ immediate: true });

  const targetStores = new Set(['store-1', getStoreId(req)]);
  for (const s of db.stores) {
    if (s?.id) targetStores.add(s.id);
  }
  for (const d of connectedDevices.values()) {
    if (d?.storeId) targetStores.add(d.storeId);
  }

  const restoredEvent = emitDataChanged('store-1', 'all', 'restored', actorUser, { skipSave: true });
  for (const sid of targetStores) {
    if (sid !== 'store-1') {
      realtime.to(`store:${sid}`).emit('data.changed', restoredEvent);
    }
    realtime.to(`store:${sid}`).emit('sync.money', computeLiveMoneySummary(sid));
  }

  res.json({
    ok: true,
    mode,
    counts: {
      users: db.users.length,
      products: db.products.length,
      tables: db.tables.length,
      orders: db.orders.length,
      cashbook: db.cashbook.length,
      payrolls: db.payrolls.length,
    },
    message: 'Đã khôi phục & gộp dữ liệu thành công (giữ nguyên toàn bộ dữ liệu cũ)!',
  });
});

api.get('/reports/top-products', (req, res) => {
  const map = new Map();
  for (const o of db.orders.filter(x=>x.status==='PAID' && x.storeId===getStoreId(req))) {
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
  const actor=getActorUser(req),storeId=getStoreId(req),syncedOrders=[],syncedCustomers=[],conflicts=[];
  if(!Array.isArray(req.body?.orders||[])||!Array.isArray(req.body?.customers||[]))return res.sendStatus(400);
  for(const o of req.body?.orders||[]){
    if(!o || typeof o.clientId!=='string'||!o.clientId)continue;
    const hash=crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
    const existing=db.orders.find(x=>x.clientId===o.clientId);
    if(existing){
      if(existing.offlineDigest===hash && existing.storeId===storeId)syncedOrders.push(o.clientId);
      else conflicts.push(o.clientId);
      continue;
    }
    const method=o.paymentMethod||o.payments?.[0]?.method;
    const valid=Array.isArray(o.items)&&o.items.length&&o.items.every(i=>i&&Number.isSafeInteger(i.price)&&i.price>=0&&Number.isFinite(i.qty)&&i.qty>0);
    const subtotal=valid?o.items.reduce((s,i)=>s+i.qty*i.price-Number(i.discount||0),0):0;
    if(!valid || (o.storeId && o.storeId!==storeId) || o.tableId || !Number.isSafeInteger(o.total) || o.total<=0 ||
      o.total>subtotal || o.total!==o.paid || subtotal!==o.subtotal || subtotal-Number(o.discount||0)!==o.total ||
      !['CASH','CARD'].includes(method) || o.status==='CANCELLED'){
      conflicts.push(o.clientId);continue;
    }
    const createdAt=nowIso();
    const saved={id:uid(),code:'QT'+orderSeq++,storeId,clientId:o.clientId,offlineDigest:hash,
      orderType:o.orderType==='TAKEAWAY'?'TAKEAWAY':'DINE_IN',createdById:actor.id,createdByName:actor.name,
      items:o.items.map(i=>({...i,productName:i.productName||i.name||'Món',total:i.qty*i.price-Number(i.discount||0)})),subtotal,total:o.total,paid:o.total,discount:subtotal-o.total,debt:0,status:'PAID',note:o.note,
      createdAt,offlineAt:o.createdAt,payments:[{id:uid(),amount:o.total,method,status:'SUCCESS',actorName:actor.name,createdAt}]};
    db.orders.unshift(saved);syncedOrders.push(o.clientId);
    emitDataChanged(storeId,'orders','synced',actor,{id:saved.id});
  }
  for(const c of req.body?.customers||[]){
    if(!c?.clientId || !c.name || !c.phone)continue;
    const old=db.customers.find(x=>x.clientId===c.clientId || normalizePhone(x.phone)===normalizePhone(c.phone));
    if(!old)db.customers.unshift({id:uid(),clientId:c.clientId,storeId,name:String(c.name),phone:normalizePhone(c.phone),debt:0,points:0});
    if(!old || (old.storeId===storeId && old.clientId===c.clientId && old.name===c.name && old.phone===normalizePhone(c.phone)))syncedCustomers.push(c.clientId);
  }
  res.json({syncedOrders,syncedCustomers,conflicts});
});

api.get('/sync/pull', (req, res) => {
  res.json({
    products: db.products,
    customers: db.customers,
    categories: db.categories,
    areas: db.areas,
    tables: db.tables.filter(t=>!t.storeId||t.storeId===getStoreId(req)).map(enrichTable),
    einvoiceConfig: {...db.einvoiceConfig,password:'',digitalSignature:undefined},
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
  if (!requireOwner(req, res)) return;
  Object.assign(db.einvoiceConfig, req.body, {
    serial: req.body?.symbol || req.body?.serial || db.einvoiceConfig.serial,
    templateCode: req.body?.templateNo || req.body?.templateCode || db.einvoiceConfig.templateCode,
    connected: req.body?.connected !== undefined ? Boolean(req.body.connected) : true,
    updatedAt: nowIso(),
  });
  emitDataChanged(getStoreId(req), 'einvoices', 'config_updated', getActorUser(req));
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
  emitDataChanged(order.storeId, 'einvoices', 'issued', getActorUser(req), { id: inv.id, orderId: order.id });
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
  emitDataChanged(order.storeId, 'orders', 'kitchen_sent', actorUser, { id: order.id, tableId: table.id });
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
  emitDataChanged(order?.storeId || from.storeId || getStoreId(req), 'tables', 'transferred', getActorUser(req), { fromTableId: from.id, toTableId: to.id });
  res.json({ ok: true, from: enrichTable(from), to: enrichTable(to) });
});

api.post('/tables/:id/merge', (req, res) => {
  const target = db.tables.find((t) => t.id === req.params.id);
  const sources = (req.body?.sourceTableIds || []).map((id) => db.tables.find((t) => t.id === id)).filter(Boolean);
  if (!target || !target.activeOrderId || !sources.length) return res.status(400).json({ statusCode: 400, message: 'Chọn ít nhất 1 bàn để gộp' });
  const targetOrder = db.orders.find((o) => o.id === target.activeOrderId);
  if (!compatibleOffers(res,[target,...sources])) return;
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
  emitDataChanged(targetOrder?.storeId || target.storeId || getStoreId(req), 'tables', 'merged', getActorUser(req), { targetTableId: target.id });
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
  stampOffer(newOrder, {percent:fromOrder.dailyPercent,revision:fromOrder.dailyOfferId,day:fromOrder.dailyDay});
  recalculateOrderTotals(newOrder);
  db.orders.unshift(newOrder);
  if (to) { to.status = 'OCCUPIED'; to.activeOrderId = newOrder.id; to.openedAt = nowIso(); emitTableUpdated(to); }
  if (!fromOrder.items.length) { fromOrder.status = 'CANCELLED'; from.status = 'EMPTY'; from.activeOrderId = null; from.openedAt = null; }
  emitTableUpdated(from);
  emitDataChanged(fromOrder.storeId, 'tables', 'split', actorUser, { fromTableId: from.id, toTableId: to?.id || null, newOrderId: newOrder.id });
  res.status(201).json({ ok: true, from: enrichTable(from), newOrder });
});

api.post('/orders/:id/items', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  if (!isOpenTakeaway(order) ||
      (order.tableId && !db.tables.some(t => t.id === order.tableId && t.activeOrderId === order.id))) {
    return res.status(409).json({ message: 'Đơn đã đóng hoặc chuyển bàn. Vui lòng tải lại danh sách.' });
  }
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
  emitDataChanged(order.storeId, 'orders', 'items_added', actorUser, { id: order.id });
  res.json(order);
});

api.post('/orders/:id/kitchen', (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ statusCode: 404, message: 'Không tìm thấy đơn hàng' });
  const actorUser = getActorUser(req);
  order.items.forEach((it) => { it.kitchenStatus = 'SENT'; it.kitchenSentAt = nowIso(); });
  const ticket = createKitchenTicket(order, order.items, actorUser, req.body?.note);
  realtime.to(`store:${order.storeId}`).emit('kitchen.sent', { tableName: order.tableName, orderCode: order.code, ticket });
  emitDataChanged(order.storeId, 'orders', 'kitchen_sent', actorUser, { id: order.id });
  res.json({ ok: true, ticket });
});

// ======================== iOS NATIVE INSTALLER (.mobileconfig + manifest.plist) ========================
function getPublicOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'quan-thit-pos.onrender.com').split(',')[0].trim();
  return `${proto}://${host}`;
}

function getLogoBase64() {
  const candidates = [
    path.join(WEB_DIST, 'logo.jpg'),
    path.resolve(__dirname, '../web/public/logo.jpg'),
    path.resolve(__dirname, '../mobile/assets/images/logo.jpg'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p).toString('base64');
    } catch { /* ignore */ }
  }
  return '';
}

function sendIosMobileConfig(req, res) {
  const origin = getPublicOrigin(req);
  const targetUrl = `${origin}/`;
  const iconB64 = getLogoBase64();
  const iconXml = iconB64 ? `\n        <key>Icon</key>\n        <data>${iconB64}</data>` : '';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>Quán Thịt</string>
      <key>PayloadDescription</key>
      <string>Cài đặt biểu tượng ứng dụng Quán Thịt POS toàn màn hình trên iPhone</string>
      <key>PayloadDisplayName</key>
      <string>Quán Thịt POS</string>
      <key>PayloadIdentifier</key>
      <string>vn.quanthit.pos.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>8F3A9C10-2208-4B1E-9A77-202006522082</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>${iconXml}
      <key>URL</key>
      <string>${targetUrl}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Cài đặt ứng dụng Quán Thịt POS (Bán nhanh • Thu chuẩn • Quản gọn) trực tiếp lên màn hình chính iPhone — miễn phí, tự động cập nhật, không hết hạn.</string>
  <key>PayloadDisplayName</key>
  <string>Quán Thịt POS (iPhone)</string>
  <key>PayloadIdentifier</key>
  <string>vn.quanthit.pos.profile</string>
  <key>PayloadOrganization</key>
  <string>Quán Thịt — Since 2020</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>1A2B3C4D-2208-4F90-8E11-202006522082</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;

  res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="QuanThit-iPhone.mobileconfig"');
  res.setHeader('Cache-Control', 'no-store');
  res.send(xml);
}

api.get('/ios/QuanThit-iPhone.mobileconfig', sendIosMobileConfig);
app.get('/QuanThit-iPhone.mobileconfig', sendIosMobileConfig);

api.get('/ios/manifest.plist', (req, res) => {
  const origin = getPublicOrigin(req);
  const ipaUrl = 'https://github.com/BuiVanDat2208/quan-thit-pos/releases/download/latest/QuanThit-POS-iOS.ipa';
  const iconUrl = `${origin}/logo.jpg`;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>${ipaUrl}</string>
        </dict>
        <dict>
          <key>kind</key>
          <string>display-image</string>
          <key>url</key>
          <string>${iconUrl}</string>
        </dict>
        <dict>
          <key>kind</key>
          <string>full-size-image</string>
          <key>url</key>
          <string>${iconUrl}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>vn.quanthit.pos</string>
        <key>bundle-version</key>
        <string>1.0.16</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>Quán Thịt</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>`;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(plist);
});

app.use('/api/v1', api);

// Serve Web POS build — never cache index.html or sw.js so iOS Safari always loads matching JS chunks
app.use(
  express.static(WEB_DIST, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('manifest.json')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }),
);
app.get('/assets/*', (_req, res) => {
  res.status(404).type('text/plain').send('Asset not found');
});
app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(WEB_DIST, 'index.html'));
});

// Global Express error middleware — never leak raw HTML 500/505 pages on API calls
app.use((err, req, res, _next) => {
  console.error('[EXPRESS ERROR]', req.method, req.originalUrl, err?.message || err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({
    statusCode: err?.status || 500,
    message: err?.message || 'Máy chủ tạm bận, vui lòng thử lại.',
  });
});

async function dailySnapshot(){
  const key = 'daily:'+new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  await pgPool.query(`INSERT INTO quanthit_state (id,payload,revision)
    SELECT $1,payload,revision FROM quanthit_state WHERE id='main' ON CONFLICT(id) DO NOTHING`,[key]);
  const {rows:[copy]}=await pgPool.query("SELECT jsonb_typeof(payload->'orders')='array' AND jsonb_typeof(payload->'users')='array' AND jsonb_typeof(payload->'products')='array' AS valid FROM quanthit_state WHERE id=$1",[key]);
  if (!copy?.valid) throw Error('Không xác minh được bản sao ngày');
  await pgPool.query("DELETE FROM quanthit_state WHERE id LIKE 'daily:%' AND updated_at < now()-interval '31 days'");
}
async function boot() {
  await initPgStorage();
  protectUsers();
  if (pgPool) {
    if(!await posStorage.save()) throw Error('Không lưu được tài khoản');
    await dailySnapshot();
    setInterval(()=>dailySnapshot().catch(()=>console.error('Lỗi sao lưu ngày')),3600000).unref();
  } else saveDbToDisk(true);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n=============================================================`);
    console.log(`  Quan Thit POS Server đang chạy!`);
    console.log(`  Web POS (PC & Mobile): http://localhost:${PORT}`);
    console.log(`  Storage Mode:          ${pgReady ? 'PostgreSQL (DATABASE_URL)' : `Local JSON (${DATA_FILE})`}`);
    console.log(`  Real-Time Sync:        /realtime (devices.online, data.changed, user.permissions.updated)`);
    console.log(`  Sổ Thu Chi & Lương:    /api/v1/cashbook & /api/v1/payroll`);
    console.log(`  Hóa đơn điện tử NĐ70:  MobiFone / CyberLotus / XCyber / VNPT / Viettel`);
    console.log(`=============================================================\n`);
  });
}

boot().catch(err => {
  console.error('Không thể khởi động POS. Kiểm tra PostgreSQL và dữ liệu đã chuyển.', err.code || 'storage');
  process.exit(1);
});
