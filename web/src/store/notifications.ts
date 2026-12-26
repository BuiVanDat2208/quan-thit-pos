import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type NotificationType = 'order' | 'payment' | 'product' | 'info' | 'error';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  read: boolean;
  createdAt: string;
  receipt?: string;
  actorName?: string;
  orderCode?: string;
  amount?: number;
}

interface NotificationState {
  items: AppNotification[];
  hidden: string[];
  scope: string;
  selectScope: (scope:string)=>void;
  add: (input: {
    id?: string;
    title: string;
    message: string;
    type?: NotificationType;
    read?: boolean;
    createdAt?: string;
    actorName?: string;
    orderCode?: string;
    amount?: number;
  }) => void;
  hydrate: (incoming: AppNotification[], hiddenIds?:string[]) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  clear: () => void;
}

export const useNotifications = create<NotificationState>()(
  persist(
    (set) => ({
      items: [], hidden: [], scope:'',
      selectScope: scope=>set(s=>s.scope===scope?s:{scope,items:[],hidden:[]}),
      add: ({ id, title, message, type = 'info', read = false, createdAt, actorName, orderCode, amount }) => {
        const entryId = id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        set((s) => {
          if (s.hidden.includes(entryId) || s.items.some((n) => n.id === entryId)) return s;
          const entry: AppNotification = {
            id: entryId,
            title,
            message,
            type,
            read,
            createdAt: createdAt || new Date().toISOString(),
            actorName,
            orderCode,
            amount,
          };
          return {
            items: [entry, ...s.items].slice(0, 100),
          };
        });
      },
      hydrate: (incoming, hiddenIds=[]) => {
        if (!Array.isArray(incoming)) return;
        set((s) => {
          const hidden = [...new Set([...s.hidden,...hiddenIds])].slice(-500);
          const map = new Map<string, AppNotification>();
          // Keep existing read state when merging
          s.items.forEach((item) => map.set(item.id, item));
          incoming.forEach((inc) => {
            if (!inc || !inc.id) return;
            const prev = map.get(inc.id);
            map.set(inc.id, {
              ...inc,
              receipt: inc.receipt || prev?.receipt,
              type: /payment|vietqr/i.test(inc.type) ? 'payment' : /order/i.test(inc.type) ? 'order' : inc.type || 'info',
              read: prev ? prev.read || Boolean(inc.read) : Boolean(inc.read),
              createdAt: inc.createdAt || new Date().toISOString(),
            });
          });
          const merged = Array.from(map.values()).filter(n=>!hidden.includes(n.id))
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .slice(0, 100);
          return { items: merged, hidden };
        });
      },
      markRead: (id) =>
        set((s) => ({
          items: s.items.map((n) => (n.id === id ? { ...n, read: true } : n)),
        })),
      markAllRead: () =>
        set((s) => ({
          items: s.items.map((n) => ({ ...n, read: true })),
        })),
      clear: () => set(s=>({items:[],hidden:[...new Set([...s.hidden,...s.items.map(n=>n.id)])].slice(-500)})),
    }),
    { name: 'quanthit-notifications' },
  ),
);

export interface MoneySnapshot {
  storeId?: string;
  todayRevenue: number;
  todayCash: number;
  todayVietQr: number;
  todayCard: number;
  todayOrderCount: number;
  provisionalTotal: number;
  activeTableCount: number;
  pendingTakeawayCount: number;
  lastPaymentAmount?: number;
  lastPaymentMethod?: string;
  lastOrderCode?: string;
  updatedAt: string;
}

interface MoneySyncState extends MoneySnapshot {
  hydrated: boolean;
  setSnapshot: (snap: Partial<MoneySnapshot>) => void;
  applyPaymentDelta: (opts: { amount: number; method?: string; orderCode?: string; storeId?: string }) => void;
}

export const useMoneySync = create<MoneySyncState>((set) => ({
  storeId: undefined,
  todayRevenue: 0,
  todayCash: 0,
  todayVietQr: 0,
  todayCard: 0,
  todayOrderCount: 0,
  provisionalTotal: 0,
  activeTableCount: 0,
  pendingTakeawayCount: 0,
  lastPaymentAmount: undefined,
  lastPaymentMethod: undefined,
  lastOrderCode: undefined,
  updatedAt: new Date().toISOString(),
  hydrated: false,
  setSnapshot: (snap) =>
    set((s) => ({
      ...s,
      ...snap,
      todayRevenue: snap.todayRevenue !== undefined ? Number(snap.todayRevenue) : s.todayRevenue,
      todayCash: snap.todayCash !== undefined ? Number(snap.todayCash) : s.todayCash,
      todayVietQr: snap.todayVietQr !== undefined ? Number(snap.todayVietQr) : s.todayVietQr,
      todayCard: snap.todayCard !== undefined ? Number(snap.todayCard) : s.todayCard,
      todayOrderCount: snap.todayOrderCount !== undefined ? Number(snap.todayOrderCount) : s.todayOrderCount,
      provisionalTotal: snap.provisionalTotal !== undefined ? Number(snap.provisionalTotal) : s.provisionalTotal,
      activeTableCount: snap.activeTableCount !== undefined ? Number(snap.activeTableCount) : s.activeTableCount,
      pendingTakeawayCount:
        snap.pendingTakeawayCount !== undefined ? Number(snap.pendingTakeawayCount) : s.pendingTakeawayCount,
      updatedAt: snap.updatedAt || new Date().toISOString(),
      hydrated: true,
    })),
  applyPaymentDelta: ({ amount, method, orderCode, storeId }) => {
    const amt = Math.max(0, Number(amount || 0));
    const m = (method || 'CASH').toUpperCase();
    if (m === 'DEBT' || amt <= 0) return;
    set((s) => ({
      storeId: storeId || s.storeId,
      todayRevenue: s.todayRevenue + amt,
      todayCash: m === 'CASH' ? s.todayCash + amt : s.todayCash,
      todayVietQr: m === 'VIETQR' ? s.todayVietQr + amt : s.todayVietQr,
      todayCard: m === 'CARD' ? s.todayCard + amt : s.todayCard,
      todayOrderCount: s.todayOrderCount + 1,
      lastPaymentAmount: amt,
      lastPaymentMethod: m,
      lastOrderCode: orderCode || s.lastOrderCode,
      updatedAt: new Date().toISOString(),
      hydrated: true,
    }));
  },
}));
