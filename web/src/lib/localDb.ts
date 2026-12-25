import type { AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { money } from './format';
import { broadcastLocalEvent } from './realtimeBus';

const STORAGE_KEY = 'quanthit-local-db-v3';

export const DEFAULT_BANK_ACCOUNT = {
  id: 'bank-mb-default',
  bankBin: '970422',
  bankName: 'MB Bank',
  accountNo: '6522082003',
  accountName: 'BUI VAN DAT',
  provider: 'SEPAY' as const,
  isDefault: true,
};

export const BANK_NAMES: Record<string, string> = {
  '970422': 'MB Bank',
  '970436': 'Vietcombank',
  '970407': 'Techcombank',
  '970415': 'VietinBank',
  '970418': 'BIDV',
  '970416': 'ACB',
  '970432': 'VPBank',
  '970423': 'TPBank',
  '970405': 'Agribank',
  '970403': 'Sacombank',
  '970441': 'VIB',
  '970437': 'HDBank',
};

export function buildVietQrUrl(
  bankBin: string,
  accountNo: string,
  accountName: string,
  amount: number,
  content: string,
): string {
  const amt = Math.max(0, Math.round(Number(amount || 0)));
  return `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png?amount=${amt}&addInfo=${encodeURIComponent(content)}&accountName=${encodeURIComponent(accountName)}`;
}

export function buildStaticVietQrUrl(
  bankBin: string,
  accountNo: string,
  accountName: string,
): string {
  return `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png?accountName=${encodeURIComponent(accountName)}`;
}

export interface ProductModifier {
  id: string;
  name: string;
  price: number;
  group?: string;
}

export interface SelectedModifier {
  name: string;
  price: number;
}

export interface LocalStore {
  id: string;
  name: string;
  address?: string;
  phone?: string;
}

export interface LocalUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  password?: string;
  role: 'OWNER' | 'MANAGER' | 'CASHIER';
  storeIds: string[];
  tenantId: string;
  active: boolean;
}

function normalizePhone(v?: string): string {
  return String(v || '')
    .trim()
    .replace(/[\s.-]+/g, '');
}

function sanitizeUser(u: LocalUser): Omit<LocalUser, 'password'> {
  const { password: _pw, ...rest } = u;
  return rest;
}

function makeLocalError(message: string, status: number, config: AxiosRequestConfig): never {
  const err = new Error(message) as Error & {
    isAxiosError: boolean;
    config: AxiosRequestConfig;
    response: { status: number; statusText: string; data: { message: string }; headers: Record<string, string>; config: AxiosRequestConfig };
  };
  err.isAxiosError = true;
  err.config = config;
  err.response = {
    status,
    statusText: 'Error',
    data: { message },
    headers: {},
    config,
  };
  throw err;
}

export interface LocalCategory {
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
}

export interface LocalProduct {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  unit: string;
  price: number;
  cost: number;
  trackStock: boolean;
  categoryId: string;
  imageUrl?: string;
  modifiers?: ProductModifier[];
  isTimed?: boolean;
  roundMinutes?: number;
}

interface LocalInventory {
  id: string;
  storeId: string;
  productId: string;
  qty: number;
}

interface LocalCustomer {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  points: number;
  debt: number;
}

interface LocalSupplier {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  taxCode?: string;
  debt: number;
}

interface LocalPromotion {
  id: string;
  name: string;
  code?: string;
  type: 'PERCENT' | 'AMOUNT' | 'BUY_X_GET_Y';
  value?: number;
  conditions?: Record<string, unknown>;
  active: boolean;
  startAt?: string;
  endAt?: string;
}

export interface LocalOrderItem {
  id: string;
  productId: string;
  qty: number;
  price: number;
  discount: number;
  name: string;
  modifiers?: SelectedModifier[];
  note?: string;
  isTimed?: boolean;
  startedAt?: string;
  durationMinutes?: number;
  roundMinutes?: number;
  sentToKitchen?: boolean;
  product?: { name: string };
}

interface LocalPayment {
  id: string;
  method: string;
  amount: number;
  status: string;
  createdAt: string;
}

export interface LocalOrder {
  id: string;
  clientId?: string;
  code: string;
  storeId: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  takeawayCode?: string;
  recipientName?: string;
  recipientPhone?: string;
  pickupNote?: string;
  packagingNote?: string;
  customerId?: string | null;
  customer?: { id: string; name: string; phone?: string } | null;
  user?: { id: string; name: string; email: string };
  tableId?: string | null;
  tableName?: string;
  createdByName?: string;
  createdByRole?: string;
  status: 'DRAFT' | 'PENDING_PAYMENT' | 'PAID' | 'CANCELLED' | 'REFUNDED';
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  debt: number;
  note?: string;
  kitchenSentAt?: string;
  items: LocalOrderItem[];
  payments: LocalPayment[];
  createdAt: string;
}

export interface LocalNotification {
  id: string;
  storeId: string;
  title: string;
  message: string;
  type: 'order' | 'payment' | 'product' | 'info' | 'error';
  category: 'payment' | 'order' | 'table' | 'staff' | 'info';
  read: boolean;
  actorName?: string;
  orderId?: string;
  orderCode?: string;
  tableName?: string;
  amount?: number;
  method?: string;
  createdAt: string;
}

export interface LocalDiningTable {
  id: string;
  storeId: string;
  name: string;
  area: string;
  seats: number;
  isTimedRoom?: boolean;
  hourlyRate?: number;
  roundMinutes?: number;
  activeOrderId?: string | null;
  occupiedSince?: string | null;
}

export type EInvoiceProvider = 'MOBIFONE' | 'CYBERLOTUS' | 'XCYBER' | 'VNPT' | 'VIETTEL';

export interface LocalEInvoiceConfig {
  provider: EInvoiceProvider;
  taxCode: string;
  companyName: string;
  companyAddress: string;
  symbol: string;
  templateNo: string;
  username: string;
  password?: string;
  signatureType: 'HSM_CLOUD' | 'USB_TOKEN';
  autoIssue: boolean;
  connected: boolean;
  updatedAt?: string;
}

export interface LocalEInvoice {
  id: string;
  storeId: string;
  orderId: string;
  orderCode: string;
  provider: EInvoiceProvider;
  templateNo: string;
  symbol: string;
  invoiceNo: string;
  cqtCode: string;
  buyerName: string;
  buyerTaxCode?: string;
  buyerAddress?: string;
  buyerEmail?: string;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  total: number;
  status: 'ISSUED' | 'PENDING' | 'CANCELLED';
  items: { name: string; qty: number; price: number; amount: number }[];
  issuedAt: string;
}

interface LocalPurchaseOrder {
  id: string;
  code: string;
  storeId: string;
  supplierId?: string;
  supplier?: { id: string; name: string };
  status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  total: number;
  note?: string;
  items: { productId: string; qty: number; cost: number; product?: { id: string; name: string } }[];
  createdAt: string;
  receivedAt?: string;
}

interface LocalShift {
  id: string;
  storeId: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number;
  cashSales: number;
  vietqrSales: number;
  cardSales: number;
  totalSales: number;
  orderCount: number;
  status: 'OPEN' | 'CLOSED';
  note?: string;
  user: { id: string; name: string; email: string };
}

interface LocalDebtTx {
  id: string;
  type: 'CUSTOMER' | 'SUPPLIER';
  customerId?: string;
  supplierId?: string;
  customer?: { name: string };
  supplier?: { name: string };
  amount: number;
  method: string;
  note?: string;
  createdAt: string;
}

interface LocalBankAccount {
  id: string;
  bankBin: string;
  bankName?: string;
  accountNo: string;
  accountName: string;
  provider: 'SEPAY' | 'CASSO' | 'PAYOS';
  webhookSecret?: string;
  isDefault: boolean;
}

export type CashbookType = 'EXPENSE' | 'INCOME';
export type CashbookPaymentMethod = 'CASH' | 'VIETQR';

export interface LocalCashbookEntry {
  id: string;
  storeId: string;
  type: CashbookType;
  category: string;
  amount: number;
  paymentMethod: CashbookPaymentMethod;
  personId?: string | null;
  personName: string;
  note?: string;
  referenceId?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export type SalaryType = 'SHIFT' | 'DAY' | 'HOUR' | 'MONTHLY';

export interface LocalPayrollRecord {
  id: string;
  storeId: string;
  month: string;
  userId: string;
  staffName: string;
  staffPhone?: string;
  staffRole: 'OWNER' | 'MANAGER' | 'CASHIER';
  salaryType: SalaryType;
  baseRate: number;
  workUnits: number;
  bonus: number;
  allowance: number;
  advance: number;
  penalty: number;
  netSalary: number;
  status: 'PENDING' | 'PAID';
  paidAt?: string | null;
  paymentMethod?: CashbookPaymentMethod | null;
  cashbookEntryId?: string | null;
  note?: string;
  createdAt: string;
  updatedAt?: string;
}

export function calcPayrollNetSalary(p: {
  salaryType: SalaryType | string;
  baseRate: number;
  workUnits: number;
  bonus: number;
  allowance: number;
  advance: number;
  penalty: number;
}): number {
  const rate = Math.max(0, Number(p.baseRate || 0));
  const units = Math.max(0, Number(p.workUnits || 0));
  const basePay = p.salaryType === 'MONTHLY' || p.salaryType === 'FIXED' ? Math.round(rate) : Math.round(rate * units);
  const gross = basePay + Math.max(0, Number(p.bonus || 0)) + Math.max(0, Number(p.allowance || 0));
  const deductions = Math.max(0, Number(p.advance || 0)) + Math.max(0, Number(p.penalty || 0));
  return Math.max(0, Math.round(gross - deductions));
}

interface LocalDbSchema {
  version: number;
  stores: LocalStore[];
  users: LocalUser[];
  categories: LocalCategory[];
  products: LocalProduct[];
  inventory: LocalInventory[];
  customers: LocalCustomer[];
  suppliers: LocalSupplier[];
  promotions: LocalPromotion[];
  tables: LocalDiningTable[];
  orders: LocalOrder[];
  purchaseOrders: LocalPurchaseOrder[];
  shifts: LocalShift[];
  debtTransactions: LocalDebtTx[];
  bankAccounts: LocalBankAccount[];
  einvoiceConfig: LocalEInvoiceConfig;
  einvoices: LocalEInvoice[];
  notifications: LocalNotification[];
  cashbook: LocalCashbookEntry[];
  payroll: LocalPayrollRecord[];
}

function makeTakeawayCode(db: LocalDbSchema, storeId: string): string {
  const todayStr = new Date().toISOString().slice(0, 10);
  const existing = db.orders.filter(
    (o) =>
      o.storeId === storeId &&
      (o.orderType === 'TAKEAWAY' || Boolean(o.takeawayCode)) &&
      (o.createdAt || '').slice(0, 10) === todayStr,
  );
  let maxNum = 0;
  existing.forEach((o) => {
    const m = (o.takeawayCode || '').match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  });
  return `MV${String(maxNum + 1).padStart(2, '0')}`;
}

function computeStoreMoneySnapshot(db: LocalDbSchema, storeId: string) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const storeOrders = db.orders.filter((o) => !storeId || o.storeId === storeId);
  const paidToday = storeOrders.filter(
    (o) => o.status === 'PAID' && (o.createdAt || '').slice(0, 10) === todayStr,
  );
  let todayCash = 0;
  let todayVietQr = 0;
  let todayCard = 0;
  paidToday.forEach((o) => {
    (o.payments || []).forEach((p) => {
      const m = (p.method || '').toUpperCase();
      if (m === 'CASH') todayCash += Number(p.amount || 0);
      else if (m === 'VIETQR') todayVietQr += Number(p.amount || 0);
      else if (m === 'CARD') todayCard += Number(p.amount || 0);
    });
  });
  const todayRevenue = paidToday.reduce((s, o) => s + Number(o.total || 0), 0);
  const storeTables = db.tables.filter((t) => !storeId || t.storeId === storeId);
  const activeTables = storeTables.filter(
    (t) =>
      t.activeOrderId &&
      storeOrders.some((o) => o.id === t.activeOrderId && o.status === 'PENDING_PAYMENT'),
  );
  const pendingOrders = storeOrders.filter((o) => o.status === 'PENDING_PAYMENT');
  const provisionalTotal = pendingOrders.reduce((s, o) => s + Number(o.total || 0), 0);
  const pendingTakeawayCount = pendingOrders.filter(
    (o) => o.orderType === 'TAKEAWAY' || (!o.tableId && (o.tableName === 'Mang về' || Boolean(o.takeawayCode))),
  ).length;

  return {
    storeId,
    todayRevenue,
    todayCash,
    todayVietQr,
    todayCard,
    todayOrderCount: paidToday.length,
    provisionalTotal,
    activeTableCount: activeTables.length,
    pendingTakeawayCount,
    updatedAt: new Date().toISOString(),
  };
}

function recordNotificationAndSync(
  db: LocalDbSchema,
  storeId: string,
  notif?: Omit<LocalNotification, 'id' | 'storeId' | 'read' | 'createdAt'>,
  extraMoney?: { lastPaymentAmount?: number; lastPaymentMethod?: string; lastOrderCode?: string },
) {
  const moneySnap = { ...computeStoreMoneySnapshot(db, storeId), ...extraMoney };
  let savedNotif: LocalNotification | null = null;
  if (notif) {
    savedNotif = {
      id: genId('ntf'),
      storeId,
      read: false,
      createdAt: new Date().toISOString(),
      ...notif,
    };
    db.notifications.unshift(savedNotif);
    if (db.notifications.length > 100) db.notifications = db.notifications.slice(0, 100);
  }
  saveDb(db);

  broadcastLocalEvent('sync.money', {
    ...moneySnap,
    at: moneySnap.updatedAt,
  });

  if (savedNotif) {
    broadcastLocalEvent('notification.push', {
      id: savedNotif.id,
      storeId: savedNotif.storeId,
      title: savedNotif.title,
      message: savedNotif.message,
      body: savedNotif.message,
      type: savedNotif.type,
      category: savedNotif.category,
      createdByName: savedNotif.actorName,
      orderId: savedNotif.orderId,
      orderCode: savedNotif.orderCode,
      tableName: savedNotif.tableName,
      amount: savedNotif.amount,
      method: savedNotif.method,
      createdAt: savedNotif.createdAt,
      at: savedNotif.createdAt,
    });
  }
}

function genId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeOrderCode(): string {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rnd = Math.floor(1000 + Math.random() * 9000);
  return `QT${ymd}${rnd}`;
}

function makeCqtCode(): string {
  const chars = 'ABCDEF0123456789';
  let body = '';
  for (let i = 0; i < 12; i++) body += chars[Math.floor(Math.random() * chars.length)];
  return `M1-26-70-${body}`;
}

export function roundTimedHours(minutes: number, roundMinutes = 15): number {
  const r = Math.max(1, roundMinutes || 15);
  const roundedMin = Math.max(r, Math.ceil(Math.max(1, minutes) / r) * r);
  return Number((roundedMin / 60).toFixed(4));
}

function recalcOrder(order: LocalOrder) {
  const subtotal = order.items.reduce((s, it) => {
    const modExtra = (it.modifiers || []).reduce((ms, m) => ms + Number(m.price || 0), 0);
    const lineUnit = Number(it.price || 0) + modExtra;
    return s + Math.round(Number(it.qty || 1) * lineUnit) - Number(it.discount || 0);
  }, 0);
  order.subtotal = Math.max(0, Math.round(subtotal));
  order.discount = Math.min(order.subtotal, Math.max(0, Math.round(order.discount || 0)));
  order.total = Math.max(0, order.subtotal - order.discount);
  order.debt = Math.max(0, order.total - order.paid);
}

