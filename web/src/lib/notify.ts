import { create } from 'zustand';
import { useNotifications, NotificationType } from '../store/notifications';
import {
  broadcastLocalEvent,
  playNotificationChime,
  RealtimeEventName,
  RealtimeEventPayload,
} from './realtimeBus';
import { money } from './format';

export type HeadsUpCategory = 'payment' | 'order' | 'table' | 'staff' | 'info';

export interface PhoneAlertPayload {
  id?: string;
  appName?: string;
  title: string;
  body: string;
  extraDetail?: string;
  category?: HeadsUpCategory;
  timestamp?: string;
  dedupKey?: string;
  skipBell?: boolean;
  skipChime?: boolean;
  skipBroadcast?: boolean;
  broadcastEvent?: RealtimeEventName;
  broadcastData?: RealtimeEventPayload;
}

export interface HeadsUpAlert {
  id: string;
  appName: string;
  title: string;
  body: string;
  extraDetail?: string;
  category: HeadsUpCategory;
  timestamp: string;
  expanded: boolean;
}

interface HeadsUpState {
  alerts: HeadsUpAlert[];
  push: (alert: Omit<HeadsUpAlert, 'expanded'>) => void;
  dismiss: (id: string) => void;
  toggleExpand: (id: string) => void;
  clearAll: () => void;
}

const dismissTimers = new Map<string, number>();

function scheduleAutoDismiss(id: string, delayMs = 5000) {
  const existing = dismissTimers.get(id);
  if (existing) window.clearTimeout(existing);
  const timer = window.setTimeout(() => {
    dismissTimers.delete(id);
    useHeadsUpStore.getState().dismiss(id);
  }, delayMs);
  dismissTimers.set(id, timer);
}

function clearDismissTimer(id: string) {
  const existing = dismissTimers.get(id);
  if (existing) {
    window.clearTimeout(existing);
    dismissTimers.delete(id);
  }
}

export const useHeadsUpStore = create<HeadsUpState>((set, get) => ({
  alerts: [],
  push: (alert) => {
    set((state) => ({
      alerts: [{ ...alert, expanded: false }, ...state.alerts].slice(0, 3),
    }));
    scheduleAutoDismiss(alert.id, 5000);
  },
  dismiss: (id) => {
    clearDismissTimer(id);
    set((state) => ({ alerts: state.alerts.filter((a) => a.id !== id) }));
  },
  toggleExpand: (id) => {
    const target = get().alerts.find((a) => a.id === id);
    if (!target) return;
    const nextExpanded = !target.expanded;
    if (nextExpanded) {
      clearDismissTimer(id);
    } else {
      scheduleAutoDismiss(id, 4000);
    }
    set((state) => ({
      alerts: state.alerts.map((a) => (a.id === id ? { ...a, expanded: nextExpanded } : a)),
    }));
  },
  clearAll: () => {
    dismissTimers.forEach((t) => window.clearTimeout(t));
    dismissTimers.clear();
    set({ alerts: [] });
  },
}));

const recentAlertKeys = new Set<string>();

function checkDedup(key?: string): boolean {
  if (!key) return false;
  if (recentAlertKeys.has(key)) return true;
  recentAlertKeys.add(key);
  window.setTimeout(() => recentAlertKeys.delete(key), 4500);
  return false;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendNativeNotification(title: string, body: string, tag?: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, {
      body,
      tag: tag || `quanthit-${Date.now()}`,
      silent: false,
    });
    window.setTimeout(() => n.close(), 6000);
  } catch {
    /* ignore blocked or unsupported Notification constructor in some mobile webviews */
  }
}

function mapCategoryToBellType(category: HeadsUpCategory): NotificationType {
  if (category === 'payment') return 'payment';
  if (category === 'order' || category === 'table') return 'order';
  return 'info';
}

export function formatPaymentMethodLabel(method?: string): string {
  switch ((method || '').toUpperCase()) {
    case 'CASH':
      return 'Tiền mặt';
    case 'VIETQR':
      return 'VietQR';
    case 'CARD':
      return 'Thẻ';
    case 'DEBT':
      return 'Ghi nợ';
    default:
      return method || 'Thanh toán';
  }
}

/**
 * Triggers a VietinBank iPay-style Phone Heads-Up Notification Pill,
 * Native Browser Push Notification (if granted), Notification Bell entry,
 * sound chime, and optional BroadcastChannel cross-tab relay.
 */
