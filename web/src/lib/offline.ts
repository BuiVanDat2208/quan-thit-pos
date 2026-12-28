import { openDB, IDBPDatabase } from 'idb';
import { api } from './api';

export interface OfflineOrder {
  orderType?: string;
  clientId: string;
  storeId: string;
  customerId?: string | null;
  items: { productId: string; qty: number; price: number; discount: number; name?: string }[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  debt: number;
  promotionId?: string | null;
  tableName?: string;
  note?: string;
  payments: { method: string; amount: number }[];
  createdAt: string;
}

let dbp: Promise<IDBPDatabase> | null = null;
function db() {
  dbp =
    dbp ||
    openDB('quanthit-offline', 1, {
      upgrade(d) {
        d.createObjectStore('orders', { keyPath: 'clientId' });
        d.createObjectStore('cache');
      },
    });
  return dbp;
}

export async function queueOrder(o: OfflineOrder) {
  await (await db()).put('orders', o);
  notify();
}
export async function pendingOrders(): Promise<OfflineOrder[]> {
  return (await db()).getAll('orders');
}
export async function pendingCount() {
  return (await db()).count('orders');
}
export async function cacheSet(key: string, value: unknown) {
  await (await db()).put('cache', value, key);
}
export async function cacheGet<T>(key: string): Promise<T | undefined> {
  return (await db()).get('cache', key);
}

type L = (n: number) => void;
const listeners = new Set<L>();
export function onQueueChange(l: L) {
  listeners.add(l);
  return () => listeners.delete(l);
}
async function notify() {
  const n = await pendingCount();
  listeners.forEach((l) => l(n));
}

let syncing = false;
/** Đẩy đơn offline lên /sync/push (idempotent theo clientId) */
export async function syncNow(): Promise<number> {
  if (syncing || !navigator.onLine) return 0;
  syncing = true;
  try {
    const orders = await pendingOrders();
    if (!orders.length) return 0;
    const {data}=await api.post('/sync/push', { orders, customers: [] });
    const accepted=orders.filter(o=>Array.isArray(data.syncedOrders)&&data.syncedOrders.includes(o.clientId));
    const d = await db();
    const tx = d.transaction('orders', 'readwrite');
    await Promise.all(accepted.map((o) => tx.store.delete(o.clientId)));
    await tx.done;
    await notify();
    if(accepted.length!==orders.length) throw new Error('Còn đơn chờ đối chiếu. Không thu lại tiền.');
    return accepted.length;
  } finally {
    syncing = false;
  }
}

export function startAutoSync() {
  const run = () => syncNow().catch(() => undefined);
  window.addEventListener('online', run);
  const t = window.setInterval(run, 30000);
  run();
  return () => {
    window.removeEventListener('online', run);
    clearInterval(t);
  };
}