function createSeedDb(): LocalDbSchema {
  const now = new Date();
  const shiftStart = new Date(now.getTime() - 4 * 3600000);
  const daysAgo = (d: number, hoursOffset = 2) =>
    new Date(now.getTime() - d * 86400000 - hoursOffset * 3600000).toISOString();
  const minsAgo = (m: number) => new Date(now.getTime() - m * 60000).toISOString();

  const stores: LocalStore[] = [
    {
      id: 'store-1',
      name: 'Quan Thit - Cơ sở 1',
      address: '128 Nguyễn Trãi, Thanh Xuân, Hà Nội',
      phone: '0965220803',
    },
    {
      id: 'store-2',
      name: 'Quan Thit - Cơ sở 2',
      address: '45 Xuân Thủy, Cầu Giấy, Hà Nội',
      phone: '0988112233',
    },
  ];

  const owner: LocalUser = {
    id: 'user-owner',
    name: 'Bùi Văn Đạt (Chủ sở hữu)',
    email: 'admin@demo.vn',
    phone: '0901234567',
    password: '123456',
    role: 'OWNER',
    storeIds: ['store-1', 'store-2'],
    tenantId: 'tenant-quanthit',
    active: true,
  };

  const manager: LocalUser = {
    id: 'user-manager',
    name: 'Trần Thị Quản Lý',
    email: 'manager@demo.vn',
    phone: '0902222333',
    password: '123456',
    role: 'MANAGER',
    storeIds: ['store-1', 'store-2'],
    tenantId: 'tenant-quanthit',
    active: true,
  };

  const cashier: LocalUser = {
    id: 'user-cashier',
    name: 'Lê Thu Ngân',
    email: 'cashier@demo.vn',
    phone: '0903333444',
    password: '123456',
    role: 'CASHIER',
    storeIds: ['store-1', 'store-2'],
    tenantId: 'tenant-quanthit',
    active: true,
  };

  const users: LocalUser[] = [owner, manager, cashier];

  const categories: LocalCategory[] = [
    { id: 'cat-grill', name: 'Món nướng', description: 'Thịt bò, thịt heo, hải sản & rau củ nướng than hoa', sortOrder: 1 },
    { id: 'cat-drink', name: 'Đồ uống', description: 'Bia ướp lạnh, nước ngọt, nước suối, trà đá', sortOrder: 2 },
  ];

  const grillModifiers: ProductModifier[] = [
    { id: 'm-less-spicy', name: 'Ít cay', price: 0, group: 'Độ cay' },
    { id: 'm-med-spicy', name: 'Cay vừa', price: 0, group: 'Độ cay' },
    { id: 'm-veg', name: 'Thêm rau cuốn', price: 10000, group: 'Topping' },
    { id: 'm-cheese', name: 'Thêm sốt phô mai', price: 25000, group: 'Topping' },
  ];

  const drinkModifiers: ProductModifier[] = [
    { id: 'm-less-ice', name: 'Ít đá', price: 0, group: 'Đá' },
    { id: 'm-no-ice', name: 'Không đá', price: 0, group: 'Đá' },
    { id: 'm-lemon', name: 'Thêm chanh tươi', price: 5000, group: 'Topping' },
  ];

  const products: LocalProduct[] = [
    {
      id: 'prod-1',
      sku: 'MN01',
      barcode: '8936100100011',
      name: 'Ba chỉ bò Mỹ nướng',
      unit: 'Đĩa',
      price: 139000,
      cost: 78000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-2',
      sku: 'MN02',
      barcode: '8936100100028',
      name: 'Ba chỉ heo nướng',
      unit: 'Đĩa',
      price: 115000,
      cost: 62000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-3',
      sku: 'MN03',
      barcode: '8936100100035',
      name: 'Nầm bò nướng bơ tỏi',
      unit: 'Đĩa',
      price: 145000,
      cost: 82000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-4',
      sku: 'MN04',
      barcode: '8936100100042',
      name: 'Bò cuộn nấm kim châm',
      unit: 'Đĩa',
      price: 129000,
      cost: 72000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-5',
      sku: 'MN05',
      barcode: '8936100100059',
      name: 'Sườn sụn nướng mật ong',
      unit: 'Đĩa',
      price: 125000,
      cost: 68000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-6',
      sku: 'MN06',
      barcode: '8936100100066',
      name: 'Thịt dải heo nướng',
      unit: 'Đĩa',
      price: 125000,
      cost: 68000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-7',
      sku: 'MN07',
      barcode: '8936100100073',
      name: 'Lòng non nướng giòn',
      unit: 'Đĩa',
      price: 119000,
      cost: 60000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-8',
      sku: 'MN08',
      barcode: '8936100100080',
      name: 'Bạch tuộc nướng sa tế',
      unit: 'Đĩa',
      price: 149000,
      cost: 85000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-9',
      sku: 'MN09',
      barcode: '8936100100097',
      name: 'Combo nướng 2 người',
      unit: 'Set',
      price: 269000,
      cost: 150000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-10',
      sku: 'MN10',
      barcode: '8936100100103',
      name: 'Combo nướng 4 người',
      unit: 'Set',
      price: 499000,
      cost: 280000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: grillModifiers,
    },
    {
      id: 'prod-11',
      sku: 'MN11',
      barcode: '8936100100110',
      name: 'Bánh mì bơ nướng',
      unit: 'Ổ',
      price: 20000,
      cost: 8000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: [{ id: 'm-more-butter', name: 'Thêm bơ mật ong', price: 5000 }],
    },
    {
      id: 'prod-12',
      sku: 'MN12',
      barcode: '8936100100127',
      name: 'Rau củ & Đậu bắp nướng',
      unit: 'Đĩa',
      price: 35000,
      cost: 14000,
      trackStock: true,
      categoryId: 'cat-grill',
      modifiers: [{ id: 'm-sauce', name: 'Thêm sốt chấm chao', price: 5000 }],
    },
    {
      id: 'prod-13',
      sku: 'DU01',
      barcode: '8934588012112',
      name: 'Bia Tiger',
      unit: 'Lon',
      price: 25000,
      cost: 17000,
      trackStock: true,
      categoryId: 'cat-drink',
      modifiers: drinkModifiers,
    },
    {
      id: 'prod-14',
      sku: 'DU02',
      barcode: '8934588012129',
      name: 'Bia Hà Nội',
      unit: 'Chai',
      price: 22000,
      cost: 14500,
      trackStock: true,
      categoryId: 'cat-drink',
      modifiers: drinkModifiers,
    },
    {
      id: 'prod-15',
      sku: 'DU03',
      barcode: '8934588022111',
      name: 'Coca-Cola',
      unit: 'Lon',
      price: 18000,
      cost: 10000,
      trackStock: true,
      categoryId: 'cat-drink',
      modifiers: drinkModifiers,
    },
    {
      id: 'prod-16',
      sku: 'DU04',
      barcode: '8934588022227',
      name: 'Nước suối',
      unit: 'Chai',
      price: 10000,
      cost: 4500,
      trackStock: true,
      categoryId: 'cat-drink',
      modifiers: drinkModifiers,
    },
    {
      id: 'prod-17',
      sku: 'DU05',
      barcode: '8935049500117',
      name: 'Trà đá',
      unit: 'Ca',
      price: 15000,
      cost: 3000,
      trackStock: true,
      categoryId: 'cat-drink',
      modifiers: drinkModifiers,
    },
  ];

  const stockBase = [60, 55, 45, 50, 48, 42, 40, 38, 30, 25, 80, 60, 168, 144, 120, 150, 200];
  const inventory: LocalInventory[] = [];
  products.forEach((p, i) => {
    inventory.push({ id: `inv-1-${p.id}`, storeId: 'store-1', productId: p.id, qty: stockBase[i] ?? 50 });
    inventory.push({ id: `inv-2-${p.id}`, storeId: 'store-2', productId: p.id, qty: Math.max(15, Math.round((stockBase[i] ?? 50) * 0.65)) });
  });

  const customers: LocalCustomer[] = [
    { id: 'cus-1', name: 'Trần Thị Lan', phone: '0912345670', email: 'lan.tran@gmail.com', address: 'Số 12 Ngõ 55 Nguyễn Trãi, Hà Nội', points: 240, debt: 150000 },
    { id: 'cus-2', name: 'Phạm Hoàng Nam', phone: '0987654321', email: 'nam.pham@gmail.com', address: 'Royal City, Thanh Xuân, Hà Nội', points: 185, debt: 0 },
    { id: 'cus-3', name: 'Công ty TNHH Minh Khang', phone: '02439998888', email: 'ketoan@minhkhang.vn', address: '88 Láng Hạ, Đống Đa, Hà Nội', points: 620, debt: 0 },
  ];

  const suppliers: LocalSupplier[] = [
    { id: 'sup-1', name: 'Thực Phẩm Bò Mỹ Miền Bắc', phone: '02438889999', email: 'sales@bomymienbac.vn', address: 'KCN Quang Minh, Mê Linh, Hà Nội', taxCode: '0108123456', debt: 1500000 },
    { id: 'sup-2', name: 'NPP Đồ Uống & Bia Hà Nội', phone: '02437776666', email: 'order@biahn.vn', address: 'Đông Anh, Hà Nội', taxCode: '0109654321', debt: 0 },
  ];

  const promotions: LocalPromotion[] = [
    {
      id: 'promo-1',
      name: 'Giảm 10% hóa đơn từ 300.000đ',
      code: 'QT10',
      type: 'PERCENT',
      value: 10,
      conditions: { percent: 10, minOrder: 300000 },
      active: true,
    },
    {
      id: 'promo-2',
      name: 'Giảm ngay 50.000đ cho bàn từ 600.000đ',
      code: 'QT50K',
      type: 'AMOUNT',
      value: 50000,
      conditions: { amount: 50000, minOrder: 600000 },
      active: true,
    },
  ];

  // Open orders for live outdoor tables (Ngoài sân)
  const openOrderTable2: LocalOrder = {
    id: 'ord-live-t2',
    code: 'QT261288',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    customerId: null,
    customer: null,
    user: { id: cashier.id, name: cashier.name, email: cashier.email },
    tableId: 'tbl-2',
    tableName: 'Bàn 02',
    createdByName: cashier.name,
    createdByRole: cashier.role,
    status: 'PENDING_PAYMENT',
    subtotal: 0,
    discount: 0,
    total: 0,
    paid: 0,
    debt: 0,
    kitchenSentAt: minsAgo(28),
    items: [
      {
        id: 'oi-live-1',
        productId: 'prod-1',
        qty: 2,
        price: 139000,
        discount: 0,
        name: 'Ba chỉ bò Mỹ nướng',
        modifiers: [{ name: 'Thêm sốt phô mai', price: 25000 }],
        note: 'Nướng vừa',
        sentToKitchen: true,
        product: { name: 'Ba chỉ bò Mỹ nướng' },
      },
      {
        id: 'oi-live-2',
        productId: 'prod-3',
        qty: 1,
        price: 145000,
        discount: 0,
        name: 'Nầm bò nướng bơ tỏi',
        modifiers: [{ name: 'Ít cay', price: 0 }],
        sentToKitchen: true,
        product: { name: 'Nầm bò nướng bơ tỏi' },
      },
      {
        id: 'oi-live-3',
        productId: 'prod-13',
        qty: 4,
        price: 25000,
        discount: 0,
        name: 'Bia Tiger',
        sentToKitchen: true,
        product: { name: 'Bia Tiger' },
      },
      {
        id: 'oi-live-4',
        productId: 'prod-11',
        qty: 2,
        price: 20000,
        discount: 0,
        name: 'Bánh mì bơ nướng',
        sentToKitchen: true,
        product: { name: 'Bánh mì bơ nướng' },
      },
    ],
    payments: [],
    createdAt: minsAgo(34),
  };
  recalcOrder(openOrderTable2);

  const openOrderTable5: LocalOrder = {
    id: 'ord-live-t5',
    code: 'QT261289',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    customerId: 'cus-3',
    customer: { id: 'cus-3', name: 'Công ty TNHH Minh Khang', phone: '02439998888' },
    user: { id: owner.id, name: owner.name, email: owner.email },
    tableId: 'tbl-5',
    tableName: 'Bàn 05',
    createdByName: owner.name,
    createdByRole: owner.role,
    status: 'PENDING_PAYMENT',
    subtotal: 0,
    discount: 0,
    total: 0,
    paid: 0,
    debt: 0,
    kitchenSentAt: minsAgo(22),
    items: [
      {
        id: 'oi-t5-1',
        productId: 'prod-10',
        qty: 1,
        price: 499000,
        discount: 0,
        name: 'Combo nướng 4 người',
        modifiers: [{ name: 'Thêm rau cuốn', price: 10000 }],
        sentToKitchen: true,
        product: { name: 'Combo nướng 4 người' },
      },
      {
        id: 'oi-t5-2',
        productId: 'prod-8',
        qty: 1,
        price: 149000,
        discount: 0,
        name: 'Bạch tuộc nướng sa tế',
        modifiers: [{ name: 'Cay vừa', price: 0 }],
        sentToKitchen: true,
        product: { name: 'Bạch tuộc nướng sa tế' },
      },
      {
        id: 'oi-t5-3',
        productId: 'prod-14',
        qty: 6,
        price: 22000,
        discount: 0,
        name: 'Bia Hà Nội',
        sentToKitchen: true,
        product: { name: 'Bia Hà Nội' },
      },
      {
        id: 'oi-t5-4',
        productId: 'prod-17',
        qty: 1,
        price: 15000,
        discount: 0,
        name: 'Trà đá',
        sentToKitchen: true,
        product: { name: 'Trà đá' },
      },
    ],
    payments: [],
    createdAt: minsAgo(45),
  };
  recalcOrder(openOrderTable5);

  const openOrderTable9: LocalOrder = {
    id: 'ord-live-t9',
    code: 'QT261290',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    customerId: null,
    customer: null,
    user: { id: cashier.id, name: cashier.name, email: cashier.email },
    tableId: 'tbl-9',
    tableName: 'Bàn 09',
    createdByName: cashier.name,
    createdByRole: cashier.role,
    status: 'PENDING_PAYMENT',
    subtotal: 0,
    discount: 0,
    total: 0,
    paid: 0,
    debt: 0,
    items: [
      {
        id: 'oi-t9-1',
        productId: 'prod-9',
        qty: 1,
        price: 269000,
        discount: 0,
        name: 'Combo nướng 2 người',
        sentToKitchen: false,
        product: { name: 'Combo nướng 2 người' },
      },
      {
        id: 'oi-t9-2',
        productId: 'prod-12',
        qty: 1,
        price: 35000,
        discount: 0,
        name: 'Rau củ & Đậu bắp nướng',
        sentToKitchen: false,
        product: { name: 'Rau củ & Đậu bắp nướng' },
      },
      {
        id: 'oi-t9-3',
        productId: 'prod-15',
        qty: 2,
        price: 18000,
        discount: 0,
        name: 'Coca-Cola',
        modifiers: [{ name: 'Ít đá', price: 0 }],
        sentToKitchen: false,
        product: { name: 'Coca-Cola' },
      },
    ],
    payments: [],
    createdAt: minsAgo(12),
  };
  recalcOrder(openOrderTable9);

  // ONLY 1 Area: "Ngoài sân" with 15 outdoor tables (Bàn 01 -> Bàn 15, isTimedRoom: false)
  const seatsLayout = [4, 4, 6, 4, 8, 4, 6, 6, 4, 4, 6, 6, 8, 4, 6];
  const tables: LocalDiningTable[] = seatsLayout.map((seats, idx) => {
    const num = idx + 1;
    const id = `tbl-${num}`;
    const name = `Bàn ${String(num).padStart(2, '0')}`;
    const live =
      num === 2
        ? openOrderTable2
        : num === 5
          ? openOrderTable5
          : num === 9
            ? openOrderTable9
            : null;
    return {
      id,
      storeId: 'store-1',
      name,
      area: 'Ngoài sân',
      seats,
      isTimedRoom: false,
      activeOrderId: live ? live.id : null,
      occupiedSince: live ? live.createdAt : null,
    };
  });
  // Store 2 outdoor tables
  for (let i = 1; i <= 6; i++) {
    tables.push({
      id: `tbl-s2-${i}`,
      storeId: 'store-2',
      name: `Bàn ${String(i).padStart(2, '0')}`,
      area: 'Ngoài sân',
      seats: i % 2 === 0 ? 6 : 4,
      isTimedRoom: false,
      activeOrderId: null,
      occupiedSince: null,
    });
  }

  // Paid orders across last 7 days (100% Ngoài sân + Món nướng)
  const paidToday1: LocalOrder = {
    id: 'ord-paid-today-1',
    code: 'QT261201',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    customerId: 'cus-1',
    customer: { id: 'cus-1', name: 'Trần Thị Lan', phone: '0912345670' },
    user: { id: owner.id, name: owner.name, email: owner.email },
    tableName: 'Bàn 01',
    createdByName: owner.name,
    createdByRole: owner.role,
    status: 'PAID',
    subtotal: 688000,
    discount: 0,
    total: 688000,
    paid: 688000,
    debt: 0,
    items: [
      { id: 'oi-pt1', productId: 'prod-10', qty: 1, price: 499000, discount: 0, name: 'Combo nướng 4 người', product: { name: 'Combo nướng 4 người' } },
      { id: 'oi-pt2', productId: 'prod-8', qty: 1, price: 149000, discount: 0, name: 'Bạch tuộc nướng sa tế', product: { name: 'Bạch tuộc nướng sa tế' } },
      { id: 'oi-pt2b', productId: 'prod-11', qty: 2, price: 20000, discount: 0, name: 'Bánh mì bơ nướng', product: { name: 'Bánh mì bơ nướng' } },
    ],
    payments: [{ id: 'pay-pt1', method: 'VIETQR', amount: 688000, status: 'SUCCESS', createdAt: minsAgo(95) }],
    createdAt: minsAgo(95),
  };

  const paidToday2: LocalOrder = {
    id: 'ord-paid-today-2',
    code: 'QT261202',
    storeId: 'store-1',
    orderType: 'DINE_IN',
    customerId: 'cus-2',
    customer: { id: 'cus-2', name: 'Phạm Hoàng Nam', phone: '0987654321' },
    user: { id: cashier.id, name: cashier.name, email: cashier.email },
    tableName: 'Bàn 06',
    createdByName: cashier.name,
    createdByRole: cashier.role,
    status: 'PAID',
    subtotal: 458000,
    discount: 0,
    total: 458000,
    paid: 458000,
    debt: 0,
    items: [
      { id: 'oi-pt3', productId: 'prod-9', qty: 1, price: 269000, discount: 0, name: 'Combo nướng 2 người', product: { name: 'Combo nướng 2 người' } },
      { id: 'oi-pt4', productId: 'prod-1', qty: 1, price: 139000, discount: 0, name: 'Ba chỉ bò Mỹ nướng', product: { name: 'Ba chỉ bò Mỹ nướng' } },
      { id: 'oi-pt5', productId: 'prod-13', qty: 2, price: 25000, discount: 0, name: 'Bia Tiger', product: { name: 'Bia Tiger' } },
    ],
    payments: [{ id: 'pay-pt2', method: 'CASH', amount: 458000, status: 'SUCCESS', createdAt: minsAgo(140) }],
    createdAt: minsAgo(140),
  };

  const paidToday3: LocalOrder = {
    id: 'ord-paid-today-3',
    code: 'QT261203',
    storeId: 'store-1',
    orderType: 'TAKEAWAY',
    customerId: null,
    customer: null,
    user: { id: cashier.id, name: cashier.name, email: cashier.email },
    tableName: 'Mang về',
    createdByName: cashier.name,
    createdByRole: cashier.role,
    status: 'PAID',
    subtotal: 314000,
    discount: 0,
    total: 314000,
    paid: 314000,
    debt: 0,
    items: [
      { id: 'oi-pt6', productId: 'prod-3', qty: 1, price: 145000, discount: 0, name: 'Nầm bò nướng bơ tỏi', product: { name: 'Nầm bò nướng bơ tỏi' } },
      { id: 'oi-pt7', productId: 'prod-5', qty: 1, price: 125000, discount: 0, name: 'Sườn sụn nướng mật ong', product: { name: 'Sườn sụn nướng mật ong' } },
      { id: 'oi-pt8', productId: 'prod-14', qty: 2, price: 22000, discount: 0, name: 'Bia Hà Nội', product: { name: 'Bia Hà Nội' } },
    ],
    payments: [{ id: 'pay-pt3', method: 'VIETQR', amount: 314000, status: 'SUCCESS', createdAt: minsAgo(210) }],
    createdAt: minsAgo(210),
  };

  const historicalSpecs: { day: number; total: number; method: string; code: string; table: string }[] = [
    { day: 1, total: 2450000, method: 'VIETQR', code: 'QT261191', table: 'Bàn 03' },
    { day: 2, total: 1890000, method: 'CASH', code: 'QT261182', table: 'Bàn 10' },
    { day: 3, total: 3120000, method: 'VIETQR', code: 'QT261173', table: 'Bàn 07' },
    { day: 4, total: 2180000, method: 'CASH', code: 'QT261164', table: 'Bàn 12' },
    { day: 5, total: 2760000, method: 'VIETQR', code: 'QT261155', table: 'Bàn 04' },
    { day: 6, total: 1950000, method: 'VIETQR', code: 'QT261146', table: 'Bàn 14' },
  ];

  const historyOrders: LocalOrder[] = historicalSpecs.map((h, i) => {
    const comboQty = Math.max(1, Math.floor(h.total / 499000));
    const rem = Math.max(125000, h.total - comboQty * 499000);
    return {
      id: `ord-hist-${i + 1}`,
      code: h.code,
      storeId: 'store-1',
      orderType: 'DINE_IN',
      customerId: null,
      customer: null,
      user: { id: owner.id, name: owner.name, email: owner.email },
      tableName: h.table,
      createdByName: owner.name,
      createdByRole: owner.role,
      status: 'PAID',
      subtotal: h.total,
      discount: 0,
      total: h.total,
      paid: h.total,
      debt: 0,
      items: [
        { id: `oi-h-${i}-1`, productId: 'prod-10', qty: comboQty, price: 499000, discount: 0, name: 'Combo nướng 4 người', product: { name: 'Combo nướng 4 người' } },
        { id: `oi-h-${i}-2`, productId: 'prod-1', qty: 1, price: rem, discount: 0, name: 'Ba chỉ bò Mỹ nướng', product: { name: 'Ba chỉ bò Mỹ nướng' } },
      ],
      payments: [{ id: `pay-h-${i}`, method: h.method, amount: h.total, status: 'SUCCESS', createdAt: daysAgo(h.day, 3) }],
      createdAt: daysAgo(h.day, 3),
    };
  });

  const openTakeaway1: LocalOrder = {
    id: 'ord-live-mv1',
    code: 'QT261295',
    storeId: 'store-1',
    orderType: 'TAKEAWAY',
    takeawayCode: 'MV01',
    recipientName: 'Chị Hương',
    recipientPhone: '0918223344',
    pickupNote: '18:30 ghé lấy',
    packagingNote: 'Đóng hộp riêng, Nhiều rau, Kèm đũa thìa',
    customerId: null,
    customer: null,
    user: { id: cashier.id, name: cashier.name, email: cashier.email },
    tableId: null,
    tableName: 'Mang về #MV01',
    createdByName: cashier.name,
    createdByRole: cashier.role,
    status: 'PENDING_PAYMENT',
    subtotal: 0,
    discount: 0,
    total: 0,
    paid: 0,
    debt: 0,
    note: 'Khách dặn nước chấm chao riêng',
    kitchenSentAt: minsAgo(8),
    items: [
      {
        id: 'oi-mv1-1',
        productId: 'prod-1',
        qty: 2,
        price: 139000,
        discount: 0,
        name: 'Ba chỉ bò Mỹ nướng',
        modifiers: [{ name: 'Thêm rau cuốn', price: 10000 }],
        sentToKitchen: true,
        product: { name: 'Ba chỉ bò Mỹ nướng' },
      },
      {
        id: 'oi-mv1-2',
        productId: 'prod-5',
        qty: 1,
        price: 125000,
        discount: 0,
        name: 'Sườn sụn nướng mật ong',
        sentToKitchen: true,
        product: { name: 'Sườn sụn nướng mật ong' },
      },
      {
        id: 'oi-mv1-3',
        productId: 'prod-11',
        qty: 2,
        price: 20000,
        discount: 0,
        name: 'Bánh mì bơ nướng',
        sentToKitchen: true,
        product: { name: 'Bánh mì bơ nướng' },
      },
      {
        id: 'oi-mv1-4',
        productId: 'prod-15',
        qty: 2,
        price: 18000,
        discount: 0,
        name: 'Coca-Cola',
        modifiers: [{ name: 'Ít đá', price: 0 }],
        sentToKitchen: true,
        product: { name: 'Coca-Cola' },
      },
    ],
    payments: [],
    createdAt: minsAgo(9),
  };
  recalcOrder(openTakeaway1);

  const orders: LocalOrder[] = [
    openTakeaway1,
    openOrderTable9,
    openOrderTable5,
    openOrderTable2,
    paidToday1,
    paidToday2,
    paidToday3,
    ...historyOrders,
  ];

  const shifts: LocalShift[] = [
    {
      id: 'shift-1',
      storeId: 'store-1',
      openedAt: shiftStart.toISOString(),
      closedAt: null,
      openingCash: 1500000,
      closingCash: null,
      expectedCash: 1968000,
      cashSales: 468000,
      vietqrSales: 992000,
      cardSales: 0,
      totalSales: 1460000,
      orderCount: 3,
      status: 'OPEN',
      user: { id: owner.id, name: owner.name, email: owner.email },
    },
  ];

  const einvoiceConfig: LocalEInvoiceConfig = {
    provider: 'MOBIFONE',
    taxCode: '0109652208',
    companyName: 'HỘ KINH DOANH QUAN THIT BBQ',
    companyAddress: '128 Nguyễn Trãi, Thanh Xuân, Hà Nội',
    symbol: '1C26TQT',
    templateNo: '1',
    username: 'quanthit_mtt',
    signatureType: 'HSM_CLOUD',
    autoIssue: false,
    connected: true,
    updatedAt: daysAgo(1, 0),
  };

  const einvoices: LocalEInvoice[] = [
    {
      id: 'einv-1',
      storeId: 'store-1',
      orderId: paidToday1.id,
      orderCode: paidToday1.code,
      provider: 'MOBIFONE',
      templateNo: '1',
      symbol: '1C26TQT',
      invoiceNo: '00000128',
      cqtCode: 'M1-26-70-A98F34C201B7',
      buyerName: 'Trần Thị Lan',
      buyerTaxCode: '',
      buyerAddress: 'Số 12 Ngõ 55 Nguyễn Trãi, Hà Nội',
      subtotal: 637037,
      vatRate: 8,
      vatAmount: 50963,
      total: 688000,
      status: 'ISSUED',
      items: paidToday1.items.map((it) => ({
        name: it.name,
        qty: it.qty,
        price: it.price,
        amount: it.qty * it.price,
      })),
      issuedAt: minsAgo(94),
    },
  ];

  const notifications: LocalNotification[] = [
    {
      id: 'ntf-seed-1',
      storeId: 'store-1',
      title: 'Đơn Mang về #MV01',
      message: `Lê Thu Ngân (Nhân viên) tạo đơn mang về #MV01 (Chị Hương) • ${money(openTakeaway1.total)}`,
      type: 'order',
      category: 'order',
      read: false,
      actorName: cashier.name,
      orderId: openTakeaway1.id,
      orderCode: openTakeaway1.code,
      tableName: 'Mang về #MV01',
      amount: openTakeaway1.total,
      createdAt: minsAgo(9),
    },
    {
      id: 'ntf-seed-2',
      storeId: 'store-1',
      title: 'Thanh toán +688.000 đ • Bàn 01',
      message: 'TK: 6522082003 • ĐH #QT261201 (VietQR)',
      type: 'payment',
      category: 'payment',
      read: true,
      actorName: owner.name,
      orderId: paidToday1.id,
      orderCode: paidToday1.code,
      tableName: 'Bàn 01',
      amount: paidToday1.total,
      method: 'VIETQR',
      createdAt: minsAgo(95),
    },
  ];

  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const cashbook: LocalCashbookEntry[] = [
    {
      id: 'cb-seed-1',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua thịt & nguyên liệu',
      amount: 1350000,
      paymentMethod: 'VIETQR',
      personId: owner.id,
      personName: 'Bùi Văn Đạt',
      note: 'Mua 10kg ba chỉ bò Mỹ, nầm bò & sườn sụn chợ sáng',
      createdAt: minsAgo(260),
    },
    {
      id: 'cb-seed-2',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua than / gas / đá',
      amount: 500000,
      paymentMethod: 'CASH',
      personId: owner.id,
      personName: 'Bùi Văn Đạt',
      note: 'Nhập 6 bao than hoa không khói & 2 bình gas mini',
      createdAt: daysAgo(1, 4),
    },
    {
      id: 'cb-seed-3',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua than / gas / đá',
      amount: 120000,
      paymentMethod: 'CASH',
      personId: cashier.id,
      personName: 'Lê Thu Ngân',
      note: 'Mua đá viên ướp bia & hộp xốp mang về',
      createdAt: minsAgo(180),
    },
    {
      id: 'cb-seed-4',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua rau / gia vị',
      amount: 120000,
      paymentMethod: 'CASH',
      personId: cashier.id,
      personName: 'Lê Thu Ngân',
      note: 'Mua đậu bắp, xà lách, tỏi bóc & bơ thực vật',
      createdAt: daysAgo(1, 2),
    },
    {
      id: 'cb-seed-5',
      storeId: 'store-1',
      type: 'EXPENSE',
      category: 'Mua rau / gia vị',
      amount: 185000,
      paymentMethod: 'CASH',
      personId: manager.id,
      personName: 'Trần Thị Quản Lý',
      note: 'Mua bánh mì, mật ong, sa tế & chao chấm nướng',
      createdAt: minsAgo(150),
    },
    {
      id: 'cb-seed-6',
      storeId: 'store-1',
      type: 'INCOME',
      category: 'Thu khác',
      amount: 150000,
      paymentMethod: 'CASH',
      personId: cashier.id,
      personName: 'Lê Thu Ngân',
      note: 'Bán vỏ thùng bia & chai rỗng cuối tuần',
      createdAt: daysAgo(2, 1),
    },
  ];

  const payroll: LocalPayrollRecord[] = [
    {
      id: `pay-${currentMonth}-${manager.id}`,
      storeId: 'store-1',
      month: currentMonth,
      userId: manager.id,
      staffName: manager.name,
      staffPhone: manager.phone,
      staffRole: manager.role,
      salaryType: 'MONTHLY',
      baseRate: 8500000,
      workUnits: 26,
      bonus: 500000,
      allowance: 500000,
      advance: 0,
      penalty: 0,
      netSalary: 9500000,
      status: 'PENDING',
      paidAt: null,
      paymentMethod: null,
      note: 'Quản lý ca tối ngoài sân',
      createdAt: daysAgo(1, 0),
    },
    {
      id: `pay-${currentMonth}-${cashier.id}`,
      storeId: 'store-1',
      month: currentMonth,
      userId: cashier.id,
      staffName: cashier.name,
      staffPhone: cashier.phone,
      staffRole: cashier.role,
      salaryType: 'SHIFT',
      baseRate: 250000,
      workUnits: 22,
      bonus: 300000,
      allowance: 200000,
      advance: 500000,
      penalty: 0,
      netSalary: 5500000,
      status: 'PENDING',
      paidAt: null,
      paymentMethod: null,
      note: 'Đã tạm ứng 500k giữa tháng',
      createdAt: daysAgo(1, 0),
    },
  ];

  return {
    version: 3,
    stores,
    users,
    categories,
    products,
    inventory,
    customers,
    suppliers,
    promotions,
    tables,
    orders,
    purchaseOrders: [],
    shifts,
    debtTransactions: [],
    bankAccounts: [{ ...DEFAULT_BANK_ACCOUNT }],
    einvoiceConfig,
    einvoices,
    notifications,
    cashbook,
    payroll,
  };
}

