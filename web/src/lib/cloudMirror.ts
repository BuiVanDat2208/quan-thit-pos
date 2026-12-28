import { api } from './api';
import { useAuth } from '../store/auth';
import { toast } from '../components/Toast';

export const CLOUD_MIRROR_STORAGE_KEY = 'quanthit-owner-cloud-mirror-v1';
export const CLOUD_MIRROR_UPDATED_EVENT = 'quanthit-cloud-mirror-updated';

export interface CloudMirrorSnapshot {
  users: unknown[];
  products: unknown[];
  categories: unknown[];
  tables: unknown[];
  orders: unknown[];
  customers: unknown[];
  suppliers: unknown[];
  cashbook: unknown[];
  payrolls: unknown[];
  shifts: unknown[];
  bankAccounts: unknown[];
  einvoices: unknown[];
  einvoiceConfig: Record<string, unknown> | null;
  stores?: unknown[];
  inventory?: unknown[];
  promotions?: unknown[];
  purchaseOrders?: unknown[];
  debts?: unknown[];
  debtTransactions?: unknown[];
  areas?: unknown[];
  kitchenTickets?: unknown[];
  notifications?: unknown[];
  tenant?: Record<string, unknown> | null;
  savedAt: string;
  dataScore: number;
  [key: string]: unknown;
}

export interface CloudMirrorMeta {
  savedAt: string | null;
  dataScore: number;
  counts: {
    users: number;
    products: number;
    tables: number;
    orders: number;
    cashbook: number;
    payrolls: number;
    customers: number;
  };
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

export function computeDataScore(snap: Record<string, unknown> | null | undefined): number {
  if (!snap || typeof snap !== 'object') return 0;
  const usersLen = asArray(snap.users).length;
  const productsLen = asArray(snap.products).length;
  const tablesLen = asArray(snap.tables).length;
  const ordersLen = asArray(snap.orders).length;
  const cashbookLen = asArray(snap.cashbook).length;
  const payrollsLen = asArray(snap.payrolls ?? snap.payroll).length;
  const customersLen = asArray(snap.customers).length;
  return (
    Math.max(0, usersLen - 1) +
    productsLen +
    tablesLen +
    ordersLen +
    cashbookLen +
    payrollsLen +
    customersLen
  );
}

export function normalizeBackupSnapshot(raw: unknown): CloudMirrorSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner =
    obj.snapshot && typeof obj.snapshot === 'object'
      ? (obj.snapshot as Record<string, unknown>)
      : obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, unknown>)
        : obj;

  const payrolls = asArray(inner.payrolls ?? inner.payroll);
  const einvoiceConfig =
    inner.einvoiceConfig && typeof inner.einvoiceConfig === 'object'
      ? (inner.einvoiceConfig as Record<string, unknown>)
      : null;

  const normalized: CloudMirrorSnapshot = {
    ...inner,
    users: asArray(inner.users),
    products: asArray(inner.products),
    categories: asArray(inner.categories),
    tables: asArray(inner.tables),
    orders: asArray(inner.orders),
    customers: asArray(inner.customers),
    suppliers: asArray(inner.suppliers),
    cashbook: asArray(inner.cashbook),
    payrolls,
    shifts: asArray(inner.shifts),
    bankAccounts: asArray(inner.bankAccounts),
    einvoices: asArray(inner.einvoices),
    einvoiceConfig,
    savedAt: typeof inner.savedAt === 'string' ? inner.savedAt : new Date().toISOString(),
    dataScore: 0,
  };
  normalized.dataScore = computeDataScore(normalized);
  return normalized;
}

function notifyMirrorUpdated(snapshot: CloudMirrorSnapshot | null) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(CLOUD_MIRROR_UPDATED_EVENT, { detail: snapshot }));
  } catch {
    /* ignore */
  }
}

export function loadCloudMirror(): CloudMirrorSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CLOUD_MIRROR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeBackupSnapshot(parsed);
  } catch {
    return null;
  }
}

