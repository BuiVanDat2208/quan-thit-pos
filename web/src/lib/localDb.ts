import type { AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { isoDate, money } from './format';
import { broadcastLocalEvent } from './realtimeBus';

const STORAGE_KEY = 'quanthit-local-db-v4';
const LEGACY_V3_STORAGE_KEY = 'quanthit-local-db-v3';

export const DEFAULT_BANK_ACCOUNT = {
  id: 'bank-1',
  bankBin: '970422',
  bankName: 'MB Bank',
  accountNo: '6522082003',
  accountName: 'BUI VAN DAT',
  provider: 'SEPAY' as const,
  webhookSecret: 'demo-sepay-key',
  active: true,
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
  code?: string;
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
  productName?: string;
  total?: number;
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
  dailyPercent?: number;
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
  discountType?: 'AMOUNT' | 'PERCENT';
  discountPercent?: number;
  discount: number;
  surcharge?: number;
  surchargeNote?: string;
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
  active?: boolean;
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

function computeOrderDiscountLocal(
  subtotal: number,
  rawDiscount: unknown,
  discountType?: unknown,
  rawPercent?: unknown,
): { discountType: 'AMOUNT' | 'PERCENT'; discountPercent: number; discount: number } {
  const safeSub = Math.max(0, Math.round(Number(subtotal || 0)));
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

export function isOpenTakeaway(order: LocalOrder) {
  return (order.status === 'PENDING_PAYMENT' || order.status === 'DRAFT') &&
    (Number(order.total) > Number(order.paid || 0) || Number(order.total) === 0);
}

function applyDiscountUpdateLocal(order: LocalOrder, body: Record<string, unknown>): boolean {
  let changed = false;
  if (body.surcharge !== undefined) {
    order.surcharge = Math.max(0, Math.round(Number(body.surcharge || 0)));
    changed = true;
  }
  if (body.surchargeNote !== undefined) {
    order.surchargeNote = String(body.surchargeNote || '').trim() || undefined;
    changed = true;
  }
  const hasDiscount =
    body.discount !== undefined ||
    body.discountType !== undefined ||
    body.discountPercent !== undefined;
  if (!hasDiscount && !changed) {
    return false;
  }
  const subtotal = order.items.reduce((s, it) => {
    const modExtra = (it.modifiers || []).reduce((ms, m) => ms + Number(m.price || 0), 0);
    const lineUnit = Number(it.price || 0) + modExtra;
    return s + Math.round(Number(it.qty || 1) * lineUnit) - Number(it.discount || 0);
  }, 0);
  if (hasDiscount) {
    const nextMode =
      body.discountType !== undefined
        ? body.discountType
        : body.discountPercent !== undefined
          ? 'PERCENT'
          : order.discountType || 'AMOUNT';
    const resolved = computeOrderDiscountLocal(
      subtotal,
      body.discount !== undefined ? body.discount : order.discount,
      nextMode,
      body.discountPercent !== undefined ? body.discountPercent : order.discountPercent,
    );
    order.discountType = resolved.discountType;
    order.discountPercent = resolved.discountPercent;
    order.discount = resolved.discount;
  }
  order.subtotal = Math.max(0, Math.round(subtotal));
  order.surcharge = Math.max(0, Math.round(Number(order.surcharge || 0)));
  order.total = Math.max(0, order.subtotal - order.discount + order.surcharge);
  order.debt = Math.max(0, order.total - order.paid);
  return true;
}

function recalcOrder(order: LocalOrder) {
  const subtotal = order.items.reduce((s, it) => {
    const modExtra = (it.modifiers || []).reduce((ms, m) => ms + Number(m.price || 0), 0);
    const lineUnit = Number(it.price || 0) + modExtra;
    return s + Math.round(Number(it.qty || 1) * lineUnit) - Number(it.discount || 0);
  }, 0);
  order.subtotal = Math.max(0, Math.round(subtotal));
  if (order.discountType === 'PERCENT' && Number(order.discountPercent || 0) > 0) {
    const pct = Math.min(100, Math.max(0, Number(order.discountPercent || 0)));
    order.discountPercent = pct;
    order.discount = Math.min(order.subtotal, Math.round((order.subtotal * pct) / 100));
  } else {
    order.discount = Math.min(order.subtotal, Math.max(0, Math.round(order.discount || 0)));
  }
  order.surcharge = Math.max(0, Math.round(Number(order.surcharge || 0)));
  order.total = Math.max(0, order.subtotal - order.discount + order.surcharge);
  order.debt = Math.max(0, order.total - order.paid);
}

const OFFICIAL_CATEGORIES: LocalCategory[] = [
  { id: 'cat-1', name: 'Món nướng', sortOrder: 1 },
  { id: 'cat-3', name: 'Combo nướng', sortOrder: 2 },
  { id: 'cat-4', name: 'Đồ ăn kèm', sortOrder: 3 },
  { id: 'cat-2', name: 'Đồ uống', sortOrder: 4 },
];

const OFFICIAL_MENU_PRODUCTS: LocalProduct[] = [
  // 1. MÓN NƯỚNG (nhỏ / to)
  { id: 'prod-qt-mn01', sku: 'QT-MN01', barcode: '', name: 'Bò nhỏ', unit: 'Đĩa', price: 89000, cost: 45000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn02', sku: 'QT-MN02', barcode: '', name: 'Bò to', unit: 'Đĩa', price: 178000, cost: 90000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn03', sku: 'QT-MN03', barcode: '', name: 'Nầm nhỏ', unit: 'Đĩa', price: 79000, cost: 40000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn04', sku: 'QT-MN04', barcode: '', name: 'Nầm to', unit: 'Đĩa', price: 158000, cost: 80000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn05', sku: 'QT-MN05', barcode: '', name: 'Vai nhỏ', unit: 'Đĩa', price: 89000, cost: 45000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn06', sku: 'QT-MN06', barcode: '', name: 'Vai to', unit: 'Đĩa', price: 178000, cost: 90000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn07', sku: 'QT-MN07', barcode: '', name: 'Diềm nhỏ', unit: 'Đĩa', price: 79000, cost: 40000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn08', sku: 'QT-MN08', barcode: '', name: 'Diềm to', unit: 'Đĩa', price: 158000, cost: 80000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn09', sku: 'QT-MN09', barcode: '', name: 'Dẻ sườn nhỏ', unit: 'Đĩa', price: 79000, cost: 40000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn10', sku: 'QT-MN10', barcode: '', name: 'Dẻ sườn to', unit: 'Đĩa', price: 158000, cost: 80000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn11', sku: 'QT-MN11', barcode: '', name: 'U hoa nhỏ', unit: 'Đĩa', price: 99000, cost: 50000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn12', sku: 'QT-MN12', barcode: '', name: 'U hoa to', unit: 'Đĩa', price: 198000, cost: 100000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn13', sku: 'QT-MN13', barcode: '', name: 'Ba chỉ nhỏ', unit: 'Đĩa', price: 69000, cost: 34000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn14', sku: 'QT-MN14', barcode: '', name: 'Ba chỉ to', unit: 'Đĩa', price: 138000, cost: 68000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn15', sku: 'QT-MN15', barcode: '', name: 'Nọng nhỏ', unit: 'Đĩa', price: 69000, cost: 34000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn16', sku: 'QT-MN16', barcode: '', name: 'Nọng to', unit: 'Đĩa', price: 138000, cost: 68000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn17', sku: 'QT-MN17', barcode: '', name: 'Má heo nhỏ', unit: 'Đĩa', price: 69000, cost: 34000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn18', sku: 'QT-MN18', barcode: '', name: 'Má heo to', unit: 'Đĩa', price: 138000, cost: 68000, trackStock: false, categoryId: 'cat-1' },
  { id: 'prod-qt-mn19', sku: 'QT-MN19', barcode: '', name: 'Rau củ nướng', unit: 'Set', price: 20000, cost: 8000, trackStock: false, categoryId: 'cat-1' },
  // 2. COMBO NƯỚNG
  { id: 'prod-qt-cb01', sku: 'QT-CB01', barcode: '', name: 'Combo 2 người', unit: 'Combo', price: 299000, cost: 150000, trackStock: false, categoryId: 'cat-3' },
  { id: 'prod-qt-cb02', sku: 'QT-CB02', barcode: '', name: 'Combo 3-4 người', unit: 'Combo', price: 599000, cost: 300000, trackStock: false, categoryId: 'cat-3' },
  // 3. ĐỒ ĂN KÈM
  { id: 'prod-qt-ak01', sku: 'QT-AK01', barcode: '', name: 'Kim chi', unit: 'Đĩa', price: 20000, cost: 8000, trackStock: false, categoryId: 'cat-4' },
  { id: 'prod-qt-ak02', sku: 'QT-AK02', barcode: '', name: 'Bánh mì bơ', unit: 'Phần', price: 15000, cost: 6000, trackStock: false, categoryId: 'cat-4' },
  { id: 'prod-qt-ak03', sku: 'QT-AK03', barcode: '', name: 'Củ đậu / Dưa chuột', unit: 'Đĩa', price: 15000, cost: 6000, trackStock: false, categoryId: 'cat-4' },
  { id: 'prod-qt-ak04', sku: 'QT-AK04', barcode: '', name: 'Khoai tây', unit: 'Đĩa', price: 35000, cost: 14000, trackStock: false, categoryId: 'cat-4' },
  { id: 'prod-qt-ak05', sku: 'QT-AK05', barcode: '', name: 'Gà vòng chiên', unit: 'Đĩa', price: 50000, cost: 22000, trackStock: false, categoryId: 'cat-4' },
  // 4. ĐỒ UỐNG
  { id: 'prod-qt-du01', sku: 'QT-DU01', barcode: '', name: 'Sâm dứa ca', unit: 'Ca', price: 20000, cost: 6000, trackStock: false, categoryId: 'cat-2' },
  { id: 'prod-qt-du02', sku: 'QT-DU02', barcode: '', name: 'Sâm dứa cốc', unit: 'Cốc', price: 7000, cost: 2500, trackStock: false, categoryId: 'cat-2' },
  { id: 'prod-qt-du03', sku: 'QT-DU03', barcode: '', name: 'Coca', unit: 'Lon', price: 15000, cost: 8000, trackStock: false, categoryId: 'cat-2' },
  { id: 'prod-qt-du04', sku: 'QT-DU04', barcode: '', name: 'Nước cam', unit: 'Lon', price: 15000, cost: 8000, trackStock: false, categoryId: 'cat-2' },
  { id: 'prod-qt-du05', sku: 'QT-DU05', barcode: '', name: 'Nước lọc', unit: 'Chai', price: 10000, cost: 4000, trackStock: false, categoryId: 'cat-2' },
  { id: 'prod-qt-du06', sku: 'QT-DU06', barcode: '', name: 'Bia Sài Gòn', unit: 'Chai', price: 20000, cost: 12000, trackStock: false, categoryId: 'cat-2' },
];

function createDefaultEInvoiceConfig(): LocalEInvoiceConfig {
  return {
    provider: 'MOBIFONE',
    taxCode: '',
    companyName: 'Quán Thịt',
    companyAddress: '',
    symbol: '1C26TQT',
    templateNo: '1',
    username: '',
    signatureType: 'HSM_CLOUD',
    autoIssue: false,
    connected: false,
  };
}

function createCleanDb(preservedOwnerPassword?: string, preservedOwner?: Partial<LocalUser>): LocalDbSchema {
  const stores: LocalStore[] = [
    {
      id: 'store-1',
      code: 'QT01',
      name: 'Quán Thịt',
      address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà',
      phone: '0342236598',
    },
  ];

  const owner: LocalUser = {
    id: 'user-1',
    name: preservedOwner?.name || 'Bùi Văn Đạt (Chủ quán)',
    email: preservedOwner?.email || 'admin@demo.vn',
    phone: preservedOwner?.phone || '0901234567',
    password: preservedOwnerPassword || preservedOwner?.password || '123456',
    role: 'OWNER',
    storeIds: ['store-1'],
    tenantId: preservedOwner?.tenantId || 'tenant-quanthit',
    active: true,
  };

  const categories: LocalCategory[] = OFFICIAL_CATEGORIES.map((c) => ({ ...c }));

  return {
    version: 5,
    stores,
    users: [owner],
    categories,
    products: OFFICIAL_MENU_PRODUCTS.map((p) => ({ ...p })),
    inventory: [],
    customers: [],
    suppliers: [],
    promotions: [],
    tables: [],
    orders: [],
    purchaseOrders: [],
    shifts: [],
    debtTransactions: [],
    bankAccounts: [{ ...DEFAULT_BANK_ACCOUNT }],
    einvoiceConfig: createDefaultEInvoiceConfig(),
    einvoices: [],
    notifications: [],
    cashbook: [],
    payroll: [],
  };
}

export function mergeDefaults(existingDb: unknown): LocalDbSchema {
  const defaults = createCleanDb();
  if (!existingDb || typeof existingDb !== 'object') {
    return defaults;
  }

  const raw = existingDb as Partial<LocalDbSchema> & {
    payrolls?: LocalPayrollRecord[];
    debts?: LocalDebtTx[];
  };

  const stores =
    Array.isArray(raw.stores) && raw.stores.length > 0 ? raw.stores : defaults.stores;

  const bankAccounts =
    Array.isArray(raw.bankAccounts) && raw.bankAccounts.length > 0
      ? raw.bankAccounts
      : defaults.bankAccounts;

  let users: LocalUser[];
  if (Array.isArray(raw.users) && raw.users.length > 0) {
    users = raw.users.map((u) => ({
      ...u,
      password: u.password || '123456',
      storeIds: Array.isArray(u.storeIds) && u.storeIds.length > 0 ? u.storeIds : [stores[0].id],
      tenantId: u.tenantId || 'tenant-quanthit',
      active: u.active !== false,
    }));
    if (!users.some((u) => u.role === 'OWNER')) {
      users = [defaults.users[0], ...users];
    }
  } else {
    users = defaults.users;
  }

  const payroll = Array.isArray(raw.payroll)
    ? raw.payroll
    : Array.isArray(raw.payrolls)
      ? raw.payrolls
      : [];

  const debtTransactions = Array.isArray(raw.debtTransactions)
    ? raw.debtTransactions
    : Array.isArray(raw.debts)
      ? raw.debts
      : [];

  const einvoiceConfig: LocalEInvoiceConfig = {
    ...defaults.einvoiceConfig,
    ...(raw.einvoiceConfig && typeof raw.einvoiceConfig === 'object' ? raw.einvoiceConfig : {}),
  };

  return {
    ...defaults,
    ...raw,
    version: Math.max(defaults.version, Number(raw.version || 0)),
    stores,
    users,
    categories: Array.isArray(raw.categories) ? raw.categories : defaults.categories,
    products: Array.isArray(raw.products) ? raw.products : [],
    inventory: Array.isArray(raw.inventory) ? raw.inventory : [],
    customers: Array.isArray(raw.customers) ? raw.customers : [],
    suppliers: Array.isArray(raw.suppliers) ? raw.suppliers : [],
    promotions: Array.isArray(raw.promotions) ? raw.promotions : [],
    tables: Array.isArray(raw.tables) ? raw.tables : [],
    orders: Array.isArray(raw.orders) ? raw.orders : [],
    purchaseOrders: Array.isArray(raw.purchaseOrders) ? raw.purchaseOrders : [],
    shifts: Array.isArray(raw.shifts) ? raw.shifts : [],
    debtTransactions,
    bankAccounts,
    einvoiceConfig,
    einvoices: Array.isArray(raw.einvoices) ? raw.einvoices : [],
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    cashbook: Array.isArray(raw.cashbook) ? raw.cashbook : [],
    payroll,
  };
}

function loadDb(): LocalDbSchema {
  // Never fall back to a new store when an existing snapshot cannot be read.
  const current = localStorage.getItem(STORAGE_KEY);
  const raw = current ?? localStorage.getItem(LEGACY_V3_STORAGE_KEY);
  if (raw === null) {
    const clean = createCleanDb();
    saveDb(clean);
    return clean;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !Array.isArray(parsed.orders) || !Array.isArray(parsed.products) ||
        !Array.isArray(parsed.users) || !parsed.users.length) throw new Error();
    const defaults = createCleanDb();
    for (const [key, value] of Object.entries(defaults)) {
      if (Array.isArray(value) && key in parsed && !Array.isArray(parsed[key])) throw new Error();
    }
    if (!Number.isInteger(Number(parsed.version ?? 0)) ||
        Number(parsed.version ?? 0) > defaults.version) throw new Error();
  } catch {
    throw new Error('Không đọc được dữ liệu POS. Đã dừng ghi để giữ bản gốc. Không xóa dữ liệu trình duyệt.');
  }
  const merged = mergeDefaults(parsed);
  if (current === null || Number(parsed.version ?? 0) < merged.version) {
    // Legacy data stays under its original key. Keep the exact pre-upgrade bytes.
    if (current !== null) {
      const backup = STORAGE_KEY + '-before-v' + merged.version;
      if (localStorage.getItem(backup) === null) localStorage.setItem(backup, current);
    }
    saveDb(merged);
  }
  return merged;
}

function mergeCollectionByKeys<T extends object>(
  existing: T[],
  incoming: unknown,
  getKeys: (item: T) => string[],
  mergeMatched?: (cur: T, inc: T) => T,
): { items: T[]; added: number; kept: number } {
  const result: T[] = [...existing];
  const keyToIdx = new Map<string, number>();

  const registerKeys = (item: T, idx: number) => {
    for (const k of getKeys(item)) {
      if (k && !keyToIdx.has(k)) {
        keyToIdx.set(k, idx);
      }
    }
  };

  result.forEach((item, idx) => registerKeys(item, idx));

  let added = 0;
  let kept = existing.length;

  if (!Array.isArray(incoming)) {
    return { items: result, added, kept };
  }

  for (const rawItem of incoming) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const inc = rawItem as T;
    const keys = getKeys(inc).filter(Boolean);
    let matchedIdx = -1;
    for (const k of keys) {
      const idx = keyToIdx.get(k);
      if (idx !== undefined) {
        matchedIdx = idx;
        break;
      }
    }

    if (matchedIdx >= 0) {
      if (mergeMatched) {
        result[matchedIdx] = mergeMatched(result[matchedIdx], inc);
      } else {
        // Non-destructive: preserve all existing defined fields and fill missing fields from incoming
        const cur = result[matchedIdx] as Record<string, unknown>;
        const incRec = inc as Record<string, unknown>;
        const mergedItem: Record<string, unknown> = { ...cur };
        for (const [k, v] of Object.entries(incRec)) {
          if (mergedItem[k] === undefined && v !== undefined) {
            mergedItem[k] = v;
          }
        }
        result[matchedIdx] = mergedItem as T;
      }
      registerKeys(result[matchedIdx], matchedIdx);
    } else {
      const nextIdx = result.length;
      result.push(inc);
      registerKeys(inc, nextIdx);
      added += 1;
    }
  }

  return { items: result, added, kept };
}

function computeLocalDataScore(db: LocalDbSchema): number {
  return (
    Math.max(0, db.users.length - 1) +
    db.products.length +
    db.tables.length +
    db.orders.length +
    db.cashbook.length +
    db.payroll.length +
    db.customers.length
  );
}

function saveDb(db: LocalDbSchema): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    throw new Error('Không lưu được dữ liệu POS. Kiểm tra dung lượng thiết bị và đơn hàng trước khi thử lại.');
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
      ? db.users.find((u) => u.role === 'CASHIER') || db.users.find((u) => u.role === 'OWNER')
      : db.users.find((u) => u.role === 'OWNER') || db.users[0];
  const user: Omit<LocalUser, 'password'> = found
    ? sanitizeUser(found)
    : {
        id: 'user-1',
        name: 'Bùi Văn Đạt (Chủ quán)',
        email: 'admin@demo.vn',
        phone: '0901234567',
        role: 'OWNER',
        storeIds: storeIds.length ? storeIds : ['store-1'],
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

  // ---------------- HEALTH ----------------
  if (path === '/health' && method === 'GET') {
    return makeResponse(
      {
        status: 'ok',
        brand: 'Quan Thit',
        mode: 'offline-local',
        storageMode: 'local-browser',
        timestamp: new Date().toISOString(),
      },
      config,
    );
  }

  // ---------------- ADMIN / BACKUP & RESTORE (NON-DESTRUCTIVE MERGE) ----------------
  if (path === '/admin/backup' && method === 'GET') {
    const actor = resolveCurrentUser(db, config);
    if (actor.role !== 'OWNER') {
      makeLocalError('Chỉ Chủ sở hữu mới có quyền sao lưu dữ liệu', 403, config);
    }
    const now = new Date().toISOString();
    const dataScore = computeLocalDataScore(db);
    return makeResponse(
      {
        version: db.version,
        exportedAt: now,
        savedAt: now,
        dataScore,
        stores: db.stores,
        users: db.users,
        categories: db.categories,
        products: db.products,
        inventory: db.inventory,
        customers: db.customers,
        suppliers: db.suppliers,
        promotions: db.promotions,
        tables: db.tables,
        orders: db.orders,
        purchaseOrders: db.purchaseOrders,
        shifts: db.shifts,
        debtTransactions: db.debtTransactions,
        debts: db.debtTransactions,
        bankAccounts: db.bankAccounts,
        einvoiceConfig: db.einvoiceConfig,
        einvoices: db.einvoices,
        notifications: db.notifications,
        cashbook: db.cashbook,
        payrolls: db.payroll,
        payroll: db.payroll,
      },
      config,
    );
  }

  if (path === '/admin/restore' && method === 'POST') {
    const actor = resolveCurrentUser(db, config);
    if (actor.role !== 'OWNER') {
      makeLocalError('Chỉ Chủ sở hữu mới có quyền khôi phục dữ liệu', 403, config);
    }
    const rawSnap =
      body.snapshot && typeof body.snapshot === 'object'
        ? (body.snapshot as Record<string, unknown>)
        : (body as Record<string, unknown>);

    if (!rawSnap || typeof rawSnap !== 'object') {
      makeLocalError('Dữ liệu sao lưu không hợp lệ', 400, config);
    }

    const storesRes = mergeCollectionByKeys<LocalStore>(db.stores, rawSnap.stores, (s) => [
      s.id ? `id:${s.id}` : '',
      s.code ? `code:${String(s.code).trim().toLowerCase()}` : '',
    ]);
    db.stores = storesRes.items;

    const usersRes = mergeCollectionByKeys<LocalUser>(
      db.users,
      rawSnap.users,
      (u) => [
        u.id ? `id:${u.id}` : '',
        normalizePhone(u.phone) ? `phone:${normalizePhone(u.phone)}` : '',
        u.email ? `email:${String(u.email).trim().toLowerCase()}` : '',
        u.role === 'OWNER' ? 'role:OWNER' : '',
      ],
      (cur, inc) => {
        // For OWNER on a freshly initialized DB (default password 123456), adopt incoming owner credentials cleanly
        if (cur.role === 'OWNER' && inc.role === 'OWNER') {
          const curIsDefaultPw = !cur.password || cur.password === '123456';
          return {
            ...cur,
            name: inc.name || cur.name,
            phone: inc.phone || cur.phone,
            email: inc.email || cur.email,
            password: curIsDefaultPw && inc.password ? inc.password : cur.password || inc.password || '123456',
          };
        }
        return {
          ...inc,
          ...cur,
          password: cur.password || inc.password || '123456',
        };
      },
    );
    db.users = usersRes.items;

    const categoriesRes = mergeCollectionByKeys<LocalCategory>(db.categories, rawSnap.categories, (c) => [
      c.id ? `id:${c.id}` : '',
      c.name ? `name:${String(c.name).trim().toLowerCase()}` : '',
    ]);
    db.categories = categoriesRes.items;

    const productsRes = mergeCollectionByKeys<LocalProduct>(db.products, rawSnap.products, (p) => [
      p.id ? `id:${p.id}` : '',
      p.sku ? `code:${String(p.sku).trim().toLowerCase()}` : '',
      p.barcode ? `barcode:${String(p.barcode).trim().toLowerCase()}` : '',
    ]);
    db.products = productsRes.items;

    const inventoryRes = mergeCollectionByKeys<LocalInventory>(db.inventory, rawSnap.inventory, (inv) => [
      inv.id ? `id:${inv.id}` : '',
      inv.storeId && inv.productId ? `sp:${inv.storeId}:${inv.productId}` : '',
    ]);
    db.inventory = inventoryRes.items;

    const customersRes = mergeCollectionByKeys<LocalCustomer>(db.customers, rawSnap.customers, (c) => [
      c.id ? `id:${c.id}` : '',
      normalizePhone(c.phone) ? `phone:${normalizePhone(c.phone)}` : '',
    ]);
    db.customers = customersRes.items;

    const suppliersRes = mergeCollectionByKeys<LocalSupplier>(db.suppliers, rawSnap.suppliers, (s) => [
      s.id ? `id:${s.id}` : '',
      normalizePhone(s.phone) ? `phone:${normalizePhone(s.phone)}` : '',
    ]);
    db.suppliers = suppliersRes.items;

    const promotionsRes = mergeCollectionByKeys<LocalPromotion>(db.promotions, rawSnap.promotions, (p) => [
      p.id ? `id:${p.id}` : '',
      p.code ? `code:${String(p.code).trim().toLowerCase()}` : '',
    ]);
    db.promotions = promotionsRes.items;

    const tablesRes = mergeCollectionByKeys<LocalDiningTable>(db.tables, rawSnap.tables, (t) => [
      t.id ? `id:${t.id}` : '',
      t.name ? `table:${t.storeId || activeStoreId}:${String(t.name).trim().toLowerCase()}` : '',
    ]);
    db.tables = tablesRes.items;

    const ordersRes = mergeCollectionByKeys<LocalOrder>(db.orders, rawSnap.orders, (o) => [
      o.id ? `id:${o.id}` : '',
      o.code ? `code:${String(o.code).trim().toLowerCase()}` : '',
      o.clientId ? `client:${o.clientId}` : '',
    ]);
    db.orders = ordersRes.items;

    const poRes = mergeCollectionByKeys<LocalPurchaseOrder>(
      db.purchaseOrders,
      rawSnap.purchaseOrders,
      (po) => [
        po.id ? `id:${po.id}` : '',
        po.code ? `code:${String(po.code).trim().toLowerCase()}` : '',
      ],
    );
    db.purchaseOrders = poRes.items;

    const shiftsRes = mergeCollectionByKeys<LocalShift>(db.shifts, rawSnap.shifts, (sh) => [
      sh.id ? `id:${sh.id}` : '',
    ]);
    db.shifts = shiftsRes.items;

    const incomingDebts = Array.isArray(rawSnap.debtTransactions)
      ? rawSnap.debtTransactions
      : Array.isArray(rawSnap.debts)
        ? rawSnap.debts
        : [];
    const debtsRes = mergeCollectionByKeys<LocalDebtTx>(db.debtTransactions, incomingDebts, (d) => [
      d.id ? `id:${d.id}` : '',
    ]);
    db.debtTransactions = debtsRes.items;

    const bankRes = mergeCollectionByKeys<LocalBankAccount>(
      db.bankAccounts,
      rawSnap.bankAccounts,
      (b) => [
        b.id ? `id:${b.id}` : '',
        b.bankBin && b.accountNo ? `bank:${b.bankBin}:${String(b.accountNo).trim()}` : '',
      ],
    );
    db.bankAccounts = bankRes.items;

    const einvoicesRes = mergeCollectionByKeys<LocalEInvoice>(db.einvoices, rawSnap.einvoices, (e) => [
      e.id ? `id:${e.id}` : '',
      e.cqtCode ? `code:${String(e.cqtCode).trim().toLowerCase()}` : '',
    ]);
    db.einvoices = einvoicesRes.items;

    if (rawSnap.einvoiceConfig && typeof rawSnap.einvoiceConfig === 'object') {
      const incCfg = rawSnap.einvoiceConfig as Partial<LocalEInvoiceConfig>;
      db.einvoiceConfig = {
        ...db.einvoiceConfig,
        ...(db.einvoiceConfig.connected ? {} : incCfg),
        taxCode: db.einvoiceConfig.taxCode || incCfg.taxCode || '',
        companyName: db.einvoiceConfig.companyName || incCfg.companyName || 'Quán Thịt',
        companyAddress: db.einvoiceConfig.companyAddress || incCfg.companyAddress || '',
      };
    }

    const notifRes = mergeCollectionByKeys<LocalNotification>(
      db.notifications,
      rawSnap.notifications,
      (n) => [n.id ? `id:${n.id}` : ''],
    );
    db.notifications = notifRes.items.slice(0, 100);

    const cashbookRes = mergeCollectionByKeys<LocalCashbookEntry>(db.cashbook, rawSnap.cashbook, (c) => [
      c.id ? `id:${c.id}` : '',
    ]);
    db.cashbook = cashbookRes.items;

    const incomingPayroll = Array.isArray(rawSnap.payrolls)
      ? rawSnap.payrolls
      : Array.isArray(rawSnap.payroll)
        ? rawSnap.payroll
        : [];
    const payrollRes = mergeCollectionByKeys<LocalPayrollRecord>(db.payroll, incomingPayroll, (p) => [
      p.id ? `id:${p.id}` : '',
      p.storeId && p.month && p.userId ? `pmu:${p.storeId}:${p.month}:${p.userId}` : '',
    ]);
    db.payroll = payrollRes.items;

    saveDb(db);

    const moneySnap = computeStoreMoneySnapshot(db, activeStoreId);
    broadcastLocalEvent('sync.money', { ...moneySnap, at: moneySnap.updatedAt });
    broadcastLocalEvent('order.updated', { storeId: activeStoreId, at: moneySnap.updatedAt });
    broadcastLocalEvent('table.updated', { storeId: activeStoreId, at: moneySnap.updatedAt });

    const addedTotal =
      storesRes.added +
      usersRes.added +
      categoriesRes.added +
      productsRes.added +
      inventoryRes.added +
      customersRes.added +
      suppliersRes.added +
      promotionsRes.added +
      tablesRes.added +
      ordersRes.added +
      poRes.added +
      shiftsRes.added +
      debtsRes.added +
      bankRes.added +
      einvoicesRes.added +
      cashbookRes.added +
      payrollRes.added;

    return makeResponse(
      {
        ok: true,
        mode: 'merge',
        added: addedTotal,
        dataScore: computeLocalDataScore(db),
        message: `Đã khôi phục & gộp dữ liệu thành công (thêm mới ${addedTotal} mục, giữ nguyên toàn bộ dữ liệu cũ)`,
      },
      config,
    );
  }

  // ---------------- ADMIN / FACTORY RESET ----------------
  if (path === '/admin/reset-data' && method === 'POST') {
    const actor = resolveCurrentUser(db, config);
    if (actor.role !== 'OWNER') {
      makeLocalError('Chỉ Chủ sở hữu mới có quyền xóa toàn bộ dữ liệu', 403, config);
    }
    const owner = db.users.find((u) => u.role === 'OWNER' && u.active !== false);
    if (!owner) {
      makeLocalError('Không tìm thấy tài khoản Chủ sở hữu', 404, config);
    }
    const password = String(body.password || '');
    if (!password) {
      makeLocalError('Vui lòng nhập mật khẩu riêng của Chủ sở hữu', 400, config);
    }
    const storedPassword = owner.password ?? '123456';
    if (password !== storedPassword) {
      makeLocalError('Mật khẩu Chủ sở hữu không chính xác!', 401, config);
    }

    const cleanDb = createCleanDb(storedPassword, owner);
    saveDb(cleanDb);
    try {
      localStorage.removeItem('mseller-notifications');
      localStorage.removeItem('quanthit-notifications');
      localStorage.removeItem(LEGACY_V3_STORAGE_KEY);
    } catch {
      /* ignore */
    }

    const moneySnap = computeStoreMoneySnapshot(cleanDb, cleanDb.stores[0].id);
    broadcastLocalEvent('sync.money', {
      ...moneySnap,
      at: moneySnap.updatedAt,
    });

    const cleanOwner = cleanDb.users[0];
    return makeResponse(
      {
        ok: true,
        message: 'Đã xóa toàn bộ dữ liệu — chỉ giữ lại tài khoản Chủ sở hữu',
        user: sanitizeUser(cleanOwner),
        stores: cleanDb.stores,
      },
      config,
    );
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
      if (body.role !== undefined && current.role !== 'OWNER') {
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
      return isOpenTakeaway(o);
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
        discountType: String(body.discountType || '').toUpperCase() === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
        discountPercent: body.discountPercent !== undefined ? Math.min(100, Math.max(0, Number(body.discountPercent || 0))) : 0,
        discount: Math.round(Number(body.discount || 0)),
        surcharge: Math.max(0, Math.round(Number(body.surcharge || 0))),
        surchargeNote: body.surchargeNote ? String(body.surchargeNote).trim() : undefined,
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
    if (order?.orderType === 'TAKEAWAY' && !isOpenTakeaway(order)) {
      return makeLocalError('Đơn mang về đã đóng', 409, config);
    }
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
    if (!order) return makeLocalError('Không tìm thấy đơn hàng', 404, config);
    if (order.orderType === 'TAKEAWAY' && !isOpenTakeaway(order)) {
      return makeLocalError('Đơn mang về đã đóng', 409, config);
    }
    order.paid = Number(order.paid || 0);
    const changed = applyDiscountUpdateLocal(order, body);
    const amount = Math.max(0, order.total - order.paid);
    if (!amount || (body.amount != null && Number(body.amount) !== amount)) {
      return makeLocalError('Số tiền VietQR không hợp lệ. Vui lòng tải lại đơn.', 409, config);
    }
    if (changed) {
      saveDb(db);
    }
    const bank = db.bankAccounts.find((b) => b.isDefault) || db.bankAccounts[0] || DEFAULT_BANK_ACCOUNT;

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
    if (!order) return makeLocalError('Không tìm thấy đơn hàng', 404, config);
    if (order.orderType === 'TAKEAWAY' && !isOpenTakeaway(order)) {
      return makeLocalError('Đơn mang về đã đóng', 409, config);
    }
    order.paid = Number(order.paid || 0);
    applyDiscountUpdateLocal(order, body);
    const payMethod = String(body.method || 'CASH');
    const amount = Math.max(0, Math.round(Number(body.amount ?? Math.max(0, order.total - order.paid))));
    if (order.orderType === 'TAKEAWAY' && amount !== order.total - order.paid) {
      return makeLocalError('Số tiền không khớp. Vui lòng tải lại đơn mang về.', 409, config);
    }
    if (payMethod === 'DEBT') {
      order.status = 'PAID';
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

  const orderCancelMatch = path.match(/^\/orders\/([^/]+)\/cancel$/);
  if (orderCancelMatch && method === 'POST') {
    const order = db.orders.find((o) => o.id === orderCancelMatch[1]);
    if (order && (order.status === 'PAID' || order.status === 'REFUNDED' || Number(order.paid)>0)) throw new Error('Đơn đã thu tiền');
    if (order && order.status !== 'CANCELLED') {
      order.status = 'CANCELLED';
      releaseTableForOrder(db, order.id);
      order.items.forEach((it) => adjustStock(db, order.storeId, it.productId, it.qty));
      saveDb(db);
      broadcastLocalEvent('table.updated', { storeId: order.storeId, orderId: order.id, tableName: order.tableName });
    }
    return makeResponse(order || { ok: true }, config);
  }

  if (method === 'POST' && /^\/orders\/[^/]+\/refund$/.test(path)) {
    throw new Error('Đã tắt hoàn tiền đơn hàng.');
  }

  const orderGetMatch = path.match(/^\/orders\/([^/]+)$/);
  if (orderGetMatch && method === 'GET') {
    const order = db.orders.find((o) => o.id === orderGetMatch[1]);
    return makeResponse(order || null, config);
  }
  if (orderGetMatch && (method === 'PATCH' || method === 'PUT')) {
    const order = db.orders.find((o) => o.id === orderGetMatch[1]);
    if (!order) return makeResponse({ message: 'Không tìm thấy đơn hàng' }, config, 404);
    if (Array.isArray(body.items)) {
      if (body.items.length === 0) {
        order.items = [];
        order.status = 'CANCELLED';
        recalcOrder(order);
        if (order.tableId) {
          const tbl = db.tables.find((t) => t.id === order.tableId);
          if (tbl && tbl.activeOrderId === order.id) {
            tbl.activeOrderId = null;
          }
        }
        saveDb(db);
        return makeResponse(order, config);
      }
      order.items = (body.items as Array<Record<string, unknown>>).map((raw, idx) => {
        const qty = Math.max(1, Number(raw.qty || 1));
        const price = Math.max(0, Number(raw.price || 0));
        const mods = Array.isArray(raw.modifiers)
          ? (raw.modifiers as Array<{ name: string; price: number }>)
          : [];
        const modExtra = mods.reduce((s, m) => s + Number(m.price || 0), 0);
        const discount = Math.max(0, Number(raw.discount || 0));
        const itemName = String(raw.productName || raw.name || 'Món ăn');
        return {
          id: String(raw.id || `oi-${Date.now()}-${idx}`),
          productId: String(raw.productId || ''),
          name: itemName,
          productName: itemName,
          qty,
          price,
          discount,
          total: Math.max(0, Math.round(qty * (price + modExtra) - discount)),
          note: raw.note ? String(raw.note) : undefined,
          modifiers: mods,
          sentToKitchen: Boolean(raw.sentToKitchen),
        };
      });
    }
    applyDiscountUpdateLocal(order, body);
    if (body.note !== undefined) order.note = String(body.note);
    if (body.recipientName !== undefined) order.recipientName = String(body.recipientName || '').trim() || undefined;
    if (body.recipientPhone !== undefined) order.recipientPhone = String(body.recipientPhone || '').trim() || undefined;
    if (body.pickupNote !== undefined) order.pickupNote = String(body.pickupNote || '').trim() || undefined;
    if (body.packagingNote !== undefined) order.packagingNote = String(body.packagingNote || '').trim() || undefined;
    recalcOrder(order);
    saveDb(db);
    return makeResponse(order, config);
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
      const d = isoDate(new Date(o.createdAt));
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