function loadDb(): LocalDbSchema {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDbSchema;
      if (parsed && parsed.version >= 3 && Array.isArray(parsed.products) && Array.isArray(parsed.stores)) {
        if (!Array.isArray(parsed.bankAccounts) || parsed.bankAccounts.length === 0) {
          parsed.bankAccounts = [{ ...DEFAULT_BANK_ACCOUNT }];
        }
        if (!Array.isArray(parsed.tables)) {
          parsed.tables = createSeedDb().tables;
        }
        if (!parsed.einvoiceConfig) {
          parsed.einvoiceConfig = createSeedDb().einvoiceConfig;
        }
        if (!Array.isArray(parsed.einvoices)) {
          parsed.einvoices = [];
        }
        if (!Array.isArray(parsed.notifications)) {
          parsed.notifications = createSeedDb().notifications;
        }
        if (!Array.isArray(parsed.cashbook)) {
          parsed.cashbook = createSeedDb().cashbook;
        }
        if (!Array.isArray(parsed.payroll)) {
          parsed.payroll = createSeedDb().payroll;
        }
        if (!Array.isArray(parsed.users) || parsed.users.length === 0) {
          parsed.users = createSeedDb().users;
        } else {
          let migrated = false;
          parsed.users.forEach((u) => {
            if (!u.password) {
              u.password = '123456';
              migrated = true;
            }
            if (u.id === 'user-owner' && (!u.phone || u.phone === '0965220803')) {
              u.phone = '0901234567';
              migrated = true;
            }
            if (u.id === 'user-cashier' && (!u.phone || u.phone === '0912345678')) {
              u.phone = '0903333444';
              migrated = true;
            }
          });
          if (migrated) saveDb(parsed);
        }
        return parsed;
      }
    }
  } catch {
    /* re-seed */
  }
  const seeded = createSeedDb();
  saveDb(seeded);
  return seeded;
}

function saveDb(db: LocalDbSchema): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    /* ignore quota errors */
  }
}

export function getLocalDefaultBankAccountNo(): string {
  const db = loadDb();
  const bank = db.bankAccounts.find((b) => b.isDefault) || db.bankAccounts[0] || DEFAULT_BANK_ACCOUNT;
  return bank.accountNo || DEFAULT_BANK_ACCOUNT.accountNo;
}

export function getLocalDemoSession(role: 'OWNER' | 'CASHIER' = 'OWNER') {
  const db = loadDb();
  const storeIds = db.stores.map((s) => s.id);
  const found =
    role === 'CASHIER'
      ? db.users.find((u) => u.id === 'user-cashier') || db.users.find((u) => u.role === 'CASHIER')
      : db.users.find((u) => u.id === 'user-owner') || db.users.find((u) => u.role === 'OWNER');
  const user: Omit<LocalUser, 'password'> = found
    ? sanitizeUser(found)
    : role === 'CASHIER'
      ? {
          id: 'user-cashier',
          name: 'Lê Thu Ngân (Nhân viên)',
          email: 'cashier@demo.vn',
          phone: '0903333444',
          role: 'CASHIER',
          storeIds,
          tenantId: 'tenant-quanthit',
          active: true,
        }
      : {
          id: 'user-owner',
          name: 'Bùi Văn Đạt (Chủ sở hữu)',
          email: 'admin@demo.vn',
          phone: '0901234567',
          role: 'OWNER',
          storeIds,
          tenantId: 'tenant-quanthit',
          active: true,
        };
  return {
    accessToken: `local-standalone-token:${user.id}`,
    refreshToken: `local-standalone-refresh:${user.id}`,
    user,
    stores: db.stores,
  };
}