export function pushPhoneAlert(payload: PhoneAlertPayload): void {
  if (checkDedup(payload.dedupKey)) return;

  const id = payload.id || `hu-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const appName = payload.appName || 'Quán Thịt';
  const category: HeadsUpCategory = payload.category || 'info';
  const timestamp = payload.timestamp || new Date().toISOString();

  // 1) Floating Phone-Style Heads-Up Pill
  useHeadsUpStore.getState().push({
    id,
    appName,
    title: payload.title,
    body: payload.body,
    extraDetail: payload.extraDetail,
    category,
    timestamp,
  });

  // 2) Native OS / Browser Notification
  sendNativeNotification(`${appName} • ${payload.title}`, payload.body, payload.dedupKey || id);

  // 3) Bell Notification Center
  if (!payload.skipBell) {
    useNotifications.getState().add({
      id: payload.id,
      title: payload.title,
      message: payload.body,
      type: mapCategoryToBellType(category),
      createdAt: timestamp,
    });
  }

  // 4) Notification chime
  if (!payload.skipChime) {
    playNotificationChime();
  }

  // 5) Optional cross-tab broadcast
  if (!payload.skipBroadcast && payload.broadcastEvent) {
    broadcastLocalEvent(payload.broadcastEvent, payload.broadcastData || {});
  }
}

export function alertPaymentReceived(opts: {
  orderId?: string;
  orderCode: string;
  amount: number;
  method?: string;
  tableName?: string;
  bankAccountNo?: string;
  actorName?: string;
  skipChime?: boolean;
  skipBroadcast?: boolean;
}) {
  const methodLabel = formatPaymentMethodLabel(opts.method);
  const place = opts.tableName || 'Mang về';
  const acctPart = opts.bankAccountNo ? `TK: ${opts.bankAccountNo} • ` : '';
  const sign = opts.method === 'DEBT' ? '' : '+';
  const title =
    opts.method === 'DEBT'
      ? `Ghi công nợ ${money(opts.amount)} • ${place}`
      : `Thanh toán ${sign}${money(opts.amount)} • ${place}`;
  const body = `${acctPart}ĐH #${opts.orderCode} (${methodLabel})`;
  const extraDetail = opts.actorName
    ? `Thực hiện bởi: ${opts.actorName} • Phương thức: ${methodLabel}`
    : `Phương thức: ${methodLabel} • Mã đơn: #${opts.orderCode}`;

  pushPhoneAlert({
    title,
    body,
    extraDetail,
    category: 'payment',
    dedupKey: `pay:${opts.orderId || opts.orderCode}:${Math.round(opts.amount)}`,
    skipChime: opts.skipChime,
    skipBroadcast: opts.skipBroadcast,
  });
}

export function alertOrderCreated(opts: {
  orderId?: string;
  orderCode: string;
  total?: number;
  tableName?: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  takeawayCode?: string;
  recipientName?: string;
  actorName?: string;
  itemCount?: number;
  isAddItems?: boolean;
  skipBroadcast?: boolean;
}) {
  const isTakeaway = opts.orderType === 'TAKEAWAY' || Boolean(opts.takeawayCode);
  const place = isTakeaway
    ? `🛍️ Mang về${opts.takeawayCode ? ` #${opts.takeawayCode}` : ''}${opts.recipientName ? ` (${opts.recipientName})` : ''}`
    : opts.tableName || 'Mang về';
  const title = opts.isAddItems
    ? `Gọi thêm món • ${place}`
    : isTakeaway
      ? `Đơn Mang về ${opts.takeawayCode ? `#${opts.takeawayCode}` : `#${opts.orderCode}`}`
      : `Đơn mới #${opts.orderCode} • ${place}`;
  const amountText = opts.total && opts.total > 0 ? ` • ${money(opts.total)}` : '';
  const countText = opts.itemCount ? `${opts.itemCount} món` : 'vừa gọi món';
  const body = `${opts.actorName || 'Nhân viên'} ${countText}${amountText}${isTakeaway && opts.recipientName ? ` • Khách: ${opts.recipientName}` : ''}`;

  pushPhoneAlert({
    title,
    body,
    extraDetail: `Mã đơn #${opts.orderCode} • ${place}`,
    category: 'order',
    dedupKey: opts.isAddItems
      ? `ord-add:${opts.orderId || opts.orderCode}:${opts.total || 0}`
      : `ord:${opts.orderId || opts.orderCode}`,
    skipBroadcast: opts.skipBroadcast,
  });
}

export function alertTableEvent(opts: {
  kind: 'created' | 'opened';
  tableId?: string;
  tableName: string;
  area?: string;
  seats?: number;
  orderCode?: string;
  actorName?: string;
  skipBroadcast?: boolean;
}) {
  const title =
    opts.kind === 'created'
      ? `Tạo bàn mới • ${opts.tableName}`
      : `Mở bàn mới • ${opts.tableName}`;
  const body =
    opts.kind === 'created'
      ? `Khu vực: ${opts.area || 'Ngoài sân'}${opts.seats ? ` • ${opts.seats} ghế` : ''}`
      : `${opts.actorName || 'Nhân viên'} vừa mở bàn${opts.orderCode ? ` • ĐH #${opts.orderCode}` : ''}`;

  pushPhoneAlert({
    title,
    body,
    extraDetail: opts.kind === 'created' ? 'Bàn đã sẵn sàng phục vụ trên Sơ đồ bàn' : `Đang phục vụ tại ${opts.tableName}`,
    category: 'table',
    dedupKey: `tbl-${opts.kind}:${opts.tableId || opts.tableName}:${opts.orderCode || ''}`,
    skipBroadcast: opts.skipBroadcast,
  });
}