export function getCloudMirrorMeta(): CloudMirrorMeta {
  const snap = loadCloudMirror();
  if (!snap) {
    return {
      savedAt: null,
      dataScore: 0,
      counts: {
        users: 0,
        products: 0,
        tables: 0,
        orders: 0,
        cashbook: 0,
        payrolls: 0,
        customers: 0,
      },
    };
  }
  return {
    savedAt: snap.savedAt || null,
    dataScore: computeDataScore(snap),
    counts: {
      users: snap.users.length,
      products: snap.products.length,
      tables: snap.tables.length,
      orders: snap.orders.length,
      cashbook: snap.cashbook.length,
      payrolls: snap.payrolls.length,
      customers: snap.customers.length,
    },
  };
}

let saveInFlight: Promise<CloudMirrorSnapshot | null> | null = null;

/**
 * Fetches GET /api/v1/admin/backup when logged in as OWNER in Online mode
 * and saves full snapshot into localStorage ONLY IF dataScore > 0.
 * Never lets an empty restarted container overwrite a rich saved mirror!
 */
export async function saveCloudMirror(): Promise<CloudMirrorSnapshot | null> {
  const { user, accessToken, standaloneMode } = useAuth.getState();
  if (!accessToken || standaloneMode || user?.role !== 'OWNER') return null;

  if (saveInFlight) return saveInFlight;

  saveInFlight = (async () => {
    try {
      const res = await api.get('/admin/backup');
      if (res.data?.storageMode === 'postgresql') return null;
      const snap = normalizeBackupSnapshot(res.data);
      if (!snap) return null;

      const score = computeDataScore(snap);
      if (score <= 0) {
        // Guard: NEVER overwrite an existing rich mirror with an empty container snapshot
        return null;
      }

      const toStore: CloudMirrorSnapshot = {
        ...snap,
        savedAt: new Date().toISOString(),
        dataScore: score,
      };
      window.localStorage.setItem(CLOUD_MIRROR_STORAGE_KEY, JSON.stringify(toStore));
      notifyMirrorUpdated(toStore);
      return toStore;
    } catch {
      return null;
    } finally {
      saveInFlight = null;
    }
  })();

  return saveInFlight;
}

let restoreInFlight: Promise<{ restored: boolean; dataScore: number }> | null = null;

/**
 * When OWNER connects Online and server backup has dataScore === 0 (container restarted/wiped),
 * while localStorage has a saved mirror with dataScore > 0, automatically merges & restores
 * all old data back to the server!
 */
export async function tryAutoRestoreCloudMirror(): Promise<{ restored: boolean; dataScore: number }> {
  const { user, accessToken, standaloneMode } = useAuth.getState();
  if (!accessToken || standaloneMode || user?.role !== 'OWNER') {
    return { restored: false, dataScore: 0 };
  }

  const savedMirror = loadCloudMirror();
  const mirrorScore = savedMirror ? computeDataScore(savedMirror) : 0;
  if (!savedMirror || mirrorScore <= 0) {
    return { restored: false, dataScore: 0 };
  }

  if (restoreInFlight) return restoreInFlight;

  restoreInFlight = (async () => {
    try {
      const res = await api.get('/admin/backup');
      const serverSnap = normalizeBackupSnapshot(res.data);
      const serverScore = serverSnap ? computeDataScore(serverSnap) : 0;

      if (res.data?.storageMode !== 'postgresql' && serverScore === 0 && mirrorScore > 0) {
        await api.post('/admin/restore', {
          mode: 'merge',
          snapshot: savedMirror,
        });
        toast.success('♻️ Đã tự động khôi phục toàn bộ dữ liệu cũ sau khi cập nhật máy chủ!');
        return { restored: true, dataScore: mirrorScore };
      }

      return { restored: false, dataScore: serverScore };
    } catch {
      return { restored: false, dataScore: 0 };
    } finally {
      restoreInFlight = null;
    }
  })();

  return restoreInFlight;
}

/**
 * Clears the Owner cloud mirror from localStorage.
 * ONLY call when the Owner explicitly clicks "Xóa toàn bộ dữ liệu" (POST /admin/reset-data).
 */
export function clearCloudMirror(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CLOUD_MIRROR_STORAGE_KEY);
    notifyMirrorUpdated(null);
  } catch {
    /* ignore */
  }
}