function resolveCurrentUser(db: LocalDbSchema, config: AxiosRequestConfig): LocalUser {
  const headers = (config.headers || {}) as Record<string, unknown>;
  const authHeader = String(headers.Authorization || headers.authorization || '');
  const match = authHeader.match(/local-standalone-token:([^\s]+)/);
  if (match) {
    const uid = match[1];
    const found = db.users.find((u) => u.id === uid);
    if (found) return found;
  }
  return db.users.find((u) => u.role === 'OWNER') || db.users[0] || (getLocalDemoSession('OWNER').user as LocalUser);
}

function paginate<T>(arr: T[], page = 1, limit = 50) {
  const p = Math.max(1, Number(page) || 1);
  const l = Math.max(1, Number(limit) || 50);
  const start = (p - 1) * l;
  return {
    data: arr.slice(start, start + l),
    total: arr.length,
    page: p,
    limit: l,
  };
}

function filterSearch<T extends Record<string, unknown>>(arr: T[], q?: string, keys: string[] = ['name']): T[] {
  const term = (q || '').trim().toLowerCase();
  if (!term) return arr;
  return arr.filter((item) =>
    keys.some((k) => {
      const v = item[k];
      return v != null && String(v).toLowerCase().includes(term);
    }),
  );
}

function parseBody(data: unknown): Record<string, unknown> {
  if (!data) return {};
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return data as Record<string, unknown>;
}

function parsePathAndParams(config: AxiosRequestConfig): {
  method: string;
  path: string;
  params: Record<string, string>;
  storeId: string;
  body: Record<string, unknown>;
} {
  const method = (config.method || 'get').toUpperCase();
  let rawUrl = config.url || '/';
  rawUrl = rawUrl.replace(/^https?:\/\/[^/]+/, '');
  rawUrl = rawUrl.replace(/^\/api\/v1/, '');

  const [pathPart, queryPart] = rawUrl.split('?');
  const path = (pathPart.startsWith('/') ? pathPart : `/${pathPart}`).replace(/\/+$/, '') || '/';

  const params: Record<string, string> = {};
  if (queryPart) {
    new URLSearchParams(queryPart).forEach((v, k) => {
      params[k] = v;
    });
  }
  if (config.params && typeof config.params === 'object') {
    Object.entries(config.params as Record<string, unknown>).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params[k] = String(v);
    });
  }

  const headers = (config.headers || {}) as Record<string, unknown>;
  const headerStoreId = (headers['X-Store-Id'] || headers['x-store-id'] || '') as string;
  const storeId = params.storeId || headerStoreId || 'store-1';
  const body = parseBody(config.data);

  return { method, path, params, storeId, body };
}

function adjustStock(db: LocalDbSchema, storeId: string, productId: string, delta: number) {
  const prod = db.products.find((p) => p.id === productId);
  if (!prod || prod.trackStock === false) return null;
  let row = db.inventory.find((i) => i.storeId === storeId && i.productId === productId);
  if (!row) {
    row = { id: genId('inv'), storeId, productId, qty: 0 };
    db.inventory.push(row);
  }
  row.qty = Math.max(0, Number(row.qty || 0) + Number(delta || 0));
  return row;
}

function releaseTableForOrder(db: LocalDbSchema, orderId: string) {
  db.tables.forEach((t) => {
    if (t.activeOrderId === orderId) {
      t.activeOrderId = null;
      t.occupiedSince = null;
    }
  });
}

function issueEInvoiceForOrder(
  db: LocalDbSchema,
  order: LocalOrder,
  buyer?: { buyerName?: string; buyerTaxCode?: string; buyerAddress?: string; buyerEmail?: string },
): LocalEInvoice {
  const existing = db.einvoices.find((e) => e.orderId === order.id);
  if (existing) return existing;

  const cfg = db.einvoiceConfig;
  const nextNum = String(db.einvoices.length + 128).padStart(8, '0');
  const vatRate = 8;
  const total = Math.round(order.total);
  const subtotal = Math.round(total / (1 + vatRate / 100));
  const vatAmount = total - subtotal;

  const inv: LocalEInvoice = {
    id: genId('einv'),
    storeId: order.storeId,
    orderId: order.id,
    orderCode: order.code,
    provider: cfg.provider,
    templateNo: cfg.templateNo || '1',
    symbol: cfg.symbol || '1C26TQT',
    invoiceNo: nextNum,
    cqtCode: makeCqtCode(),
    buyerName: buyer?.buyerName || order.customer?.name || 'Khách lẻ không lấy hóa đơn',
    buyerTaxCode: buyer?.buyerTaxCode || '',
    buyerAddress: buyer?.buyerAddress || '',
    buyerEmail: buyer?.buyerEmail || '',
    subtotal,
    vatRate,
    vatAmount,
    total,
    status: 'ISSUED',
    items: order.items.map((it) => {
      const modExtra = (it.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
      const unitPrice = Number(it.price || 0) + modExtra;
      return {
        name: it.modifiers?.length ? `${it.name} (${it.modifiers.map((m) => m.name).join(', ')})` : it.name,
        qty: it.qty,
        price: unitPrice,
        amount: Math.round(it.qty * unitPrice - Number(it.discount || 0)),
      };
    }),
    issuedAt: new Date().toISOString(),
  };

  db.einvoices.unshift(inv);
  return inv;
}

function makeResponse<T>(data: T, config: AxiosRequestConfig, status = 200): AxiosResponse<T> {
  return {
    data,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    headers: {},
    config: config as InternalAxiosRequestConfig,
  };
}

function enrichTable(db: LocalDbSchema, t: LocalDiningTable) {
  const activeOrder = t.activeOrderId ? db.orders.find((o) => o.id === t.activeOrderId && o.status === 'PENDING_PAYMENT') || null : null;
  if (t.activeOrderId && !activeOrder) {
    t.activeOrderId = null;
    t.occupiedSince = null;
  }
  return {
    ...t,
    status: activeOrder ? ('OCCUPIED' as const) : ('EMPTY' as const),
    activeOrder,
  };
}

export async function handleLocalRequest(config: AxiosRequestConfig): Promise<AxiosResponse> {
  const db = loadDb();
  const { method, path, params, storeId, body } = parsePathAndParams(config);
  const page = Number(params.page || 1);
  const limit = Number(params.limit || 50);
  const q = params.q;
  const activeStoreId = storeId || db.stores[0]?.id || 'store-1';

  // ---------------- AUTH ----------------
  if (path === '/auth/login' && method === 'POST') {
    const rawIdentifier = String(body.identifier || body.phone || body.email || '').trim();
    const lowerId = rawIdentifier.toLowerCase();
    const phoneId = normalizePhone(rawIdentifier);
    const password = String(body.password || '');

    if (!rawIdentifier || !password) {
      makeLocalError('Vui lòng nhập đầy đủ SĐT / Email và mật khẩu', 400, config);
    }

    const user = db.users.find(
      (u) =>
        (u.email && u.email.toLowerCase() === lowerId) ||
        (u.phone && normalizePhone(u.phone) === phoneId),
    );

    if (!user) {
      makeLocalError('Không tìm thấy tài khoản với SĐT hoặc Email này', 401, config);
    }
    if (user.active === false) {
      makeLocalError('Tài khoản đã bị khóa. Vui lòng liên hệ Chủ sở hữu.', 403, config);
    }
    const storedPassword = user.password ?? '123456';
    if (password !== storedPassword) {
      makeLocalError('Mật khẩu không chính xác. Vui lòng thử lại.', 401, config);
    }

    return makeResponse(
      {
        accessToken: `local-standalone-token:${user.id}`,
        refreshToken: `local-standalone-refresh:${user.id}`,
        user: sanitizeUser(user),
        stores: db.stores,
      },
      config,
    );
  }

  if (path === '/auth/verify-owner-password' && method === 'POST') {
    const password = String(body.password || '');
    if (!password) {
      makeLocalError('Vui lòng nhập mật khẩu Chủ sở hữu', 400, config);
    }
    const owner = db.users.find((u) => u.role === 'OWNER' && u.active !== false);
    if (!owner) {
      makeLocalError('Không tìm thấy tài khoản Chủ sở hữu', 404, config);
    }
    const storedPassword = owner.password ?? '123456';
    if (password !== storedPassword) {
      makeLocalError('Mật khẩu Chủ sở hữu không đúng!', 401, config);
    }
    return makeResponse(
      {
        ok: true,
        valid: true,
        accessToken: `local-standalone-token:${owner.id}`,
        refreshToken: `local-standalone-refresh:${owner.id}`,
        user: sanitizeUser(owner),
        stores: db.stores,
      },
      config,
    );
  }

  if (path === '/auth/change-password' && method === 'POST') {
    const actor = resolveCurrentUser(db, config);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '').trim();
    const targetUserId = body.userId ? String(body.userId) : actor.id;

    if (newPassword.length < 4) {
      makeLocalError('Mật khẩu mới phải có ít nhất 4 ký tự', 400, config);
    }

    const target = db.users.find((u) => u.id === targetUserId);
    if (!target) {
      makeLocalError('Không tìm thấy tài khoản cần đổi mật khẩu', 404, config);
    }

    const isSelf = target.id === actor.id;
    if (isSelf) {
      const storedPassword = target.password ?? '123456';
      if (!currentPassword || currentPassword !== storedPassword) {
        makeLocalError('Mật khẩu hiện tại không đúng', 400, config);
      }
    } else if (actor.role !== 'OWNER' && !(actor.role === 'MANAGER' && target.role === 'CASHIER')) {
      makeLocalError('Bạn không có quyền đổi mật khẩu tài khoản này', 403, config);
    }

    target.password = newPassword;
    saveDb(db);
    return makeResponse({ ok: true, message: 'Đổi mật khẩu thành công' }, config);
  }

  if (path === '/auth/register' && method === 'POST') {
    const phone = normalizePhone(String(body.phone || ''));
    const rawEmail = String(body.email || '').trim().toLowerCase();
    const email = rawEmail || (phone ? `${phone}@owner.quanthit.vn` : 'admin@demo.vn');
    const password = String(body.password || '123456').trim();
    if (password.length < 4) {
      makeLocalError('Mật khẩu cần tối thiểu 4 ký tự', 400, config);
    }
    const newUser: LocalUser = {
      id: genId('user'),
      name: String(body.name || body.fullName || 'Bùi Văn Đạt (Chủ sở hữu)'),
      email,
      phone: phone || undefined,
      password,
      role: 'OWNER',
      storeIds: db.stores.map((s) => s.id),
      tenantId: 'tenant-quanthit',
      active: true,
    };
    db.users.unshift(newUser);
    saveDb(db);
    return makeResponse(
      {
        accessToken: `local-standalone-token:${newUser.id}`,
        refreshToken: `local-standalone-refresh:${newUser.id}`,
        user: sanitizeUser(newUser),
        stores: db.stores,
      },
      config,
    );
  }
  if (path === '/auth/me' && method === 'GET') {
    return makeResponse({ user: sanitizeUser(resolveCurrentUser(db, config)) }, config);
  }
  if (path === '/auth/refresh' && method === 'POST') {
    return makeResponse({ accessToken: 'local-standalone-token', refreshToken: 'local-standalone-refresh' }, config);
  }
  if (path === '/auth/logout' && method === 'POST') {
    return makeResponse({ ok: true }, config);
  }

  // ---------------- TABLES ----------------
  if (path === '/tables') {
    if (method === 'GET') {
      const storeTables = db.tables
        .filter((t) => t.storeId === activeStoreId)
        .map((t) => enrichTable(db, t));
      const areas = Array.from(new Set(storeTables.map((t) => t.area)));
      return makeResponse({ data: storeTables, areas, total: storeTables.length }, config);
    }
    if (method === 'POST') {
      const storeTablesCount = db.tables.filter((t) => t.storeId === String(body.storeId || activeStoreId)).length;
      const item: LocalDiningTable = {
        id: genId('tbl'),
        storeId: String(body.storeId || activeStoreId),
        name: String(body.name || `Bàn ${String(storeTablesCount + 1).padStart(2, '0')}`),
        area: 'Ngoài sân',
        seats: Math.max(1, Number(body.seats || 4)),
        isTimedRoom: false,
        activeOrderId: null,
        occupiedSince: null,
      };
      db.tables.push(item);
      const tblActor = resolveCurrentUser(db, config);
      recordNotificationAndSync(db, item.storeId, {
        title: `Tạo bàn mới • ${item.name}`,
        message: `Khu vực: ${item.area} • ${item.seats} ghế`,
        type: 'order',
        category: 'table',
        actorName: tblActor.name,
        tableName: item.name,
      });
      broadcastLocalEvent('table.created', {
        storeId: item.storeId,
        tableId: item.id,
        tableName: item.name,
        area: item.area,
        seats: item.seats,
        message: `Đã tạo bàn mới ${item.name} (${item.area} • ${item.seats} ghế)`,
        at: new Date().toISOString(),
      });
      broadcastLocalEvent('table.updated', { storeId: item.storeId, tableId: item.id, tableName: item.name });
      return makeResponse(enrichTable(db, item), config, 201);
    }
  }

  const tableTransferMatch = path.match(/^\/tables\/([^/]+)\/transfer$/);
  if (tableTransferMatch && method === 'POST') {
    const src = db.tables.find((t) => t.id === tableTransferMatch[1]);
    const dst = db.tables.find((t) => t.id === String(body.targetTableId || ''));
    if (src && dst && src.activeOrderId && !dst.activeOrderId) {
      const order = db.orders.find((o) => o.id === src.activeOrderId);
      dst.activeOrderId = src.activeOrderId;
      dst.occupiedSince = src.occupiedSince || new Date().toISOString();
      src.activeOrderId = null;
      src.occupiedSince = null;
      if (order) {
        order.tableId = dst.id;
        order.tableName = dst.name;
      }
      saveDb(db);
      broadcastLocalEvent('table.updated', {
        storeId: src.storeId,
        tableId: dst.id,
        tableName: dst.name,
        message: `Đã chuyển ${src.name} sang ${dst.name}`,
      });
      return makeResponse({ ok: true, from: enrichTable(db, src), to: enrichTable(db, dst) }, config);
    }
    return makeResponse({ ok: false, message: 'Không thể chuyển bàn' }, config, 400);
  }

  const tableMergeMatch = path.match(/^\/tables\/([^/]+)\/merge$/);
  if (tableMergeMatch && method === 'POST') {
    const mainTable = db.tables.find((t) => t.id === tableMergeMatch[1]);
    const mergeIds = Array.isArray(body.sourceTableIds)
      ? (body.sourceTableIds as string[])
      : body.targetTableId
        ? [String(body.targetTableId)]
        : [];
    if (mainTable && mainTable.activeOrderId && mergeIds.length > 0) {
      const mainOrder = db.orders.find((o) => o.id === mainTable.activeOrderId);
      if (mainOrder) {
        const mergedNames: string[] = [];
        mergeIds.forEach((otherId) => {
          if (otherId === mainTable.id) return;
          const other = db.tables.find((t) => t.id === otherId);
          if (!other || !other.activeOrderId) return;
          const otherOrder = db.orders.find((o) => o.id === other.activeOrderId);
          if (otherOrder && otherOrder.id !== mainOrder.id) {
            otherOrder.items.forEach((it) => {
              mainOrder.items.push({ ...it, id: genId('oi') });
            });
            otherOrder.status = 'CANCELLED';
            otherOrder.note = `${otherOrder.note ? `${otherOrder.note} | ` : ''}Đã gộp vào ${mainTable.name} (#${mainOrder.code})`;
            mergedNames.push(other.name);
          }
          other.activeOrderId = null;
          other.occupiedSince = null;
        });
        recalcOrder(mainOrder);
        saveDb(db);
        broadcastLocalEvent('table.updated', {
          storeId: mainTable.storeId,
          tableId: mainTable.id,
          tableName: mainTable.name,
          orderId: mainOrder.id,
          orderCode: mainOrder.code,
          message: `Đã gộp ${mergedNames.join(', ')} vào ${mainTable.name}`,
        });
        return makeResponse({ ok: true, table: enrichTable(db, mainTable), order: mainOrder }, config);
      }
    }
    return makeResponse({ ok: false, message: 'Không thể gộp bàn' }, config, 400);
  }

  const tableSplitMatch = path.match(/^\/tables\/([^/]+)\/split$/);
  if (tableSplitMatch && method === 'POST') {
    const srcTable = db.tables.find((t) => t.id === tableSplitMatch[1]);
    const splitItems = Array.isArray(body.items)
      ? (body.items as { orderItemId?: string; productId: string; qty: number }[])
      : [];
    const targetTableId = body.targetTableId ? String(body.targetTableId) : '';
    const dstTable = targetTableId ? db.tables.find((t) => t.id === targetTableId) : null;

    if (srcTable && srcTable.activeOrderId && splitItems.length > 0) {
      const srcOrder = db.orders.find((o) => o.id === srcTable.activeOrderId);
      if (srcOrder) {
        const actor = resolveCurrentUser(db, config);
        const movedItems: LocalOrderItem[] = [];

        splitItems.forEach((req) => {
          const moveQty = Math.max(0, Number(req.qty || 0));
          if (moveQty <= 0) return;
          const idx = srcOrder.items.findIndex((it) =>
            req.orderItemId ? it.id === req.orderItemId : it.productId === req.productId,
          );
          if (idx < 0) return;
          const orig = srcOrder.items[idx];
          const actualQty = Math.min(orig.qty, moveQty);
          movedItems.push({ ...orig, id: genId('oi'), qty: actualQty });
          orig.qty -= actualQty;
          if (orig.qty <= 0) srcOrder.items.splice(idx, 1);
        });

        if (movedItems.length === 0) {
          return makeResponse({ ok: false, message: 'Vui lòng chọn ít nhất 1 món để tách' }, config, 400);
        }

        const newOrder: LocalOrder = {
          id: genId('ord'),
          code: makeOrderCode(),
          storeId: srcOrder.storeId,
          customerId: null,
          customer: null,
          user: { id: actor.id, name: actor.name, email: actor.email },
          tableId: dstTable ? dstTable.id : null,
          tableName: dstTable ? dstTable.name : `${srcTable.name} (Bill tách)`,
          createdByName: actor.name,
          createdByRole: actor.role,
          status: 'PENDING_PAYMENT',
          subtotal: 0,
          discount: 0,
          total: 0,
          paid: 0,
          debt: 0,
          note: `Tách từ ${srcTable.name} (#${srcOrder.code})`,
          items: movedItems,
          payments: [],
          createdAt: new Date().toISOString(),
        };
        recalcOrder(newOrder);
        db.orders.unshift(newOrder);

        if (dstTable) {
          if (dstTable.activeOrderId) {
            const dstExisting = db.orders.find((o) => o.id === dstTable.activeOrderId);
            if (dstExisting) {
              movedItems.forEach((m) => dstExisting.items.push(m));
              recalcOrder(dstExisting);
              db.orders.shift(); // remove unused newOrder
            }
          } else {
            dstTable.activeOrderId = newOrder.id;
            dstTable.occupiedSince = new Date().toISOString();
          }
        }

        if (srcOrder.items.length === 0) {
          srcOrder.status = 'CANCELLED';
          srcTable.activeOrderId = null;
          srcTable.occupiedSince = null;
        } else {
          recalcOrder(srcOrder);
        }

        saveDb(db);
        broadcastLocalEvent('table.updated', {
          storeId: srcTable.storeId,
          tableId: dstTable?.id || srcTable.id,
          tableName: dstTable?.name || srcTable.name,
          message: `Đã tách bill từ ${srcTable.name} sang ${dstTable ? dstTable.name : 'bill riêng'}`,
        });
        return makeResponse({ ok: true, sourceOrder: srcOrder, splitOrder: newOrder }, config);
      }
    }
    return makeResponse({ ok: false, message: 'Không thể tách bàn' }, config, 400);
  }

  const tableKitchenMatch = path.match(/^\/tables\/([^/]+)\/kitchen$/);
  if (tableKitchenMatch && method === 'POST') {
    const tbl = db.tables.find((t) => t.id === tableKitchenMatch[1]);
    if (tbl && tbl.activeOrderId) {
      const order = db.orders.find((o) => o.id === tbl.activeOrderId);
      if (order) {
        const unsent = order.items.filter((i) => !i.sentToKitchen);
        order.items.forEach((i) => (i.sentToKitchen = true));
        order.kitchenSentAt = new Date().toISOString();
        saveDb(db);
        broadcastLocalEvent('kitchen.sent', {
          storeId: order.storeId,
          tableId: tbl.id,
          tableName: tbl.name,
          orderId: order.id,
          orderCode: order.code,
          message: `🍳 Đã gửi bếp ${tbl.name} (#${order.code}) — ${unsent.length || order.items.length} món`,
          at: order.kitchenSentAt,
        });
        return makeResponse({ ok: true, order, sentCount: unsent.length || order.items.length }, config);
      }
    }
    return makeResponse({ ok: false }, config, 404);
  }

  const tableIdMatch = path.match(/^\/tables\/([^/]+)$/);
  if (tableIdMatch) {
    const id = tableIdMatch[1];
    if (method === 'GET') {
      const tbl = db.tables.find((t) => t.id === id);
      return makeResponse(tbl ? enrichTable(db, tbl) : null, config);
    }
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.tables.findIndex((t) => t.id === id);
      if (idx >= 0) {
        db.tables[idx] = { ...db.tables[idx], ...body, id } as LocalDiningTable;
        saveDb(db);
        return makeResponse(enrichTable(db, db.tables[idx]), config);
      }
    }
    if (method === 'DELETE') {
      db.tables = db.tables.filter((t) => t.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- E-INVOICE (HĐĐT Nghị định 70) ----------------
  if (path === '/einvoices/config') {
    if (method === 'GET') {
      return makeResponse(db.einvoiceConfig, config);
    }
    if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
      db.einvoiceConfig = {
        ...db.einvoiceConfig,
        ...(body as Partial<LocalEInvoiceConfig>),
        connected: body.connected !== undefined ? Boolean(body.connected) : true,
        updatedAt: new Date().toISOString(),
      };
      saveDb(db);
      return makeResponse(db.einvoiceConfig, config);
    }
  }

  if (path === '/einvoices/issue' && method === 'POST') {
    const orderId = String(body.orderId || '');
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) return makeResponse({ message: 'Không tìm thấy đơn hàng' }, config, 404);
    const inv = issueEInvoiceForOrder(db, order, {
      buyerName: body.buyerName ? String(body.buyerName) : undefined,
      buyerTaxCode: body.buyerTaxCode ? String(body.buyerTaxCode) : undefined,
      buyerAddress: body.buyerAddress ? String(body.buyerAddress) : undefined,
      buyerEmail: body.buyerEmail ? String(body.buyerEmail) : undefined,
    });
    saveDb(db);
    return makeResponse(inv, config, 201);
  }

  if (path === '/einvoices' && method === 'GET') {
    let list = db.einvoices.filter((e) => !activeStoreId || e.storeId === activeStoreId);
    if (q) {
      const term = q.trim().toLowerCase();
      list = list.filter(
        (e) =>
          e.invoiceNo.toLowerCase().includes(term) ||
          e.cqtCode.toLowerCase().includes(term) ||
          e.orderCode.toLowerCase().includes(term) ||
          e.buyerName.toLowerCase().includes(term),
      );
    }
    return makeResponse(paginate(list, page, limit), config);
  }

  // ---------------- STORES ----------------
  if (path === '/stores') {
    if (method === 'GET') {
      const list = filterSearch(db.stores as unknown as Record<string, unknown>[], q, ['name', 'address', 'phone']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const item: LocalStore = {
        id: genId('store'),
        name: String(body.name || 'Quan Thit - Cơ sở mới'),
        address: body.address ? String(body.address) : undefined,
        phone: body.phone ? String(body.phone) : undefined,
      };
      db.stores.push(item);
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const storeMatch = path.match(/^\/stores\/([^/]+)$/);
  if (storeMatch) {
    const id = storeMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.stores.findIndex((s) => s.id === id);
      if (idx >= 0) {
        db.stores[idx] = { ...db.stores[idx], ...body, id };
        saveDb(db);
        return makeResponse(db.stores[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.stores = db.stores.filter((s) => s.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- USERS ----------------
  if (path === '/users') {
    if (method === 'GET') {
      const safeUsers = db.users.map((u) => sanitizeUser(u));
      const list = filterSearch(safeUsers as unknown as Record<string, unknown>[], q, ['name', 'email', 'phone']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const name = String(body.name || body.fullName || '').trim();
      const cleanPhone = normalizePhone(String(body.phone || ''));
      const rawEmail = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '').trim();

      if (!name) makeLocalError('Vui lòng nhập họ tên nhân viên', 400, config);
      if (!cleanPhone) makeLocalError('Vui lòng nhập số điện thoại nhân viên', 400, config);
      if (password.length < 4) makeLocalError('Mật khẩu đăng nhập cần tối thiểu 4 ký tự', 400, config);

      if (db.users.some((u) => u.phone && normalizePhone(u.phone) === cleanPhone)) {
        makeLocalError(`Số điện thoại ${cleanPhone} đã tồn tại trong hệ thống`, 409, config);
      }

      const email = rawEmail || `${cleanPhone}@staff.quanthit.vn`;
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        makeLocalError(`Email ${email} đã được sử dụng`, 409, config);
      }

      const item: LocalUser = {
        id: genId('user'),
        name,
        email,
        phone: cleanPhone,
        password,
        role: (body.role as LocalUser['role']) || 'CASHIER',
        storeIds:
          Array.isArray(body.storeIds) && body.storeIds.length > 0
            ? (body.storeIds as string[])
            : db.stores.map((s) => s.id),
        tenantId: 'tenant-quanthit',
        active: true,
      };
      db.users.push(item);
      saveDb(db);
      return makeResponse(sanitizeUser(item), config, 201);
    }
  }
  const userMatch = path.match(/^\/users\/([^/]+)$/);
  if (userMatch) {
    const id = userMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.users.findIndex((u) => u.id === id);
      if (idx < 0) makeLocalError('Không tìm thấy nhân viên', 404, config);
      const current = db.users[idx];

      if (body.phone !== undefined) {
        const cleanPhone = normalizePhone(String(body.phone || ''));
        if (!cleanPhone) makeLocalError('Số điện thoại không được để trống', 400, config);
        if (db.users.some((u) => u.id !== id && u.phone && normalizePhone(u.phone) === cleanPhone)) {
          makeLocalError(`Số điện thoại ${cleanPhone} đã thuộc về tài khoản khác`, 409, config);
        }
        current.phone = cleanPhone;
      }

      if (body.name !== undefined || body.fullName !== undefined) {
        current.name = String(body.name ?? body.fullName ?? current.name).trim() || current.name;
      }
      if (body.email !== undefined) {
        const nextEmail = String(body.email || '').trim().toLowerCase();
        if (nextEmail) {
          if (db.users.some((u) => u.id !== id && u.email.toLowerCase() === nextEmail)) {
            makeLocalError(`Email ${nextEmail} đã thuộc về tài khoản khác`, 409, config);
          }
          current.email = nextEmail;
        }
      }
      if (body.role !== undefined && current.id !== 'user-owner') {
        current.role = body.role as LocalUser['role'];
      }
      if (Array.isArray(body.storeIds)) {
        current.storeIds = body.storeIds as string[];
      }
      if (body.active !== undefined || body.isActive !== undefined) {
        const nextActive = Boolean(body.active ?? body.isActive);
        if (current.role === 'OWNER' && !nextActive) {
          makeLocalError('Không thể khóa tài khoản Chủ sở hữu', 400, config);
        }
        current.active = nextActive;
      }
      if (body.password !== undefined && String(body.password).trim()) {
        const nextPw = String(body.password).trim();
        if (nextPw.length < 4) makeLocalError('Mật khẩu mới cần tối thiểu 4 ký tự', 400, config);
        current.password = nextPw;
      }

      saveDb(db);
      return makeResponse(sanitizeUser(current), config);
    }
    if (method === 'DELETE') {
      const target = db.users.find((u) => u.id === id);
      if (target?.role === 'OWNER') {
        makeLocalError('Không thể xóa tài khoản Chủ sở hữu', 400, config);
      }
      db.users = db.users.filter((u) => u.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- CATEGORIES ----------------
  if (path === '/categories') {
    if (method === 'GET') {
      const sorted = [...db.categories].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      const list = filterSearch(sorted as unknown as Record<string, unknown>[], q, ['name', 'description']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const item: LocalCategory = {
        id: genId('cat'),
        name: String(body.name || 'Danh mục'),
        description: body.description ? String(body.description) : undefined,
        sortOrder: Number(body.sortOrder || 0),
      };
      db.categories.push(item);
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const catMatch = path.match(/^\/categories\/([^/]+)$/);
  if (catMatch) {
    const id = catMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.categories.findIndex((c) => c.id === id);
      if (idx >= 0) {
        db.categories[idx] = { ...db.categories[idx], ...body, id } as LocalCategory;
        saveDb(db);
        return makeResponse(db.categories[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.categories = db.categories.filter((c) => c.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- PRODUCTS ----------------
  const barcodeMatch = path.match(/^\/products\/barcode\/(.+)$/);
  if (barcodeMatch && method === 'GET') {
    const code = decodeURIComponent(barcodeMatch[1]).toLowerCase();
    const found = db.products.find(
      (p) => p.barcode?.toLowerCase() === code || p.sku?.toLowerCase() === code,
    );
    return makeResponse(found || null, config);
  }
  if (path === '/products') {
    if (method === 'GET') {
      const catMap = new Map(db.categories.map((c) => [c.id, c]));
      const enriched = db.products.map((p) => ({
        ...p,
        category: p.categoryId ? catMap.get(p.categoryId) : undefined,
      }));
      const list = filterSearch(enriched as unknown as Record<string, unknown>[], q, ['name', 'sku', 'barcode']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const item: LocalProduct = {
        id: genId('prod'),
        sku: String(body.sku || `QT${Date.now().toString().slice(-4)}`),
        barcode: String(body.barcode || ''),
        name: String(body.name || 'Món mới'),
        unit: String(body.unit || 'Đĩa'),
        price: Math.round(Number(body.price || 0)),
        cost: Math.round(Number(body.cost || 0)),
        trackStock: body.trackStock !== false,
        categoryId: String(body.categoryId || db.categories[0]?.id || ''),
        imageUrl: body.imageUrl ? String(body.imageUrl) : undefined,
        modifiers: Array.isArray(body.modifiers) ? (body.modifiers as ProductModifier[]) : undefined,
        isTimed: Boolean(body.isTimed),
        roundMinutes: body.roundMinutes ? Number(body.roundMinutes) : undefined,
      };
      db.products.unshift(item);
      db.stores.forEach((s) => {
        db.inventory.push({ id: genId('inv'), storeId: s.id, productId: item.id, qty: 25 });
      });
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const prodMatch = path.match(/^\/products\/([^/]+)$/);
  if (prodMatch) {
    const id = prodMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.products.findIndex((p) => p.id === id);
      if (idx >= 0) {
        db.products[idx] = { ...db.products[idx], ...body, id } as LocalProduct;
        saveDb(db);
        return makeResponse(db.products[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.products = db.products.filter((p) => p.id !== id);
      db.inventory = db.inventory.filter((i) => i.productId !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- INVENTORY ----------------
  if (path === '/inventory' && method === 'GET') {
    const prodMap = new Map(db.products.map((p) => [p.id, p]));
    let rows = db.inventory
      .filter((i) => i.storeId === activeStoreId && prodMap.has(i.productId))
      .map((i) => ({ ...i, product: prodMap.get(i.productId) }));
    if (q) {
      const term = q.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.product?.name.toLowerCase().includes(term) ||
          r.product?.sku?.toLowerCase().includes(term) ||
          r.product?.barcode?.toLowerCase().includes(term),
      );
    }
    return makeResponse(paginate(rows, page, limit), config);
  }
  if (path === '/inventory/adjust' && method === 'POST') {
    const targetStore = String(body.storeId || activeStoreId);
    const productId = String(body.productId || '');
    const delta = Number(body.delta ?? body.qty ?? 0);
    const updated = adjustStock(db, targetStore, productId, delta);
    saveDb(db);
    return makeResponse(updated, config);
  }
  if (path === '/inventory/transfer' && method === 'POST') {
    const fromStoreId = String(body.fromStoreId || activeStoreId);
    const toStoreId = String(body.toStoreId || '');
    const productId = String(body.productId || '');
    const qty = Math.abs(Number(body.qty || 0));
    adjustStock(db, fromStoreId, productId, -qty);
    if (toStoreId) adjustStock(db, toStoreId, productId, qty);
    saveDb(db);
    return makeResponse({ ok: true }, config);
  }

  // ---------------- SUPPLIERS ----------------
  if (path === '/suppliers') {
    if (method === 'GET') {
      const list = filterSearch(db.suppliers as unknown as Record<string, unknown>[], q, ['name', 'phone', 'email']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const item: LocalSupplier = {
        id: genId('sup'),
        name: String(body.name || 'Nhà cung cấp'),
        phone: body.phone ? String(body.phone) : undefined,
        email: body.email ? String(body.email) : undefined,
        address: body.address ? String(body.address) : undefined,
        taxCode: body.taxCode ? String(body.taxCode) : undefined,
        debt: 0,
      };
      db.suppliers.unshift(item);
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const supMatch = path.match(/^\/suppliers\/([^/]+)$/);
  if (supMatch) {
    const id = supMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.suppliers.findIndex((s) => s.id === id);
      if (idx >= 0) {
        db.suppliers[idx] = { ...db.suppliers[idx], ...body, id } as LocalSupplier;
        saveDb(db);
        return makeResponse(db.suppliers[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.suppliers = db.suppliers.filter((s) => s.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- PURCHASE ORDERS ----------------
  if (path === '/purchase-orders') {
    if (method === 'GET') {
      const list = db.purchaseOrders.filter((po) => !params.storeId || po.storeId === activeStoreId);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const prodMap = new Map(db.products.map((p) => [p.id, p]));
      const sup = db.suppliers.find((s) => s.id === body.supplierId);
      const rawItems = Array.isArray(body.items) ? (body.items as { productId: string; qty: number; cost: number }[]) : [];
      const items = rawItems.map((i) => ({
        productId: i.productId,
        qty: Number(i.qty || 1),
        cost: Math.round(Number(i.cost || 0)),
        product: prodMap.get(i.productId) ? { id: i.productId, name: prodMap.get(i.productId)!.name } : undefined,
      }));
      const total = items.reduce((s, i) => s + i.qty * i.cost, 0);
      const po: LocalPurchaseOrder = {
        id: genId('po'),
        code: `PN${Date.now().toString().slice(-6)}`,
        storeId: String(body.storeId || activeStoreId),
        supplierId: sup?.id,
        supplier: sup ? { id: sup.id, name: sup.name } : undefined,
        status: 'ORDERED',
        total,
        note: body.note ? String(body.note) : undefined,
        items,
        createdAt: new Date().toISOString(),
      };
      db.purchaseOrders.unshift(po);
      saveDb(db);
      return makeResponse(po, config, 201);
    }
  }
  const poReceiveMatch = path.match(/^\/purchase-orders\/([^/]+)\/receive$/);
  if (poReceiveMatch && method === 'POST') {
    const po = db.purchaseOrders.find((p) => p.id === poReceiveMatch[1]);
    if (po && po.status !== 'RECEIVED') {
      po.status = 'RECEIVED';
      po.receivedAt = new Date().toISOString();
      po.items.forEach((it) => adjustStock(db, po.storeId, it.productId, it.qty));
      saveDb(db);
    }
    return makeResponse(po || { ok: true }, config);
  }

  // ---------------- CUSTOMERS ----------------
  if (path === '/customers') {
    if (method === 'GET') {
      const list = filterSearch(db.customers as unknown as Record<string, unknown>[], q, ['name', 'phone', 'email']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const item: LocalCustomer = {
        id: genId('cus'),
        name: String(body.name || 'Khách hàng'),
        phone: body.phone ? String(body.phone) : undefined,
        email: body.email ? String(body.email) : undefined,
        address: body.address ? String(body.address) : undefined,
        points: 0,
        debt: 0,
      };
      db.customers.unshift(item);
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const cusMatch = path.match(/^\/customers\/([^/]+)$/);
  if (cusMatch) {
    const id = cusMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.customers.findIndex((c) => c.id === id);
      if (idx >= 0) {
        db.customers[idx] = { ...db.customers[idx], ...body, id } as LocalCustomer;
        saveDb(db);
        return makeResponse(db.customers[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.customers = db.customers.filter((c) => c.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- PROMOTIONS ----------------
  if (path === '/promotions') {
    if (method === 'GET') {
      const list = filterSearch(db.promotions as unknown as Record<string, unknown>[], q, ['name', 'code']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const item: LocalPromotion = {
        id: genId('promo'),
        name: String(body.name || 'Khuyến mãi'),
        code: body.code ? String(body.code) : undefined,
        type: (body.type as LocalPromotion['type']) || 'PERCENT',
        conditions: (body.conditions as Record<string, unknown>) || {},
        active: body.active !== false,
        startAt: body.startAt ? String(body.startAt) : undefined,
        endAt: body.endAt ? String(body.endAt) : undefined,
      };
      db.promotions.unshift(item);
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const promoMatch = path.match(/^\/promotions\/([^/]+)$/);
  if (promoMatch) {
    const id = promoMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.promotions.findIndex((p) => p.id === id);
      if (idx >= 0) {
        db.promotions[idx] = { ...db.promotions[idx], ...body, id } as LocalPromotion;
        saveDb(db);
        return makeResponse(db.promotions[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.promotions = db.promotions.filter((p) => p.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- BANK ACCOUNTS ----------------
  if (path === '/bank-accounts') {
    if (method === 'GET') {
      const list = filterSearch(db.bankAccounts as unknown as Record<string, unknown>[], q, ['accountNo', 'accountName', 'bankName']);
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const bankBin = String(body.bankBin || '970422');
      const isDefault = Boolean(body.isDefault);
      if (isDefault) db.bankAccounts.forEach((b) => (b.isDefault = false));
      const item: LocalBankAccount = {
        id: genId('bank'),
        bankBin,
        bankName: BANK_NAMES[bankBin] || String(body.bankName || bankBin),
        accountNo: String(body.accountNo || ''),
        accountName: String(body.accountName || '').toUpperCase(),
        provider: (body.provider as LocalBankAccount['provider']) || 'SEPAY',
        webhookSecret: body.webhookSecret ? String(body.webhookSecret) : undefined,
        isDefault: isDefault || db.bankAccounts.length === 0,
      };
      db.bankAccounts.unshift(item);
      saveDb(db);
      return makeResponse(item, config, 201);
    }
  }
  const bankMatch = path.match(/^\/bank-accounts\/([^/]+)$/);
  if (bankMatch) {
    const id = bankMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.bankAccounts.findIndex((b) => b.id === id);
      if (idx >= 0) {
        if (body.isDefault) db.bankAccounts.forEach((b) => (b.isDefault = false));
        const bankBin = String(body.bankBin || db.bankAccounts[idx].bankBin);
        db.bankAccounts[idx] = {
          ...db.bankAccounts[idx],
          ...body,
          id,
          bankBin,
          bankName: BANK_NAMES[bankBin] || db.bankAccounts[idx].bankName,
        } as LocalBankAccount;
        saveDb(db);
        return makeResponse(db.bankAccounts[idx], config);
      }
    }
    if (method === 'DELETE') {
      db.bankAccounts = db.bankAccounts.filter((b) => b.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- NOTIFICATIONS ----------------
  if (path === '/notifications' && method === 'GET') {
    const list = db.notifications.filter((n) => !activeStoreId || !n.storeId || n.storeId === activeStoreId);
    return makeResponse(paginate(list, page, limit), config);
  }
  if (path === '/notifications/read-all' && (method === 'POST' || method === 'PATCH')) {
    db.notifications.forEach((n) => {
      if (!activeStoreId || n.storeId === activeStoreId) n.read = true;
    });
    saveDb(db);
    return makeResponse({ ok: true }, config);
  }
  const notifReadMatch = path.match(/^\/notifications\/([^/]+)\/read$/);
  if (notifReadMatch && (method === 'POST' || method === 'PATCH')) {
    const target = db.notifications.find((n) => n.id === notifReadMatch[1]);
    if (target) {
      target.read = true;
      saveDb(db);
    }
    return makeResponse({ ok: true }, config);
  }

  // ---------------- ORDERS ----------------
  if (path === '/orders/takeaway' && method === 'GET') {
    const includeAll = params.status === 'ALL';
    let list = db.orders.filter((o) => {
      if (activeStoreId && o.storeId !== activeStoreId) return false;
      const isTakeaway =
        o.orderType === 'TAKEAWAY' ||
        Boolean(o.takeawayCode) ||
        (!o.tableId && (o.tableName || '').toLowerCase().includes('mang về'));
      if (!isTakeaway) return false;
      if (includeAll) return true;
      if (params.status) return o.status === params.status;
      return o.status === 'PENDING_PAYMENT' || o.status === 'DRAFT';
    });
    if (q) {
      const term = q.trim().toLowerCase();
      list = list.filter(
        (o) =>
          o.code.toLowerCase().includes(term) ||
          (o.takeawayCode && o.takeawayCode.toLowerCase().includes(term)) ||
          (o.recipientName && o.recipientName.toLowerCase().includes(term)) ||
          (o.recipientPhone && o.recipientPhone.toLowerCase().includes(term)),
      );
    }
    return makeResponse(paginate(list, page, limit), config);
  }

  if (path === '/orders') {
    if (method === 'GET') {
      let list = db.orders.filter((o) => !activeStoreId || o.storeId === activeStoreId);
      if (params.status) list = list.filter((o) => o.status === params.status);
      if (q) {
        const term = q.trim().toLowerCase();
        list = list.filter(
          (o) =>
            o.code.toLowerCase().includes(term) ||
            (o.tableName && o.tableName.toLowerCase().includes(term)) ||
            (o.customer?.name && o.customer.name.toLowerCase().includes(term)),
        );
      }
      return makeResponse(paginate(list, page, limit), config);
    }
    if (method === 'POST') {
      const prodMap = new Map(db.products.map((p) => [p.id, p]));
      const rawItems = Array.isArray(body.items)
        ? (body.items as {
            productId: string;
            name?: string;
            qty: number;
            price: number;
            discount?: number;
            modifiers?: SelectedModifier[];
            note?: string;
            isTimed?: boolean;
            startedAt?: string;
            durationMinutes?: number;
            roundMinutes?: number;
            sentToKitchen?: boolean;
          }[])
        : [];
      const items: LocalOrderItem[] = rawItems.map((i) => {
        const p = prodMap.get(i.productId);
        const name = (i.name && String(i.name).trim()) || p?.name || i.productId;
        return {
          id: genId('oi'),
          productId: i.productId,
          qty: Number(i.qty || 1),
          price: Math.round(Number(i.price ?? p?.price ?? 0)),
          discount: Math.round(Number(i.discount || 0)),
          name,
          modifiers: Array.isArray(i.modifiers) ? i.modifiers : undefined,
          note: i.note ? String(i.note) : undefined,
          isTimed: i.isTimed ?? p?.isTimed,
          startedAt: i.startedAt,
          durationMinutes: i.durationMinutes,
          roundMinutes: i.roundMinutes ?? p?.roundMinutes,
          sentToKitchen: Boolean(body.sendToKitchen || i.sentToKitchen),
          product: { name },
        };
      });

      const cust = body.customerId ? db.customers.find((c) => c.id === body.customerId) : undefined;
      const orderStoreId = String(body.storeId || activeStoreId);
      const actor = resolveCurrentUser(db, config);
      const tableId = body.tableId ? String(body.tableId) : null;
      const targetTable = tableId ? db.tables.find((t) => t.id === tableId) : null;
      const orderType: 'DINE_IN' | 'TAKEAWAY' =
        body.orderType === 'TAKEAWAY' || (!targetTable && !tableId)
          ? 'TAKEAWAY'
          : 'DINE_IN';
      const takeawayCode =
        orderType === 'TAKEAWAY'
          ? String(body.takeawayCode || makeTakeawayCode(db, orderStoreId))
          : undefined;
      const recipientName = body.recipientName ? String(body.recipientName).trim() : undefined;
      const recipientPhone = body.recipientPhone ? String(body.recipientPhone).trim() : undefined;
      const pickupNote = body.pickupNote ? String(body.pickupNote).trim() : undefined;
      const packagingNote = body.packagingNote ? String(body.packagingNote).trim() : undefined;
      const tableName =
        orderType === 'TAKEAWAY'
          ? `Mang về #${takeawayCode}`
          : targetTable?.name || (body.tableName ? String(body.tableName) : 'Mang về');
      const createdByName = body.createdByName ? String(body.createdByName) : actor.name;
      const createdByRole = body.createdByRole ? String(body.createdByRole) : actor.role;

      const order: LocalOrder = {
        id: genId('ord'),
        clientId: body.clientId ? String(body.clientId) : undefined,
        code: makeOrderCode(),
        storeId: orderStoreId,
        orderType,
        takeawayCode,
        recipientName,
        recipientPhone,
        pickupNote,
        packagingNote,
        customerId: cust?.id ?? null,
        customer: cust ? { id: cust.id, name: cust.name, phone: cust.phone } : null,
        user: { id: actor.id, name: actor.name, email: actor.email },
        tableId: orderType === 'TAKEAWAY' ? null : (targetTable?.id ?? null),
        tableName,
        createdByName,
        createdByRole,
        status: 'PENDING_PAYMENT',
        subtotal: 0,
        discount: Math.round(Number(body.discount || 0)),
        total: 0,
        paid: 0,
        debt: 0,
        note: body.note ? String(body.note) : undefined,
        kitchenSentAt: body.sendToKitchen ? new Date().toISOString() : undefined,
        items,
        payments: [],
        createdAt: new Date().toISOString(),
      };
      recalcOrder(order);

      items.forEach((it) => adjustStock(db, orderStoreId, it.productId, -it.qty));
      db.orders.unshift(order);

      const wasTableEmpty = Boolean(orderType === 'DINE_IN' && targetTable && !targetTable.activeOrderId);
      if (orderType === 'DINE_IN' && targetTable) {
        targetTable.activeOrderId = order.id;
        targetTable.occupiedSince = order.createdAt;
      }

      const orderNotifTitle =
        order.orderType === 'TAKEAWAY'
          ? `Đơn Mang về #${order.takeawayCode || order.code}`
          : `Đơn mới #${order.code} • ${order.tableName}`;
      const orderNotifMsg = `${order.createdByName || actor.name} tạo đơn${order.recipientName ? ` (${order.recipientName})` : ''} • ${items.length} món • ${money(order.total)}`;
      recordNotificationAndSync(db, order.storeId, {
        title: orderNotifTitle,
        message: orderNotifMsg,
        type: 'order',
        category: 'order',
        actorName: order.createdByName || actor.name,
        orderId: order.id,
        orderCode: order.code,
        tableName: order.tableName,
        amount: order.total,
      });

      if (targetTable && wasTableEmpty) {
        broadcastLocalEvent('table.opened', {
          storeId: order.storeId,
          tableId: targetTable.id,
          tableName: targetTable.name,
          area: targetTable.area,
          orderId: order.id,
          orderCode: order.code,
          createdByName: order.createdByName,
          message: `${order.createdByName || actor.name} vừa mở ${targetTable.name} (#${order.code})`,
          at: order.createdAt,
        });
      }
      broadcastLocalEvent('order.created', {
        orderId: order.id,
        orderCode: order.code,
        orderType: order.orderType,
        takeawayCode: order.takeawayCode,
        recipientName: order.recipientName,
        storeId: order.storeId,
        tableId: order.tableId || undefined,
        tableName: order.tableName,
        total: order.total,
        amount: order.total,
        createdByName: order.createdByName,
        createdByRole: order.createdByRole,
        message: orderNotifMsg,
        at: order.createdAt,
      });
      if (body.sendToKitchen) {
        broadcastLocalEvent('kitchen.sent', {
          storeId: order.storeId,
          tableId: order.tableId || undefined,
          tableName: order.tableName,
          orderId: order.id,
          orderCode: order.code,
          message: `🍳 Đã gửi bếp ${order.tableName} (#${order.code}) — ${items.length} món`,
          at: order.kitchenSentAt,
        });
      }
      return makeResponse(order, config, 201);
    }
  }

  // Append items to an existing open order (for "➕ Gọi thêm món" on occupied table!)
  const orderItemsMatch = path.match(/^\/orders\/([^/]+)\/items$/);
  if (orderItemsMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderItemsMatch[1]);
    if (!order) return makeResponse({ message: 'Không tìm thấy đơn hàng' }, config, 404);
    const prodMap = new Map(db.products.map((p) => [p.id, p]));
    const rawItems = Array.isArray(body.items)
      ? (body.items as {
          productId: string;
          name?: string;
          qty: number;
          price: number;
          discount?: number;
          modifiers?: SelectedModifier[];
          note?: string;
          isTimed?: boolean;
          startedAt?: string;
          durationMinutes?: number;
          roundMinutes?: number;
        }[])
      : [];
    const added: LocalOrderItem[] = rawItems.map((i) => {
      const p = prodMap.get(i.productId);
      const name = (i.name && String(i.name).trim()) || p?.name || i.productId;
      return {
        id: genId('oi'),
        productId: i.productId,
        qty: Number(i.qty || 1),
        price: Math.round(Number(i.price ?? p?.price ?? 0)),
        discount: Math.round(Number(i.discount || 0)),
        name,
        modifiers: Array.isArray(i.modifiers) ? i.modifiers : undefined,
        note: i.note ? String(i.note) : undefined,
        isTimed: i.isTimed ?? p?.isTimed,
        startedAt: i.startedAt,
        durationMinutes: i.durationMinutes,
        roundMinutes: i.roundMinutes ?? p?.roundMinutes,
        sentToKitchen: Boolean(body.sendToKitchen),
        product: { name },
      };
    });
    added.forEach((it) => {
      order.items.push(it);
      adjustStock(db, order.storeId, it.productId, -it.qty);
    });
    if (body.discount !== undefined) {
      order.discount = Math.max(0, Math.round(Number(body.discount || 0)));
    }
    if (body.recipientName !== undefined) order.recipientName = String(body.recipientName || '').trim() || order.recipientName;
    if (body.recipientPhone !== undefined) order.recipientPhone = String(body.recipientPhone || '').trim() || order.recipientPhone;
    if (body.pickupNote !== undefined) order.pickupNote = String(body.pickupNote || '').trim() || order.pickupNote;
    if (body.packagingNote !== undefined) order.packagingNote = String(body.packagingNote || '').trim() || order.packagingNote;
    if (body.note) {
      order.note = order.note ? `${order.note} | ${String(body.note)}` : String(body.note);
    }
    if (body.sendToKitchen) {
      order.kitchenSentAt = new Date().toISOString();
    }
    recalcOrder(order);
    const addActor = resolveCurrentUser(db, config);
    recordNotificationAndSync(db, order.storeId, {
      title: `Gọi thêm món • ${order.tableName || `#${order.code}`}`,
      message: `${addActor.name} thêm ${added.length} món • Tổng ${money(order.total)}`,
      type: 'order',
      category: 'order',
      actorName: addActor.name,
      orderId: order.id,
      orderCode: order.code,
      tableName: order.tableName,
      amount: order.total,
    });
    broadcastLocalEvent('order.updated', {
      orderId: order.id,
      orderCode: order.code,
      storeId: order.storeId,
      tableId: order.tableId || undefined,
      tableName: order.tableName,
      total: order.total,
      message: `➕ Gọi thêm ${added.length} món cho ${order.tableName || `#${order.code}`}`,
    });
    if (body.sendToKitchen) {
      broadcastLocalEvent('kitchen.sent', {
        storeId: order.storeId,
        tableId: order.tableId || undefined,
        tableName: order.tableName,
        orderId: order.id,
        orderCode: order.code,
        message: `🍳 Đã gửi bếp thêm ${added.length} món — ${order.tableName || `#${order.code}`}`,
      });
    }
    return makeResponse(order, config);
  }

  const orderKitchenMatch = path.match(/^\/orders\/([^/]+)\/kitchen$/);
  if (orderKitchenMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderKitchenMatch[1]);
    if (order) {
      order.items.forEach((i) => (i.sentToKitchen = true));
      order.kitchenSentAt = new Date().toISOString();
      saveDb(db);
      broadcastLocalEvent('kitchen.sent', {
        storeId: order.storeId,
        tableId: order.tableId || undefined,
        tableName: order.tableName,
        orderId: order.id,
        orderCode: order.code,
        message: `🍳 Đã gửi bếp ${order.tableName || `#${order.code}`} — ${order.items.length} món`,
        at: order.kitchenSentAt,
      });
      return makeResponse({ ok: true, order }, config);
    }
    return makeResponse({ ok: false }, config, 404);
  }

  const orderVietQrMatch = path.match(/^\/orders\/([^/]+)\/vietqr$/);
  if (orderVietQrMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderVietQrMatch[1]);
    const bank = db.bankAccounts.find((b) => b.isDefault) || db.bankAccounts[0] || DEFAULT_BANK_ACCOUNT;
    const amount = order ? Math.max(0, order.total - order.paid) || order.total : 0;
    const rawCode = order?.code || 'ORDER';
    const content = rawCode.startsWith('QT') ? rawCode : `QT${rawCode}`;
    const bankName = bank.bankName || BANK_NAMES[bank.bankBin] || 'MB Bank';
    const qrDataUrl = buildVietQrUrl(bank.bankBin, bank.accountNo, bank.accountName, amount, content);
    const staticQrUrl = buildStaticVietQrUrl(bank.bankBin, bank.accountNo, bank.accountName);
    return makeResponse(
      {
        qrDataUrl,
        staticQrUrl,
        qrString: `${bank.bankBin}|${bank.accountNo}|${amount}|${content}`,
        amount,
        content,
        bankAccount: {
          bankBin: bank.bankBin,
          bankName,
          accountNo: bank.accountNo,
          accountName: bank.accountName,
        },
      },
      config,
    );
  }

  const orderPayMatch = path.match(/^\/orders\/([^/]+)\/pay$/);
  if (orderPayMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderPayMatch[1]);
    if (order) {
      const payMethod = String(body.method || 'CASH');
      const amount = Math.max(0, Math.round(Number(body.amount ?? Math.max(0, order.total - order.paid))));
      if (payMethod === 'DEBT') {
        order.debt = Math.max(0, order.total - order.paid);
        if (order.customerId) {
          const cust = db.customers.find((c) => c.id === order.customerId);
          if (cust) cust.debt = Number(cust.debt || 0) + order.debt;
        }
        order.payments.push({ id: genId('pay'), method: 'DEBT', amount, status: 'DEBT', createdAt: new Date().toISOString() });
        releaseTableForOrder(db, order.id);
      } else {
        order.paid = Math.min(order.total, order.paid + amount);
        order.debt = Math.max(0, order.total - order.paid);
        if (order.paid >= order.total) {
          order.status = 'PAID';
          releaseTableForOrder(db, order.id);
          if (db.einvoiceConfig.autoIssue && db.einvoiceConfig.connected) {
            issueEInvoiceForOrder(db, order);
          }
        }
        order.payments.push({ id: genId('pay'), method: payMethod, amount, status: 'SUCCESS', createdAt: new Date().toISOString() });

        const openShift = db.shifts.find((s) => s.storeId === order.storeId && !s.closedAt);
        if (openShift) {
          if (payMethod === 'CASH') {
            openShift.cashSales += amount;
            openShift.expectedCash = openShift.openingCash + openShift.cashSales;
          } else if (payMethod === 'VIETQR') {
            openShift.vietqrSales += amount;
          } else {
            openShift.cardSales += amount;
          }
          openShift.totalSales += amount;
          openShift.orderCount += 1;
        }
      }
      const actor = resolveCurrentUser(db, config);
      const defaultBank = db.bankAccounts.find((b) => b.isDefault) || db.bankAccounts[0] || DEFAULT_BANK_ACCOUNT;
      const placeLabel =
        order.orderType === 'TAKEAWAY'
          ? `Mang về #${order.takeawayCode || order.code}`
          : order.tableName || 'Mang về';
      const methodLabel =
        payMethod === 'CASH'
          ? 'Tiền mặt'
          : payMethod === 'VIETQR'
            ? 'VietQR'
            : payMethod === 'CARD'
              ? 'Thẻ'
              : 'Ghi nợ';
      recordNotificationAndSync(
        db,
        order.storeId,
        {
          title:
            payMethod === 'DEBT'
              ? `Ghi công nợ ${money(amount)} • ${placeLabel}`
              : `Thanh toán +${money(amount)} • ${placeLabel}`,
          message: `TK: ${defaultBank.accountNo} • ĐH #${order.code} (${methodLabel})`,
          type: 'payment',
          category: 'payment',
          actorName: actor.name,
          orderId: order.id,
          orderCode: order.code,
          tableName: placeLabel,
          amount,
          method: payMethod,
        },
        {
          lastPaymentAmount: amount,
          lastPaymentMethod: payMethod,
          lastOrderCode: order.code,
        },
      );
      broadcastLocalEvent('payment.received', {
        orderId: order.id,
        orderCode: order.code,
        orderType: order.orderType,
        takeawayCode: order.takeawayCode,
        storeId: order.storeId,
        tableId: order.tableId || undefined,
        tableName: placeLabel,
        amount,
        method: payMethod,
        total: order.total,
        bankAccountNo: defaultBank.accountNo,
        createdByName: actor.name,
        createdByRole: actor.role,
        message: `Đã nhận ${money(amount)} (${methodLabel}) — đơn #${order.code} (${placeLabel})`,
        at: new Date().toISOString(),
      });
      return makeResponse(order, config);
    }
    return makeResponse({ ok: true }, config);
  }

  const orderCancelMatch = path.match(/^\/orders\/([^/]+)\/cancel$/);
  if (orderCancelMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderCancelMatch[1]);
    if (order && order.status !== 'CANCELLED') {
      order.status = 'CANCELLED';
      releaseTableForOrder(db, order.id);
      order.items.forEach((it) => adjustStock(db, order.storeId, it.productId, it.qty));
      saveDb(db);
      broadcastLocalEvent('table.updated', { storeId: order.storeId, orderId: order.id, tableName: order.tableName });
    }
    return makeResponse(order || { ok: true }, config);
  }

  const orderRefundMatch = path.match(/^\/orders\/([^/]+)\/refund$/);
  if (orderRefundMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderRefundMatch[1]);
    if (order && order.status !== 'REFUNDED') {
      order.status = 'REFUNDED';
      releaseTableForOrder(db, order.id);
      order.items.forEach((it) => adjustStock(db, order.storeId, it.productId, it.qty));
      saveDb(db);
    }
    return makeResponse(order || { ok: true }, config);
  }

  const orderGetMatch = path.match(/^\/orders\/([^/]+)$/);
  if (orderGetMatch && method === 'GET') {
    const order = db.orders.find((o) => o.id === orderGetMatch[1]);
    return makeResponse(order || null, config);
  }

  // ---------------- SHIFTS ----------------
  if (path === '/shifts/current' && method === 'GET') {
    const current = db.shifts.find((s) => s.storeId === activeStoreId && !s.closedAt) || null;
    return makeResponse(current, config);
  }
  if (path === '/shifts' && method === 'GET') {
    const list = db.shifts.filter((s) => s.storeId === activeStoreId);
    return makeResponse(paginate(list, page, limit), config);
  }
  if (path === '/shifts/open' && method === 'POST') {
    const targetStore = String(body.storeId || activeStoreId);
    const openingCash = Math.round(Number(body.openingCash || 0));
    const actor = resolveCurrentUser(db, config);
    const shift: LocalShift = {
      id: genId('shift'),
      storeId: targetStore,
      openedAt: new Date().toISOString(),
      closedAt: null,
      openingCash,
      closingCash: null,
      expectedCash: openingCash,
      cashSales: 0,
      vietqrSales: 0,
      cardSales: 0,
      totalSales: 0,
      orderCount: 0,
      status: 'OPEN',
      user: { id: actor.id, name: actor.name, email: actor.email },
    };
    db.shifts.unshift(shift);
    saveDb(db);
    return makeResponse(shift, config, 201);
  }
  const shiftCloseMatch = path.match(/^\/shifts\/([^/]+)\/close$/);
  if (shiftCloseMatch && method === 'POST') {
    const shift = db.shifts.find((s) => s.id === shiftCloseMatch[1]);
    if (shift) {
      shift.closedAt = new Date().toISOString();
      shift.closingCash = Math.round(Number(body.closingCash ?? shift.expectedCash));
      shift.note = body.note ? String(body.note) : undefined;
      shift.status = 'CLOSED';
      saveDb(db);
      return makeResponse(shift, config);
    }
    return makeResponse({ ok: true }, config);
  }

  // ---------------- DEBTS ----------------
  if (path === '/debts' && method === 'GET') {
    const type = (params.type || 'CUSTOMER') as 'CUSTOMER' | 'SUPPLIER';
    const transactions = db.debtTransactions.filter((t) => t.type === type);
    const parties = type === 'CUSTOMER' ? db.customers : db.suppliers;
    return makeResponse({ data: parties, transactions, total: parties.length }, config);
  }
  if (path === '/debts/pay' && method === 'POST') {
    const type = (body.type || (body.supplierId ? 'SUPPLIER' : 'CUSTOMER')) as 'CUSTOMER' | 'SUPPLIER';
    const amount = Math.max(0, Math.round(Number(body.amount || 0)));
    const payMethod = String(body.method || 'CASH');
    const note = body.note ? String(body.note) : undefined;
    const tx: LocalDebtTx = {
      id: genId('dtx'),
      type,
      amount,
      method: payMethod,
      note,
      createdAt: new Date().toISOString(),
    };
    if (type === 'CUSTOMER' && body.customerId) {
      const cust = db.customers.find((c) => c.id === body.customerId);
      if (cust) {
        cust.debt = Math.max(0, Number(cust.debt || 0) - amount);
        tx.customerId = cust.id;
        tx.customer = { name: cust.name };
      }
    } else if (type === 'SUPPLIER' && body.supplierId) {
      const sup = db.suppliers.find((s) => s.id === body.supplierId);
      if (sup) {
        sup.debt = Math.max(0, Number(sup.debt || 0) - amount);
        tx.supplierId = sup.id;
        tx.supplier = { name: sup.name };
      }
    }
    db.debtTransactions.unshift(tx);
    saveDb(db);
    return makeResponse(tx, config, 201);
  }

  // ---------------- REPORTS ----------------
  const validOrders = () => {
    const from = params.from ? new Date(`${params.from}T00:00:00`).getTime() : 0;
    const to = params.to ? new Date(`${params.to}T23:59:59.999`).getTime() : Number.MAX_SAFE_INTEGER;
    return db.orders.filter((o) => {
      if (o.status === 'CANCELLED' || o.status === 'REFUNDED') return false;
      if (activeStoreId && o.storeId !== activeStoreId) return false;
      const t = new Date(o.createdAt).getTime();
      return t >= from && t <= to;
    });
  };

  if (path === '/reports/summary' && method === 'GET') {
    const orders = validOrders();
    const paidOrders = orders.filter((o) => o.status === 'PAID');
    const prodMap = new Map(db.products.map((p) => [p.id, p]));
    const revenue = paidOrders.reduce((s, o) => s + Number(o.total || 0), 0);
    const cashRevenue = paidOrders.reduce(
      (s, o) => s + o.payments.filter((p) => p.method === 'CASH').reduce((ps, p) => ps + Number(p.amount || 0), 0),
      0,
    );
    const qrRevenue = paidOrders.reduce(
      (s, o) => s + o.payments.filter((p) => p.method === 'VIETQR').reduce((ps, p) => ps + Number(p.amount || 0), 0),
      0,
    );
    const cost = paidOrders.reduce(
      (s, o) =>
        s +
        o.items.reduce((is, it) => {
          const p = prodMap.get(it.productId);
          return is + it.qty * Number(p?.cost || 0);
        }, 0),
      0,
    );
    const profit = Math.max(0, revenue - cost);
    const orderCount = paidOrders.length;
    return makeResponse(
      {
        revenue,
        totalRevenue: revenue,
        cashRevenue,
        qrRevenue,
        orders: orderCount,
        orderCount,
        profit,
        grossProfit: profit,
        avgOrderValue: orderCount > 0 ? Math.round(revenue / orderCount) : 0,
        debt: orders.reduce((s, o) => s + Number(o.debt || 0), 0),
      },
      config,
    );
  }

  if (path === '/reports/sales-by-day' && method === 'GET') {
    const orders = validOrders().filter((o) => o.status === 'PAID');
    const byDate = new Map<string, { date: string; revenue: number; orders: number }>();
    orders.forEach((o) => {
      const d = o.createdAt.slice(0, 10);
      const cur = byDate.get(d) || { date: d, revenue: 0, orders: 0 };
      cur.revenue += Number(o.total || 0);
      cur.orders += 1;
      byDate.set(d, cur);
    });
    const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    return makeResponse(rows, config);
  }

  if (path === '/reports/top-products' && method === 'GET') {
    const orders = validOrders().filter((o) => o.status === 'PAID');
    const map = new Map<string, { productId: string; name: string; qty: number; revenue: number }>();
    orders.forEach((o) => {
      o.items.forEach((it) => {
        const cur = map.get(it.productId) || {
          productId: it.productId,
          name: it.product?.name || it.name || it.productId,
          qty: 0,
          revenue: 0,
        };
        cur.qty += Number(it.qty || 0);
        cur.revenue += Number(it.qty || 0) * Number(it.price || 0) - Number(it.discount || 0);
        map.set(it.productId, cur);
      });
    });
    const rows = Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, Number(params.limit || 10));
    return makeResponse(rows, config);
  }

  if (path === '/reports/inventory-value' && method === 'GET') {
    const prodMap = new Map(db.products.map((p) => [p.id, p]));
    let totalCost = 0;
    let totalRetail = 0;
    let totalQty = 0;
    const items = db.inventory
      .filter((i) => i.storeId === activeStoreId && prodMap.has(i.productId) && prodMap.get(i.productId)?.trackStock !== false)
      .map((i) => {
        const p = prodMap.get(i.productId)!;
        const val = i.qty * Number(p.cost || 0);
        totalCost += val;
        totalRetail += i.qty * Number(p.price || 0);
        totalQty += i.qty;
        return { productId: p.id, name: p.name, qty: i.qty, cost: p.cost, value: val };
      });
    return makeResponse({ totalValue: totalCost, totalCost, totalRetail, totalQty, items }, config);
  }

  // ---------------- CASHBOOK (SỔ THU CHI) ----------------
  if (path === '/cashbook') {
    if (method === 'GET') {
      const allStoreEntries = db.cashbook.filter((e) => !activeStoreId || e.storeId === activeStoreId);
      let list = [...allStoreEntries];
      if (params.month) {
        list = list.filter((e) => (e.createdAt || '').slice(0, 7) === params.month);
      }
      if (params.from) {
        const fromMs = new Date(`${params.from}T00:00:00`).getTime();
        list = list.filter((e) => new Date(e.createdAt).getTime() >= fromMs);
      }
      if (params.to) {
        const toMs = new Date(`${params.to}T23:59:59.999`).getTime();
        list = list.filter((e) => new Date(e.createdAt).getTime() <= toMs);
      }

      // Compute summary on date/store-scoped entries (before person/type/search filters)
      const paidOrders = db.orders.filter((o) => {
        if (o.status !== 'PAID') return false;
        if (activeStoreId && o.storeId !== activeStoreId) return false;
        if (params.month && (o.createdAt || '').slice(0, 7) !== params.month) return false;
        return true;
      });
      const salesRevenue = paidOrders.reduce((s, o) => s + Number(o.total || 0), 0);
      const totalIncome = list
        .filter((e) => e.type === 'INCOME')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const totalExpense = list
        .filter((e) => e.type === 'EXPENSE')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const netProfit = salesRevenue + totalIncome - totalExpense;

      const byPersonMap = new Map<string, { personName: string; totalExpense: number; totalIncome: number; count: number }>();
      list.forEach((e) => {
        const key = (e.personName || 'Không rõ').trim();
        const cur = byPersonMap.get(key) || { personName: key, totalExpense: 0, totalIncome: 0, count: 0 };
        if (e.type === 'EXPENSE') {
          cur.totalExpense += Number(e.amount || 0);
          cur.count += 1;
        } else {
          cur.totalIncome += Number(e.amount || 0);
        }
        byPersonMap.set(key, cur);
      });
      const byPerson = Array.from(byPersonMap.values())
        .filter((p) => p.totalExpense > 0)
        .sort((a, b) => b.totalExpense - a.totalExpense);

      // Apply filters for returned rows
      let filtered = list;
      if (params.type === 'EXPENSE' || params.type === 'INCOME') {
        filtered = filtered.filter((e) => e.type === params.type);
      }
      if (params.personName) {
        const pn = params.personName.trim().toLowerCase();
        filtered = filtered.filter((e) => (e.personName || '').trim().toLowerCase() === pn);
      }
      if (params.category) {
        filtered = filtered.filter((e) => e.category === params.category);
      }
      if (q) {
        const term = q.trim().toLowerCase();
        filtered = filtered.filter(
          (e) =>
            (e.note || '').toLowerCase().includes(term) ||
            (e.category || '').toLowerCase().includes(term) ||
            (e.personName || '').toLowerCase().includes(term),
        );
      }
      filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return makeResponse(
        {
          ...paginate(filtered, page, limit),
          summary: {
            salesRevenue,
            totalIncome,
            totalExpense,
            netProfit,
            byPerson,
          },
        },
        config,
      );
    }

    if (method === 'POST') {
      const actor = resolveCurrentUser(db, config);
      const amount = Math.max(0, Math.round(Number(body.amount || 0)));
      if (amount <= 0) makeLocalError('Số tiền phải lớn hơn 0', 400, config);

      const type: CashbookType = body.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
      const payMethod: CashbookPaymentMethod =
        String(body.paymentMethod || body.method || 'CASH').toUpperCase() === 'VIETQR' ? 'VIETQR' : 'CASH';
      const personName = String(body.personName || actor.name || 'Chủ quán').trim();
      const entry: LocalCashbookEntry = {
        id: genId('cb'),
        storeId: String(body.storeId || activeStoreId),
        type,
        category: String(body.category || (type === 'EXPENSE' ? 'Chi khác' : 'Thu khác')).trim(),
        amount,
        paymentMethod: payMethod,
        personId: body.personId ? String(body.personId) : null,
        personName,
        note: body.note ? String(body.note).trim() : undefined,
        referenceId: body.referenceId ? String(body.referenceId) : null,
        createdAt: body.createdAt ? String(body.createdAt) : new Date().toISOString(),
      };
      db.cashbook.unshift(entry);
      recordNotificationAndSync(db, entry.storeId, {
        title: `${type === 'EXPENSE' ? '📤 Phiếu Chi' : '📥 Phiếu Thu'} ${money(entry.amount)}`,
        message: `${entry.category} • ${entry.personName}${entry.note ? ` — ${entry.note}` : ''}`,
        type: 'info',
        category: 'info',
        actorName: entry.personName,
        amount: entry.amount,
        method: entry.paymentMethod,
      });
      return makeResponse(entry, config, 201);
    }
  }

  const cashbookIdMatch = path.match(/^\/cashbook\/([^/]+)$/);
  if (cashbookIdMatch) {
    const id = cashbookIdMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const idx = db.cashbook.findIndex((e) => e.id === id);
      if (idx < 0) makeLocalError('Không tìm thấy phiếu thu/chi', 404, config);
      const cur = db.cashbook[idx];
      const nextAmount = body.amount !== undefined ? Math.max(0, Math.round(Number(body.amount || 0))) : cur.amount;
      if (nextAmount <= 0) makeLocalError('Số tiền phải lớn hơn 0', 400, config);
      const nextMethodRaw = body.paymentMethod ?? body.method;
      const nextMethod: CashbookPaymentMethod =
        nextMethodRaw !== undefined
          ? String(nextMethodRaw).toUpperCase() === 'VIETQR'
            ? 'VIETQR'
            : 'CASH'
          : cur.paymentMethod;
      db.cashbook[idx] = {
        ...cur,
        type: body.type === 'INCOME' ? 'INCOME' : body.type === 'EXPENSE' ? 'EXPENSE' : cur.type,
        category: body.category !== undefined ? String(body.category).trim() : cur.category,
        amount: nextAmount,
        paymentMethod: nextMethod,
        personId: body.personId !== undefined ? (body.personId ? String(body.personId) : null) : cur.personId,
        personName: body.personName !== undefined ? String(body.personName).trim() || cur.personName : cur.personName,
        note: body.note !== undefined ? String(body.note).trim() : cur.note,
        updatedAt: new Date().toISOString(),
      };
      saveDb(db);
      return makeResponse(db.cashbook[idx], config);
    }
    if (method === 'DELETE') {
      db.cashbook = db.cashbook.filter((e) => e.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- PAYROLL (TÍNH LƯƠNG NHÂN VIÊN) ----------------
  if (path === '/payroll') {
    const now = new Date();
    const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const targetMonth = params.month || (body.month ? String(body.month) : defaultMonth);

    const syncStaffPayrollForMonth = (month: string, targetStore: string) => {
      let changed = false;
      const staffUsers = db.users.filter((u) => u.role !== 'OWNER' && u.active !== false);
      staffUsers.forEach((u) => {
        const existing = db.payroll.find(
          (r) => r.month === month && r.userId === u.id && r.storeId === targetStore,
        );
        if (!existing) {
          const isMgr = u.role === 'MANAGER';
          const salaryType: SalaryType = isMgr ? 'MONTHLY' : 'SHIFT';
          const baseRate = isMgr ? 8000000 : 250000;
          const workUnits = isMgr ? 26 : 0;
          const rec: LocalPayrollRecord = {
            id: genId('pay'),
            storeId: targetStore,
            month,
            userId: u.id,
            staffName: u.name,
            staffPhone: u.phone,
            staffRole: u.role,
            salaryType,
            baseRate,
            workUnits,
            bonus: 0,
            allowance: 0,
            advance: 0,
            penalty: 0,
            netSalary: calcPayrollNetSalary({
              salaryType,
              baseRate,
              workUnits,
              bonus: 0,
              allowance: 0,
              advance: 0,
              penalty: 0,
            }),
            status: 'PENDING',
            paidAt: null,
            paymentMethod: null,
            note: '',
            createdAt: new Date().toISOString(),
          };
          db.payroll.push(rec);
          changed = true;
        } else {
          // Keep staff name/phone/role synchronized with Users.tsx edits
          if (existing.staffName !== u.name || existing.staffPhone !== u.phone || existing.staffRole !== u.role) {
            existing.staffName = u.name;
            existing.staffPhone = u.phone;
            existing.staffRole = u.role;
            changed = true;
          }
        }
      });
      if (changed) saveDb(db);
    };

    if (method === 'GET') {
      syncStaffPayrollForMonth(targetMonth, activeStoreId);
      const list = db.payroll
        .filter((r) => r.month === targetMonth && (!activeStoreId || r.storeId === activeStoreId))
        .map((r) => ({ ...r, netSalary: calcPayrollNetSalary(r) }));

      const totalPayroll = list.reduce((s, r) => s + Number(r.netSalary || 0), 0);
      const paidRows = list.filter((r) => r.status === 'PAID');
      const paidTotal = paidRows.reduce((s, r) => s + Number(r.netSalary || 0), 0);
      const unpaidTotal = Math.max(0, totalPayroll - paidTotal);

      return makeResponse(
        {
          data: list,
          total: list.length,
          month: targetMonth,
          summary: {
            totalPayroll,
            paidTotal,
            unpaidTotal,
            paidCount: paidRows.length,
            unpaidCount: list.length - paidRows.length,
            staffCount: list.length,
          },
        },
        config,
      );
    }

    if (method === 'POST') {
      const userId = String(body.userId || '').trim();
      const targetUser = db.users.find((u) => u.id === userId);
      const month = String(body.month || defaultMonth);
      const recordStoreId = String(body.storeId || activeStoreId);
      const existing = userId
        ? db.payroll.find((r) => r.month === month && r.userId === userId && r.storeId === recordStoreId)
        : undefined;

      const rawType = String(body.salaryType || (targetUser?.role === 'MANAGER' ? 'MONTHLY' : 'SHIFT')).toUpperCase();
      const salaryType: SalaryType =
        rawType === 'DAY' || rawType === 'HOUR' || rawType === 'MONTHLY'
          ? rawType
          : rawType === 'FIXED'
            ? 'MONTHLY'
            : 'SHIFT';
      const baseRate = Math.max(0, Math.round(Number(body.baseRate ?? (salaryType === 'MONTHLY' ? 8000000 : 250000))));
      const workUnits = Math.max(0, Number(body.workUnits ?? 0));
      const bonus = Math.max(0, Math.round(Number(body.bonus ?? 0)));
      const allowance = Math.max(0, Math.round(Number(body.allowance ?? 0)));
      const advance = Math.max(0, Math.round(Number(body.advance ?? 0)));
      const penalty = Math.max(0, Math.round(Number(body.penalty ?? 0)));
      const netSalary = calcPayrollNetSalary({ salaryType, baseRate, workUnits, bonus, allowance, advance, penalty });

      if (existing) {
        Object.assign(existing, {
          salaryType,
          baseRate,
          workUnits,
          bonus,
          allowance,
          advance,
          penalty,
          netSalary,
          note: body.note !== undefined ? String(body.note).trim() : existing.note,
          updatedAt: new Date().toISOString(),
        });
        saveDb(db);
        return makeResponse(existing, config);
      }

      const rec: LocalPayrollRecord = {
        id: genId('pay'),
        storeId: recordStoreId,
        month,
        userId: targetUser?.id || userId || genId('staff'),
        staffName: String(body.staffName || targetUser?.name || 'Nhân viên'),
        staffPhone: body.staffPhone ? String(body.staffPhone) : targetUser?.phone,
        staffRole: (targetUser?.role || body.staffRole || 'CASHIER') as LocalPayrollRecord['staffRole'],
        salaryType,
        baseRate,
        workUnits,
        bonus,
        allowance,
        advance,
        penalty,
        netSalary,
        status: 'PENDING',
        paidAt: null,
        paymentMethod: null,
        note: body.note ? String(body.note).trim() : '',
        createdAt: new Date().toISOString(),
      };
      db.payroll.push(rec);
      saveDb(db);
      return makeResponse(rec, config, 201);
    }
  }

  const payrollPayMatch = path.match(/^\/payroll\/([^/]+)\/pay$/);
  if (payrollPayMatch && method === 'POST') {
    const rec = db.payroll.find((r) => r.id === payrollPayMatch[1]);
    if (!rec) makeLocalError('Không tìm thấy bảng lương nhân viên', 404, config);
    if (rec.status === 'PAID') {
      return makeResponse({ payroll: rec, alreadyPaid: true }, config);
    }

    const actor = resolveCurrentUser(db, config);
    const payMethod: CashbookPaymentMethod =
      String(body.paymentMethod || body.method || 'CASH').toUpperCase() === 'VIETQR' ? 'VIETQR' : 'CASH';
    rec.netSalary = calcPayrollNetSalary(rec);
    rec.status = 'PAID';
    rec.paidAt = new Date().toISOString();
    rec.paymentMethod = payMethod;
    if (body.note !== undefined && String(body.note).trim()) {
      rec.note = String(body.note).trim();
    }
    rec.updatedAt = rec.paidAt;

    const cashbookEntry: LocalCashbookEntry = {
      id: genId('cb'),
      storeId: rec.storeId,
      type: 'EXPENSE',
      category: 'Trả lương nhân viên',
      amount: rec.netSalary,
      paymentMethod: payMethod,
      personId: actor.id,
      personName: actor.name.replace(/\s*\(Chủ sở hữu\)$/, ''),
      note:
        body.note && String(body.note).trim()
          ? `Trả lương tháng ${rec.month} — ${rec.staffName}: ${String(body.note).trim()}`
          : `Trả lương tháng ${rec.month} cho ${rec.staffName}${rec.staffPhone ? ` (${rec.staffPhone})` : ''}`,
      referenceId: rec.id,
      createdAt: rec.paidAt,
    };
    db.cashbook.unshift(cashbookEntry);
    rec.cashbookEntryId = cashbookEntry.id;

    recordNotificationAndSync(db, rec.storeId, {
      title: `💸 Đã chi trả lương • ${rec.staffName}`,
      message: `Tháng ${rec.month}: ${money(rec.netSalary)} (${payMethod === 'VIETQR' ? 'Chuyển khoản VietQR' : 'Tiền mặt'}) — Đã ghi Sổ Thu Chi`,
      type: 'payment',
      category: 'staff',
      actorName: actor.name,
      amount: rec.netSalary,
      method: payMethod,
    });
    return makeResponse({ payroll: rec, cashbookEntry }, config);
  }

  const payrollIdMatch = path.match(/^\/payroll\/([^/]+)$/);
  if (payrollIdMatch) {
    const id = payrollIdMatch[1];
    if (method === 'PATCH' || method === 'PUT') {
      const rec = db.payroll.find((r) => r.id === id);
      if (!rec) makeLocalError('Không tìm thấy bảng lương nhân viên', 404, config);
      if (body.salaryType !== undefined) {
        const rawType = String(body.salaryType).toUpperCase();
        rec.salaryType =
          rawType === 'DAY' || rawType === 'HOUR' || rawType === 'MONTHLY'
            ? rawType
            : rawType === 'FIXED'
              ? 'MONTHLY'
              : 'SHIFT';
      }
      if (body.baseRate !== undefined) rec.baseRate = Math.max(0, Math.round(Number(body.baseRate || 0)));
      if (body.workUnits !== undefined) rec.workUnits = Math.max(0, Number(body.workUnits || 0));
      if (body.bonus !== undefined) rec.bonus = Math.max(0, Math.round(Number(body.bonus || 0)));
      if (body.allowance !== undefined) rec.allowance = Math.max(0, Math.round(Number(body.allowance || 0)));
      if (body.advance !== undefined) rec.advance = Math.max(0, Math.round(Number(body.advance || 0)));
      if (body.penalty !== undefined) rec.penalty = Math.max(0, Math.round(Number(body.penalty || 0)));
      if (body.note !== undefined) rec.note = String(body.note).trim();
      rec.netSalary = calcPayrollNetSalary(rec);
      rec.updatedAt = new Date().toISOString();
      saveDb(db);
      return makeResponse(rec, config);
    }
    if (method === 'DELETE') {
      db.payroll = db.payroll.filter((r) => r.id !== id);
      saveDb(db);
      return makeResponse({ ok: true }, config);
    }
  }

  // ---------------- SYNC ----------------
  if (path === '/sync/push' && method === 'POST') {
    const incoming = Array.isArray(body.orders) ? (body.orders as Record<string, unknown>[]) : [];
    const prodMap = new Map(db.products.map((p) => [p.id, p]));
    incoming.forEach((raw) => {
      const clientId = raw.clientId ? String(raw.clientId) : undefined;
      if (clientId && db.orders.some((o) => o.clientId === clientId)) return;
      const items = (Array.isArray(raw.items) ? raw.items : []).map((it: Record<string, unknown>) => {
        const pid = String(it.productId || '');
        const name = String(it.name || prodMap.get(pid)?.name || pid);
        return {
          id: genId('oi'),
          productId: pid,
          qty: Number(it.qty || 1),
          price: Number(it.price || 0),
          discount: Number(it.discount || 0),
          name,
          product: { name },
        };
      });
      const o: LocalOrder = {
        id: genId('ord'),
        clientId,
        code: makeOrderCode(),
        storeId: String(raw.storeId || activeStoreId),
        customerId: raw.customerId ? String(raw.customerId) : null,
        status: Number(raw.debt || 0) <= 0 ? 'PAID' : 'PENDING_PAYMENT',
        subtotal: Number(raw.subtotal || 0),
        discount: Number(raw.discount || 0),
        total: Number(raw.total || 0),
        paid: Number(raw.paid || 0),
        debt: Number(raw.debt || 0),
        tableName: raw.tableName ? String(raw.tableName) : 'Mang về',
        note: raw.note ? String(raw.note) : undefined,
        items,
        payments: (Array.isArray(raw.payments) ? raw.payments : []).map((p: Record<string, unknown>) => ({
          id: genId('pay'),
          method: String(p.method || 'CASH'),
          amount: Number(p.amount || 0),
          status: 'SUCCESS',
          createdAt: String(raw.createdAt || new Date().toISOString()),
        })),
        createdAt: String(raw.createdAt || new Date().toISOString()),
      };
      db.orders.unshift(o);
    });
    saveDb(db);
    return makeResponse({ synced: incoming.length }, config);
  }

  if (path === '/sync/realtime-state' && method === 'GET') {
    const moneySnap = computeStoreMoneySnapshot(db, activeStoreId);
    const notifs = db.notifications
      .filter((n) => !activeStoreId || !n.storeId || n.storeId === activeStoreId)
      .slice(0, 50);
    return makeResponse(
      {
        ...moneySnap,
        money: moneySnap,
        notifications: notifs,
        serverTime: new Date().toISOString(),
      },
      config,
    );
  }

  if (path === '/sync/pull' && method === 'GET') {
    return makeResponse(
      {
        stores: db.stores,
        categories: db.categories,
        products: db.products,
        customers: db.customers,
        promotions: db.promotions,
        bankAccounts: db.bankAccounts,
        tables: db.tables,
      },
      config,
    );
  }

  return makeResponse({ data: [], total: 0 }, config);
}
