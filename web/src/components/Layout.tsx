import { ComponentType, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, getApiBase, getApiRoot, listOf } from '../lib/api';
import { Role, Store, useAuth, User, useSettings } from '../store/auth';
import { AppNotification, NotificationType, useMoneySync, useNotifications } from '../store/notifications';
import {
  connectSocket,
  DataChangedEvent,
  DevicesOnlineEvent,
  disconnectSocket,
  NotificationPushEvent,
  OnlineDeviceInfo,
  OrderCreatedEvent,
  PaymentReceived,
  SyncMoneyEvent,
  UserPermissionsUpdatedEvent,
} from '../lib/socket';
import { getLocalDefaultBankAccountNo, getLocalDemoSession, handleLocalRequest } from '../lib/localDb';
import { saveCloudMirror, tryAutoRestoreCloudMirror } from '../lib/cloudMirror';
import { RealtimeEventPayload, subscribeLocalEvent } from '../lib/realtimeBus';
import {
  alertOrderCreated,
  alertPaymentReceived,
  alertTableEvent,
  getNotificationPermission,
  HeadsUpCategory,
  pushPhoneAlert,
  requestBrowserNotificationPermission,
} from '../lib/notify';
import { announcePayment } from '../lib/speech';
import { dt, money } from '../lib/format';
import { onQueueChange, pendingCount, startAutoSync, syncNow } from '../lib/offline';
import Modal from './Modal';
import IosInstallPrompt from './IosInstallPrompt';
import { toast } from './Toast';
import {
  IconAlert,
  IconBank,
  IconBell,
  IconBox,
  IconChart,
  IconCheck,
  IconChevronRight,
  IconDownload,
  IconFinance,
  IconHome,
  IconLayers,
  IconLogout,
  IconMore,
  IconOrders,
  IconPos,
  IconProps,
  IconReceipt,
  IconRefresh,
  IconSettings,
  IconShield,
  IconShift,
  IconSpeaker,
  IconSpeakerOff,
  IconStore,
  IconTables,
  IconTag,
  IconTruck,
  IconUsers,
  IconUtensils,
  IconWifi,
  IconX,
} from './Icons';

const ROLE_META: Record<Role, { label: string; short: string; badgeCls: string; avatarCls: string }> = {
  OWNER: {
    label: 'Chủ sở hữu',
    short: 'Chủ quán',
    badgeCls: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
    avatarCls: 'bg-amber-100 text-amber-800 ring-1 ring-amber-300',
  },
  MANAGER: {
    label: 'Quản lý',
    short: 'Quản lý',
    badgeCls: 'bg-sky-50 text-sky-800 ring-1 ring-sky-200',
    avatarCls: 'bg-sky-100 text-sky-800 ring-1 ring-sky-300',
  },
  CASHIER: {
    label: 'Nhân viên',
    short: 'Nhân viên',
    badgeCls: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200',
    avatarCls: 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300',
  },
};

const DATA_CHANGED_QUERY_KEYS = [
  ['users'],
  ['products'],
  ['products-all'],
  ['pos-products'],
  ['pos-top-products'],
  ['categories'],
  ['categories-all'],
  ['pos-categories'],
  ['tables'],
  ['orders'],
  ['takeaway'],
  ['takeaway-orders'],
  ['customers'],
  ['pos-customers'],
  ['customers-debt'],
  ['cashbook'],
  ['payroll'],
  ['shifts'],
  ['shift-current'],
  ['shifts-list'],
  ['reports'],
  ['report-summary'],
  ['report-sales-by-day'],
  ['report-top-products'],
  ['report-inventory-value'],
  ['bank-accounts'],
  ['einvoices'],
  ['inventory'],
  ['stores-all'],
  ['debts'],
  ['promotions'],
  ['pos-promotions'],
  ['daily-offer'],
  ['suppliers'],
  ['purchase-orders'],
] as const;

function getInitials(name?: string | null, phone?: string | null): string {
  const src = (name || phone || 'QT').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function NotifTypeIcon({ type }: { type: NotificationType }) {
  if (type === 'payment') {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/70">
        <IconFinance size={18} />
      </span>
    );
  }
  if (type === 'order') {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200/70">
        <IconReceipt size={18} />
      </span>
    );
  }
  if (type === 'product') {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 ring-1 ring-sky-200/70">
        <IconBox size={18} />
      </span>
    );
  }
  if (type === 'error') {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 ring-1 ring-red-200/70">
        <IconAlert size={18} />
      </span>
    );
  }
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-200/70">
      <IconBell size={18} />
    </span>
  );
}

interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  Icon: ComponentType<IconProps>;
  tint: string;
  roles?: Role[];
}

const NAV: NavItem[] = [
  { to: '/dashboard', label: 'Tổng quan', shortLabel: 'Tổng quan', Icon: IconHome, tint: 'bg-brand-50 text-brand-600' },
  { to: '/tables', label: 'Sơ đồ bàn', shortLabel: 'Sơ đồ bàn', Icon: IconTables, tint: 'bg-orange-50 text-orange-600' },
  { to: '/pos', label: 'Bán hàng POS', shortLabel: 'Bán hàng', Icon: IconPos, tint: 'bg-emerald-50 text-emerald-600' },
  { to: '/orders', label: 'Đơn hàng', shortLabel: 'Đơn hàng', Icon: IconOrders, tint: 'bg-violet-50 text-violet-600' },
  { to: '/finance', label: 'Thu chi & Lương', shortLabel: 'Thu chi & Lương', Icon: IconFinance, tint: 'bg-rose-50 text-rose-600', roles: ['OWNER', 'MANAGER'] },
  { to: '/users', label: 'Nhân viên', shortLabel: 'Nhân viên', Icon: IconUsers, tint: 'bg-indigo-50 text-indigo-600', roles: ['OWNER', 'MANAGER'] },
  { to: '/products', label: 'Sản phẩm / Món', shortLabel: 'Sản phẩm', Icon: IconUtensils, tint: 'bg-amber-50 text-amber-700', roles: ['OWNER', 'MANAGER'] },
  { to: '/categories', label: 'Danh mục', shortLabel: 'Danh mục', Icon: IconLayers, tint: 'bg-cyan-50 text-cyan-700', roles: ['OWNER', 'MANAGER'] },
  { to: '/purchase-orders', label: 'Nhập hàng', shortLabel: 'Nhập hàng', Icon: IconDownload, tint: 'bg-blue-50 text-blue-600', roles: ['OWNER', 'MANAGER'] },
  { to: '/suppliers', label: 'Nhà cung cấp', shortLabel: 'Nhà cung cấp', Icon: IconTruck, tint: 'bg-slate-100 text-slate-700', roles: ['OWNER', 'MANAGER'] },
  { to: '/promotions', label: 'Khuyến mại', shortLabel: 'Khuyến mại', Icon: IconTag, tint: 'bg-pink-50 text-pink-600', roles: ['OWNER'] },
  { to: '/shifts', label: 'Ca làm việc', shortLabel: 'Ca làm việc', Icon: IconShift, tint: 'bg-sky-50 text-sky-600', roles: ['OWNER', 'MANAGER'] },
  { to: '/einvoice', label: 'Hóa đơn điện tử', shortLabel: 'Hóa đơn ĐT', Icon: IconReceipt, tint: 'bg-purple-50 text-purple-600', roles: ['OWNER', 'MANAGER'] },
  { to: '/reports', label: 'Báo cáo', shortLabel: 'Báo cáo', Icon: IconChart, tint: 'bg-brand-50 text-brand-700', roles: ['OWNER', 'MANAGER'] },
  { to: '/bank-accounts', label: 'Tài khoản NH', shortLabel: 'Tài khoản NH', Icon: IconBank, tint: 'bg-emerald-50 text-emerald-700', roles: ['OWNER', 'MANAGER'] },
  { to: '/stores', label: 'Chi nhánh', shortLabel: 'Chi nhánh', Icon: IconStore, tint: 'bg-amber-50 text-amber-700', roles: ['OWNER', 'MANAGER'] },
  { to: '/settings', label: 'Cài đặt', shortLabel: 'Cài đặt', Icon: IconSettings, tint: 'bg-slate-100 text-slate-700' },
];

const MOBILE_PRIMARY_PATHS = ['/dashboard', '/tables', '/pos', '/orders'] as const;

export default function Layout() {
  const { user, storeId, stores, setStores, setStoreId, setSession, accessToken, logoutLocal, refreshToken, standaloneMode } = useAuth();
  const { speakerEnabled, toggleSpeaker } = useSettings();
  const scope = JSON.stringify([getApiRoot(),user?.id,storeId]);
  const bell = useNotifications();
  const notifications = bell.scope === scope ? bell.items : [];
  const [receiptId,setReceiptId] = useState('');
  useEffect(()=>{useNotifications.getState().selectScope(scope);setReceiptId('');},[scope]);
  function changeInbox(action:'read'|'clear',id?:string) {
    const ids = notifications.filter(n=>id ? n.id===id : action==='clear'||!n.read).map(n=>n.id);
    if (!ids.length) return;
    if (action==='clear') {bell.clear();setReceiptId('');}
    else if (id) bell.markRead(id);
    else bell.markAllRead();
    if (!standaloneMode) void api.post('/notifications/state',{action,ids}).catch(()=>{
      toast.error('Đã lưu trên máy này. Chưa đồng bộ được thông báo.');
    });
  }
  const markAllRead = ()=>changeInbox('read');
  const clearNotifications = ()=>changeInbox('clear');
  const moneySync = useMoneySync();
  const nav = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();

  const [online, setOnline] = useState(navigator.onLine);
  const [socketConnected, setSocketConnected] = useState(false);
  const [onlineDevices, setOnlineDevices] = useState<OnlineDeviceInfo[]>([]);
  const [onlineDeviceCount, setOnlineDeviceCount] = useState(0);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() => getNotificationPermission());

  // Secure Switch-to-Owner Password Modal
  const [ownerSwitchOpen, setOwnerSwitchOpen] = useState(false);
  const [ownerSwitchPw, setOwnerSwitchPw] = useState('');
  const [ownerSwitchErr, setOwnerSwitchErr] = useState('');
  const [ownerSwitchLoading, setOwnerSwitchLoading] = useState(false);

  // Switch-to-Staff Modal (from Owner -> Staff)
  const [staffSwitchOpen, setStaffSwitchOpen] = useState(false);
  const [staffSwitchPhone, setStaffSwitchPhone] = useState('');
  const [staffSwitchPw, setStaffSwitchPw] = useState('');
  const [staffSwitchErr, setStaffSwitchErr] = useState('');
  const [staffSwitchLoading, setStaffSwitchLoading] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const devicesRef = useRef<HTMLDivElement>(null);
  const lastPingRef = useRef<number>(Date.now());
  const seenEventsRef = useRef<Set<string>>(new Set());
  const mirrorSaveTimerRef = useRef<number | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!devicesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (window.innerWidth >= 768 && devicesRef.current && !devicesRef.current.contains(e.target as Node)) {
        setDevicesOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [devicesOpen]);

  // 4-minute keep-alive ping while logged in Online so Render Free stays awake continuously
  useEffect(() => {
    if (!accessToken || standaloneMode) return;
    const sendKeepAlive = () => {
      lastPingRef.current = Date.now();
      api.get('/ping').catch(() => {});
    };
    const timer = window.setInterval(sendKeepAlive, 4 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastPingRef.current > 2 * 60 * 1000) {
        sendKeepAlive();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [accessToken, standaloneMode]);

  useEffect(() => {
    if (!notifOpen) return;
    setNotifPerm(getNotificationPermission());
    const onDown = (e: MouseEvent) => {
      if (window.innerWidth >= 768 && notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [notifOpen]);

  useQuery({
    queryKey: ['stores-all'],
    queryFn: async () => {
      const s = listOf<Store>((await api.get('/stores', { params: { limit: 100 } })).data);
      if (useAuth.getState().accessToken === accessToken) setStores(s);
      return s;
    },
  });

  useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const me = (await api.get('/auth/me')).data;
      if (useAuth.getState().accessToken === accessToken) useAuth.getState().setUser(me.user || me);
      return me;
    },
  });

  // Shared query cache with Dashboard & Tables to power live occupied table badge on bottom nav
  const { data: tablesNavData } = useQuery({
    queryKey: ['tables', storeId],
    enabled: Boolean(storeId),
    queryFn: async () => listOf<{ id: string; status?: string }>((await api.get('/tables')).data),
  });

  const occupiedFromQuery = (tablesNavData || []).filter((t) => t.status === 'OCCUPIED').length;
  const activeTableBadge = tablesNavData ? occupiedFromQuery : (moneySync.activeTableCount || 0);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    pendingCount().then(setPending);
    const un = onQueueChange(setPending);
    const stop = startAutoSync();
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      un();
      stop();
    };
  }, []);

  const moneyRevision = useRef(0);
  const hydrateRealtimeState = useCallback(async () => {
    const revision = ++moneyRevision.current;
    if (!accessToken || !storeId) return;
    try {
      const res = await api.get('/sync/realtime-state', { params: { storeId } });
      if (revision !== moneyRevision.current) return;
      const d = res.data as SyncMoneyEvent & {
        money?: SyncMoneyEvent;
        notifications?: AppNotification[];
        hiddenIds?: string[];
      };
      const m: SyncMoneyEvent | undefined = d?.money || d;
      if (m) {
        useMoneySync.getState().setSnapshot({
          storeId,
          todayRevenue: Number(m.todayRevenue ?? m.revenue ?? 0),
          todayCash: Number(m.todayCash ?? m.cashTotal ?? m.cash ?? 0),
          todayVietQr: Number(m.todayVietQr ?? m.vietqrTotal ?? m.vietqr ?? 0),
          todayCard: Number(m.todayCard ?? m.cardTotal ?? m.card ?? 0),
          todayOrderCount: Number(m.todayOrderCount ?? m.ordersCount ?? m.orderCount ?? 0),
          provisionalTotal: Number(m.provisionalTotal ?? m.totalPending ?? 0),
          activeTableCount: Number(m.activeTableCount ?? m.occupiedTables ?? 0),
          pendingTakeawayCount: Number(m.pendingTakeawayCount ?? m.activeTakeawayCount ?? 0),
          updatedAt: m.updatedAt || m.at || new Date().toISOString(),
        });
      }
      if (Array.isArray(d?.notifications) && useNotifications.getState().scope===scope) {
        useNotifications.getState().hydrate(d.notifications,d.hiddenIds);
      }
    } catch {
      /* ignore hydration errors when backend/offline unavailable */
    }
  }, [accessToken, storeId, scope]);

  useEffect(() => {
    void hydrateRealtimeState();
  }, [hydrateRealtimeState]);

  // Automatic Owner Cloud Mirror: auto-restore if server restarted empty, then save fresh mirror
  useEffect(() => {
    if (!accessToken || standaloneMode || user?.role !== 'OWNER') return;
    let cancelled = false;
    void (async () => {
      const res = await tryAutoRestoreCloudMirror();
      if (cancelled) return;
      if (res.restored) {
        for (const key of DATA_CHANGED_QUERY_KEYS) {
          qc.invalidateQueries({ queryKey: [...key] });
        }
        qc.invalidateQueries({ queryKey: ['me'] });
        void hydrateRealtimeState();
      }
      await saveCloudMirror();
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, standaloneMode, user?.role, qc, hydrateRealtimeState]);

  useEffect(() => {
    if (!accessToken) return;

    const isDuplicate = (eventType: string, key?: string) => {
      if (!key) return false;
      const dedupKey = `${eventType}:${key}`;
      if (seenEventsRef.current.has(dedupKey)) return true;
      seenEventsRef.current.add(dedupKey);
      window.setTimeout(() => seenEventsRef.current.delete(dedupKey), 6000);
      return false;
    };

    // One sale emits several events. Refresh each affected query once per burst.
    const pending = new Set<string>();
    let timer: number | undefined;
    const queueRefresh = (...keys: string[]) => {
      keys.forEach(key => pending.add(key));
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        const batch = new Set(pending);
        pending.clear();
        void qc.invalidateQueries({
          predicate: q => typeof q.queryKey[0] === 'string' && batch.has(q.queryKey[0]),
        });
        void hydrateRealtimeState();
      }, 100);
    };
    const cancelRefresh = () => {
      window.clearTimeout(timer);
      pending.clear();
    };

    const handleSyncMoney = (p: SyncMoneyEvent | RealtimeEventPayload) => {
      if (p.storeId && storeId && p.storeId !== storeId) return;
      ++moneyRevision.current;
      const snap = p as SyncMoneyEvent;
      useMoneySync.getState().setSnapshot({
        storeId: snap.storeId || storeId || undefined,
        todayRevenue: snap.todayRevenue ?? snap.revenue,
        todayCash: snap.todayCash ?? snap.cashTotal ?? snap.cash,
        todayVietQr: snap.todayVietQr ?? snap.vietqrTotal ?? snap.vietqr,
        todayCard: snap.todayCard ?? snap.cardTotal ?? snap.card,
        todayOrderCount: snap.todayOrderCount ?? snap.ordersCount ?? snap.orderCount,
        provisionalTotal: snap.provisionalTotal ?? snap.totalPending,
        activeTableCount: snap.activeTableCount ?? snap.occupiedTables,
        pendingTakeawayCount: snap.pendingTakeawayCount ?? snap.activeTakeawayCount,
        lastPaymentAmount: snap.lastPaymentAmount,
        lastPaymentMethod: snap.lastPaymentMethod,
        lastOrderCode: snap.lastOrderCode,
        updatedAt: snap.updatedAt || snap.at || new Date().toISOString(),
      });
      queueRefresh('orders', 'takeaway-orders', 'tables', 'reports', 'report-summary', 'shift-current','operations','report-sales-by-day');
    };

    const handleNotificationPush = (p: NotificationPushEvent | RealtimeEventPayload) => {
      const dedupId = p.id || `${p.title || ''}:${p.orderCode || p.orderId || ''}:${p.amount || ''}`;
      if (isDuplicate('notification.push', dedupId)) return;

      if (p.id) useNotifications.getState().hydrate([{...p, id:p.id,title:p.title||'Thông báo',message:p.message||p.body||'',
        type: (p.type||'info') as NotificationType, read:false,createdAt:p.createdAt||p.at||new Date().toISOString()} as AppNotification]);
      const title = p.title || 'Thông báo mới';
      const body = p.body || p.message || '';
      const category: HeadsUpCategory =
        p.category ||
        (/payment|vietqr/i.test(p.type||'') ? 'payment' : /order/i.test(p.type||'') ? 'order' : 'info');
      const actor = 'actorName' in p ? p.actorName : 'createdByName' in p ? p.createdByName : undefined;
      const amount = Number(p.amount ?? 0);

      if (category === 'payment' && !(amount > 0)) return;
      if (category === 'payment' && amount > 0 && p.method !== 'DEBT') {
        if (!isDuplicate('voice.payment', `${p.orderId || p.orderCode || dedupId}:${Math.round(amount)}`)) {
          announcePayment(amount, p.speechText, false, p.orderId || p.orderCode || dedupId);
        }
      }

      pushPhoneAlert({
        id: p.id,
        title,
        body,
        extraDetail: actor ? `Thực hiện bởi: ${actor}` : p.tableName ? `Vị trí: ${p.tableName}` : undefined,
        category,
        timestamp: p.createdAt || p.at,
        dedupKey:
          category === 'payment' && (p.orderId || p.orderCode)
            ? `pay:${p.orderId || p.orderCode}:${Math.round(amount)}`
            : category === 'order' && (p.orderId || p.orderCode)
              ? `ord:${p.orderId || p.orderCode}`
              : `np:${dedupId}`,
        skipBroadcast: true,
      });
    };

    const handleOrderCreated = (p: OrderCreatedEvent | RealtimeEventPayload) => {
      if (isDuplicate('order.created', p.orderId || p.orderCode)) return;
      const amountVal = Number(p.total ?? p.amount ?? 0);
      alertOrderCreated({
        orderId: p.orderId,
        orderCode: p.orderCode || '',
        total: amountVal,
        tableName: p.tableName,
        orderType: p.orderType,
        takeawayCode: p.takeawayCode,
        recipientName: p.recipientName,
        actorName: p.createdByName || 'Nhân viên',
        skipBroadcast: true,
      });
      queueRefresh('orders', 'takeaway-orders', 'tables', 'reports', 'report-summary', 'inventory');
    };

    const handlePaymentReceived = (p: PaymentReceived | RealtimeEventPayload) => {
      const amt = Number(p.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        for (const key of ['orders', 'takeaway-orders', 'tables']) {
          queueRefresh(key);
        }
        return;
      }
      if (isDuplicate('payment.received', p.orderId || p.orderCode)) return;
      if (!isDuplicate('voice.payment', `${p.orderId || p.orderCode || ''}:${Math.round(amt)}`)) {
        announcePayment(amt, p.speechText, false, p.orderId || p.orderCode);
      }
      alertPaymentReceived({
        orderId: p.orderId,
        orderCode: p.orderCode || '',
        amount: amt,
        method: p.method,
        tableName: p.tableName,
        bankAccountNo: p.bankAccountNo || getLocalDefaultBankAccountNo(),
        actorName: 'createdByName' in p ? p.createdByName : undefined,
        skipBroadcast: true,
      });
      window.dispatchEvent(
        new CustomEvent('payment.received', {
          detail: { ...p, _announcedByLayout: true },
        }),
      );
      queueRefresh('orders', 'takeaway-orders', 'tables', 'reports', 'report-summary', 'shift-current', 'einvoices');
    };

    const handleTableCreated = (p: RealtimeEventPayload) => {
      if (isDuplicate('table.created', p.tableId || p.tableName)) return;
      alertTableEvent({
        kind: 'created',
        tableId: p.tableId,
        tableName: p.tableName || 'Bàn mới',
        area: p.area,
        seats: p.seats,
        skipBroadcast: true,
      });
      queueRefresh('tables');
    };

    const handleTableOpened = (p: RealtimeEventPayload) => {
      if (isDuplicate('table.opened', `${p.tableId || p.tableName}:${p.orderId || p.orderCode || ''}`)) return;
      alertTableEvent({
        kind: 'opened',
        tableId: p.tableId,
        tableName: p.tableName || 'Bàn',
        area: p.area,
        orderCode: p.orderCode,
        actorName: p.createdByName,
        skipBroadcast: true,
      });
      queueRefresh('tables', 'orders');
    };

    const handleKitchenSent = (p: RealtimeEventPayload) => {
      if (isDuplicate('kitchen.sent', `${p.orderId || p.orderCode}:${p.at || ''}`)) return;
      const message = p.message || `Đã gửi bếp ${p.tableName || ''} (#${p.orderCode || ''})`;
      pushPhoneAlert({ title: 'Phiếu bếp mới', body: message, category: 'order',
        dedupKey: `kitchen:${p.orderId || p.orderCode}:${p.at || ''}`, skipBroadcast: true });
      queueRefresh('tables', 'orders', 'takeaway-orders');
    };

    const handleTableUpdated = () => {
      queueRefresh('tables', 'orders', 'takeaway-orders');
    };

    const handleInv = () => queueRefresh('inventory');
    const handleOrderUpdated = (order?: { id?: string; status?: string; storeId?: string }) => {
      if (order?.storeId && order.storeId !== storeId) return;
      // Only a terminal order update closes a ticket. A payment alert may be partial.
      if (order?.id && order.status === 'PAID') {
        const queryKey = ['takeaway-orders', storeId];
        const rows = qc.getQueryData<{ id: string }[]>(queryKey);
        if (rows?.some(row => row.id === order.id)) {
          void qc.cancelQueries({ queryKey, exact: true }, { revert: false });
          qc.setQueryData(queryKey, rows.filter(row => row.id !== order.id));
        }
      }
      queueRefresh('orders', 'takeaway-orders', 'tables', 'reports', 'report-summary');
    };

    const handleDataChanged = (p?: DataChangedEvent) => {
      if (p?.storeId && p.storeId !== storeId) return;
      if (String(p?.resource)==='notifications') {void hydrateRealtimeState();return;}
      if (p?.resource === 'orders' || p?.resource === 'tables') {
        queueRefresh('tables', 'orders', 'takeaway-orders', 'takeaway', 'reports',
          'report-summary', 'shift-current', 'inventory', 'products', 'pos-products',
          'pos-top-products', 'customers', 'pos-customers', 'customers-debt', 'debts',
          'einvoices', 'report-sales-by-day', 'report-top-products', 'report-inventory-value');
      } else {
        queueRefresh(...DATA_CHANGED_QUERY_KEYS.map(([key]) => key));
      }

      // Debounced (2s) automatic cloud mirror backup for Online OWNER
      const authState = useAuth.getState();
      if (authState.user?.role === 'OWNER' && !authState.standaloneMode && p?.action !== 'reset') {
        if (mirrorSaveTimerRef.current) {
          window.clearTimeout(mirrorSaveTimerRef.current);
        }
        mirrorSaveTimerRef.current = window.setTimeout(() => {
          mirrorSaveTimerRef.current = null;
          void saveCloudMirror();
        }, 2000);
      }
    };

    const handleDevicesOnline = (p?: DevicesOnlineEvent) => {
      const list = Array.isArray(p?.devices)
        ? p.devices
        : Array.isArray(p?.users)
          ? p.users
          : [];
      const count =
        typeof p?.count === 'number'
          ? p.count
          : typeof p?.total === 'number'
            ? p.total
            : list.length;
      setOnlineDevices(list);
      setOnlineDeviceCount(Math.max(count, list.length));
    };

    const handleUserPermissionsUpdated = async (p?: UserPermissionsUpdatedEvent) => {
      qc.invalidateQueries({ queryKey: ['users'] });
      const currentUser = useAuth.getState().user;
      const targetId = p?.userId || p?.id;
      if (!currentUser || (targetId && targetId !== currentUser.id)) return;

      if (p?.deleted || p?.active === false || p?.isActive === false) {
        toast.error('Tài khoản của bạn đã bị Chủ sở hữu khóa/xóa');
        disconnectSocket();
        logoutLocal();
        qc.clear();
        nav('/login', { replace: true });
        return;
      }

      try {
        const me = (await api.get('/auth/me')).data;
        const nextUser = me?.user || me;
        if (nextUser?.id) {
          useAuth.getState().setUser(nextUser);
        }
        qc.invalidateQueries({ queryKey: ['me'] });
        qc.invalidateQueries({ queryKey: ['stores-all'] });
        if (p?.role && p.role !== currentUser.role) {
          toast.info('Quyền truy cập của bạn vừa được Chủ sở hữu cập nhật');
        }
      } catch {
        /* ignore transient refresh failure */
      }
    };

    const unsubLocal = subscribeLocalEvent((eventName, payload) => {
      if (eventName === 'sync.money') handleSyncMoney(payload);
      else if (eventName === 'notification.push') handleNotificationPush(payload);
      else if (eventName === 'order.created') handleOrderCreated(payload);
      else if (eventName === 'payment.received') handlePaymentReceived(payload);
      else if (eventName === 'table.created') handleTableCreated(payload);
      else if (eventName === 'table.opened') handleTableOpened(payload);
      else if (eventName === 'kitchen.sent') handleKitchenSent(payload);
      else if (eventName === 'table.updated') handleTableUpdated();
      else if (eventName === 'order.updated') handleOrderUpdated();
      else if (eventName === 'inventory.updated') handleInv();
    });

    if (!storeId || standaloneMode) {
      setSocketConnected(false);
      setOnlineDevices([]);
      setOnlineDeviceCount(0);
      return () => {
        cancelRefresh();
        unsubLocal();
      };
    }

    const s = connectSocket(accessToken, storeId);
    setSocketConnected(s.connected);
    const onConnect = () => {
      setSocketConnected(true);
      setOnlineDeviceCount((prev) => (prev > 0 ? prev : 1));
      queueRefresh(...DATA_CHANGED_QUERY_KEYS.map(([key]) => key));
    };
    const onDisconnect = () => {
      setSocketConnected(false);
    };
    const revoked=()=>{if(useAuth.getState().accessToken===accessToken){
      logoutLocal();qc.clear();nav('/login',{replace:true});
    }};
    s.on('session.revoked',revoked);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('sync.money', handleSyncMoney);
    s.on('notification.push', handleNotificationPush);
    s.on('order.created', handleOrderCreated);
    s.on('payment.received', handlePaymentReceived);
    s.on('table.created', handleTableCreated);
    s.on('table.opened', handleTableOpened);
    s.on('kitchen.sent', handleKitchenSent);
    s.on('table.updated', handleTableUpdated);
    s.on('inventory.updated', handleInv);
    s.on('order.updated', handleOrderUpdated);
    s.on('data.changed', handleDataChanged);
    s.on('devices.online', handleDevicesOnline);
    s.on('user.permissions.updated', handleUserPermissionsUpdated);
    return () => {
      cancelRefresh();
      unsubLocal();
      if (mirrorSaveTimerRef.current) {
        window.clearTimeout(mirrorSaveTimerRef.current);
        mirrorSaveTimerRef.current = null;
      }
      s.off('session.revoked',revoked);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('sync.money', handleSyncMoney);
      s.off('notification.push', handleNotificationPush);
      s.off('order.created', handleOrderCreated);
      s.off('payment.received', handlePaymentReceived);
      s.off('table.created', handleTableCreated);
      s.off('table.opened', handleTableOpened);
      s.off('kitchen.sent', handleKitchenSent);
      s.off('table.updated', handleTableUpdated);
      s.off('inventory.updated', handleInv);
      s.off('order.updated', handleOrderUpdated);
      s.off('data.changed', handleDataChanged);
      s.off('devices.online', handleDevicesOnline);
      s.off('user.permissions.updated', handleUserPermissionsUpdated);
    };
  }, [accessToken, storeId, standaloneMode, qc, hydrateRealtimeState, logoutLocal, nav]);

  const handleEnableSystemNotifications = async () => {
    const res = await requestBrowserNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      pushPhoneAlert({
        category: 'info',
        title: 'Đã bật thông báo hệ thống',
        body: 'Bạn sẽ nhận thông báo tức thời khi có đơn mới, mở bàn hoặc thanh toán.',
      });
    } else if (res === 'denied') {
      toast.error('Trình duyệt đang chặn thông báo — vui lòng bật lại trong cài đặt trình duyệt.');
    } else if (res === 'unsupported') {
      toast.info('Trình duyệt chưa hỗ trợ thông báo hệ thống. Bạn có thể xem lịch sử ở biểu tượng chuông.');
    }
  };

  const handleRoleSwitchClick = () => {
    if (!standaloneMode) { void logout(); return; }
    if (user?.role === 'OWNER') {
      if (standaloneMode) {
        setStaffSwitchPhone('');
        setStaffSwitchPw('');
        setStaffSwitchErr('');
        setStaffSwitchOpen(true);
        return;
      }
      void logout();
      return;
    }
    setOwnerSwitchPw('');
    setOwnerSwitchErr('');
    setOwnerSwitchOpen(true);
  };

  const submitSwitchToOwner = async (e: FormEvent) => {
    e.preventDefault();
    setOwnerSwitchErr('');
    if (!ownerSwitchPw.trim()) {
      setOwnerSwitchErr('Vui lòng nhập mật khẩu Chủ sở hữu');
      return;
    }
    setOwnerSwitchLoading(true);
    try {
      const res = standaloneMode
        ? await handleLocalRequest({
            method: 'POST',
            url: '/auth/verify-owner-password',
            data: { password: ownerSwitchPw },
          })
        : await api.post('/auth/verify-owner-password', { password: ownerSwitchPw });

      const data = res.data as {
        ok?: boolean;
        valid?: boolean;
        accessToken?: string;
        refreshToken?: string;
        user?: User;
        stores?: Store[];
      };

      if (useAuth.getState().accessToken !== accessToken) return;
      if (data.accessToken && data.user) {
        setSession(data.accessToken, data.refreshToken || refreshToken || '', data.user);
        if (data.stores?.length) setStores(data.stores);
      } else if (standaloneMode) {
        const demo = getLocalDemoSession('OWNER');
        setSession(demo.accessToken, demo.refreshToken, demo.user);
        setStores(demo.stores);
      } else if (data.user) {
        useAuth.getState().setUser(data.user);
      }

      setOwnerSwitchOpen(false);
      setOwnerSwitchPw('');
      qc.invalidateQueries();
      toast.success('Xác thực thành công — Đã chuyển sang vai trò Chủ sở hữu');
      nav('/dashboard');
    } catch (e2) {
      setOwnerSwitchErr(errMsg(e2));
    } finally {
      setOwnerSwitchLoading(false);
    }
  };

  const submitSwitchToStaff = async (e: FormEvent) => {
    e.preventDefault();
    setStaffSwitchErr('');
    if (!staffSwitchPhone.trim() || !staffSwitchPw) {
      setStaffSwitchErr('Vui lòng nhập SĐT nhân viên và mật khẩu');
      return;
    }
    setStaffSwitchLoading(true);
    try {
      const res = await handleLocalRequest({
        method: 'POST',
        url: '/auth/login',
        data: {
          identifier: staffSwitchPhone.trim(),
          phone: staffSwitchPhone.trim(),
          email: staffSwitchPhone.trim(),
          password: staffSwitchPw,
        },
      });
      const data = res.data as { accessToken: string; refreshToken: string; user: User; stores?: Store[] };
      if (useAuth.getState().accessToken !== accessToken) return;
      setSession(data.accessToken, data.refreshToken, data.user);
      if (data.stores?.length) setStores(data.stores);
      setStaffSwitchOpen(false);
      setStaffSwitchPhone('');
      setStaffSwitchPw('');
      qc.invalidateQueries();
      toast.info(`Đã chuyển sang tài khoản ${data.user.name || data.user.phone}`);
      nav('/dashboard');
    } catch (e2) {
      setStaffSwitchErr(errMsg(e2));
    } finally {
      setStaffSwitchLoading(false);
    }
  };

  const logout = () => {
    const session = useAuth.getState();
    if (session.accessToken && !session.standaloneMode) {
      // Use the captured session even if another cashier signs in immediately.
      void fetch(`${getApiBase()}/auth/logout`, {
        method: 'POST', keepalive: true,
        headers: { Authorization: `Bearer ${session.accessToken}` },
      }).catch(() => undefined);
    }
    disconnectSocket();
    logoutLocal();
    qc.clear();
    nav('/login', { replace: true });
  };

  const items = NAV.filter((n) => !n.roles || (user && n.roles.includes(user.role)));

  // Exact 4 primary routes + 5th "Thêm" tab matching Flutter Android Material 3 NavigationBar
  const mobilePrimary = MOBILE_PRIMARY_PATHS
    .map((p) => items.find((i) => i.to === p))
    .filter((x): x is NavItem => Boolean(x));
  const mobileMore = items.filter(
    (i) => !(MOBILE_PRIMARY_PATHS as readonly string[]).includes(i.to),
  );
  const isMoreRouteActive = mobileMore.some((i) => location.pathname.startsWith(i.to));

  const roleMeta = ROLE_META[user?.role || 'CASHIER'] || ROLE_META.CASHIER;
  const switchBtnLabel =
    !standaloneMode ? 'Đổi tài khoản' : user?.role === 'OWNER' ? 'Sang Nhân viên' : 'Sang Chủ sở hữu';

  const switchToOnlineLogin = logout;

  const liveDeviceCount = Math.max(onlineDeviceCount, onlineDevices.length, socketConnected ? 1 : 0);
  const displayedDevices: OnlineDeviceInfo[] =
    onlineDevices.length > 0
      ? onlineDevices
      : socketConnected && user
        ? [{ userId: user.id, name: user.name || user.phone || user.email, role: user.role }]
        : [];

  const closeAllMobileSheets = () => {
    setNotifOpen(false);
    setDevicesOpen(false);
    setMoreOpen(false);
    setAccountOpen(false);
  };

  const renderNotificationsBody = () => (
    <>
      {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
        <div className="border-b border-amber-200/80 bg-amber-50 px-4 py-2.5">
          <button
            type="button"
            onClick={handleEnableSystemNotifications}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-red-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:from-brand-700 hover:to-red-700 active:scale-[0.99]"
          >
            <IconBell size={15} />
            <span>Bật thông báo đẩy trên thiết bị</span>
          </button>
        </div>
      )}

      {notifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
          <div className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
            <IconBell size={22} />
          </div>
          <div className="text-sm font-semibold text-slate-600">Chưa có thông báo nào</div>
          <p className="mt-0.5 text-xs text-slate-400">
            Mọi đơn mới, mở bàn và thanh toán sẽ hiện ngay tại đây
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {notifications.map((n,index) => (
            <div key={n.id}>
            {(!index || new Date(n.createdAt).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}) !== new Date(notifications[index-1].createdAt).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})) &&
              <h3 className="bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">{new Date(n.createdAt).toLocaleDateString('vi-VN',{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Asia/Ho_Chi_Minh'})}</h3>}
            <button
              type="button"
              onClick={() => {
                if (!n.read) changeInbox('read',n.id);
                if (n.receipt) setReceiptId(old=>old===n.id?'':n.id);
              }}
              aria-expanded={n.receipt ? receiptId===n.id : undefined}
              className={`flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50 active:bg-slate-100/70 ${
                !n.read ? 'bg-brand-50/40' : 'bg-white'
              }`}
            >
              <NotifTypeIcon type={n.type} />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="break-words text-[13px] font-bold leading-snug text-slate-900">
                    {n.title}
                  </span>
                  {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-600" />}
                </div>
                <p className="mt-0.5 whitespace-normal break-words text-xs leading-relaxed text-slate-600">
                  {n.message}
                </p>
                {n.receipt && <>
                  <span className="mt-2 block text-xs font-bold text-brand-700">{receiptId===n.id?'Thu gọn ▴':'Xem món và số tiền ▾'}</span>
                  {receiptId===n.id && <span className="mt-2 block whitespace-pre-line break-words rounded-xl border bg-white p-3 text-sm tabular-nums text-slate-800">{n.receipt}</span>}
                </>}
                <div className="mt-1 text-[11px] font-medium text-slate-400 tabular-nums">
                  {dt(n.createdAt)}
                </div>
              </div>
            </button></div>
          ))}
        </div>
      )}
    </>
  );

  const renderDevicesBody = () => (
    <>
      <div className="divide-y divide-slate-100">
        {displayedDevices.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-400">
            Đang chờ danh sách thiết bị từ máy chủ...
          </div>
        ) : (
          displayedDevices.map((d, idx) => {
            const displayName = d.name || d.userName || d.phone || d.email || `Thiết bị #${idx + 1}`;
            const isMe = Boolean(user?.id && d.userId === user.id);
            const dRole = (d.role as Role) || 'CASHIER';
            const dRoleMeta = ROLE_META[dRole] || ROLE_META.CASHIER;
            return (
              <div
                key={d.socketId || d.id || `${d.userId || 'dev'}-${idx}`}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${dRoleMeta.avatarCls}`}
                  >
                    {getInitials(displayName, d.phone)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">{displayName}</div>
                    <div className="truncate text-xs text-slate-500">
                      {dRoleMeta.label}
                      {d.deviceName || d.device || d.phone ? ` • ${d.deviceName || d.device || d.phone}` : ''}
                    </div>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    isMe
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isMe ? 'Máy này' : 'Online'}
                </span>
              </div>
            );
          })
        )}
      </div>
      <div className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-500">
        Máy chủ: <span className="break-all font-mono text-slate-700">{getApiRoot() || window.location.host}</span>
      </div>
    </>
  );

  return (
    <div className="flex h-[100dvh] w-full max-w-[100vw] overflow-x-hidden bg-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex ${collapsed ? 'w-16' : 'w-60'} shrink-0 flex-col bg-stone-950 text-stone-200 transition-all`}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-3 py-3">
          {collapsed ? (
            <img
              src={`${import.meta.env.BASE_URL}logo.jpg`}
              alt="Quán Thịt"
              className="mx-auto h-9 w-9 rounded-xl bg-white p-0.5 object-contain shadow-sm"
            />
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={`${import.meta.env.BASE_URL}logo.jpg`}
                alt="Quán Thịt"
                className="h-10 w-10 shrink-0 rounded-xl bg-white p-0.5 object-contain shadow-sm"
              />
              <div className="min-w-0">
                <div className="truncate text-base font-extrabold tracking-tight text-white">QUÁN THỊT</div>
                <div className="truncate text-[10px] font-semibold tracking-wider text-red-300/90">SINCE 2020 • POS</div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-white"
            title="Thu gọn menu"
          >
            <IconMore size={18} />
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {items.map((n) => {
            const Icon = n.Icon;
            return (
              <NavLink
                key={n.to}
                to={n.to}
                title={n.label}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 truncate rounded-xl px-3 py-2 text-sm font-medium transition ${
                    collapsed ? 'justify-center px-0' : ''
                  } ${
                    isActive
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-stone-300 hover:bg-stone-800/80 hover:text-white'
                  }`
                }
              >
                <Icon size={18} />
                {!collapsed && <span className="truncate">{n.label}</span>}
              </NavLink>
            );
          })}
        </nav>
        {!collapsed && (
          <div className="border-t border-stone-800 p-3 text-[11px] text-stone-400">
            <div className="font-semibold text-stone-300">MB Bank VietQR</div>
            <div className="font-mono text-orange-300">6522082003 • BUI VAN DAT</div>
          </div>
        )}
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Offline Mode Banner (Desktop & Mobile) */}
        {standaloneMode && (
          <button
            type="button"
            onClick={switchToOnlineLogin}
            className="flex w-full flex-wrap items-center justify-center gap-1.5 bg-orange-500 px-3 py-1.5 text-center text-[11px] font-semibold text-white shadow-sm transition hover:bg-orange-600 sm:text-xs"
          >
            <IconAlert size={14} />
            <span>Chế độ Offline — chỉ lưu trên máy này.</span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-orange-700 shadow-sm">
              Đăng nhập chung
            </span>
          </button>
        )}

        {/* ==================== MOBILE NATIVE iOS APPBAR (Match Android Flutter 1-to-1) ==================== */}
        <header className="pt-safe sticky top-0 z-30 border-b border-[#F3DFDC] bg-[#FFF9F7]/95 backdrop-blur-md md:hidden">
          <div className="flex h-[56px] items-center justify-between gap-2 px-3">
            {/* Left: Logo + Title + Role Pill + Live Sync Pill */}
            <div className="flex min-w-0 items-center gap-2">
              <img
                src={`${import.meta.env.BASE_URL}logo.jpg`}
                alt="Quán Thịt"
                className="h-[34px] w-[34px] shrink-0 rounded-xl border border-[#F3DFDC] bg-white p-0.5 object-contain shadow-sm"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[14px] font-extrabold leading-tight tracking-tight text-slate-900">
                    Quán Thịt
                  </span>
                  <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold leading-none ${roleMeta.badgeCls}`}>
                    {roleMeta.label}
                  </span>
                </div>
                {standaloneMode ? (
                  <button
                    type="button"
                    onClick={switchToOnlineLogin}
                    className="mt-1 inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold leading-none text-orange-800"
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-500" />
                    <span className="truncate">Offline • Kết nối lại</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      closeAllMobileSheets();
                      setDevicesOpen(true);
                    }}
                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold leading-none text-emerald-800 active:opacity-75"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        !online
                          ? 'bg-red-500'
                          : socketConnected
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                      }`}
                    />
                    <span className="truncate">
                      {!online
                        ? 'Mất mạng'
                        : socketConnected
                          ? `Đồng bộ • ${liveDeviceCount} máy`
                          : 'Đang kết nối...'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Right: Notification Bell + Speaker (read-only for CASHIER) + Account */}
            <div className="flex shrink-0 items-center gap-1.5">
              {pending > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    syncNow()
                      .then((n) => n && toast.success(`Đã đồng bộ ${n} đơn`))
                      .catch(() => toast.error('Đồng bộ thất bại'))
                  }
                  aria-label="Đồng bộ đơn chờ"
                  className="flex h-8 items-center gap-1 rounded-full bg-amber-100 px-2 text-[10.5px] font-bold text-amber-800 active:scale-95"
                >
                  <IconRefresh size={12} />
                  <span>{pending}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  closeAllMobileSheets();
                  setNotifOpen(true);
                }}
                aria-label="Thông báo"
                className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[#FDF2F0] text-slate-800 transition active:scale-95"
              >
                <IconBell size={18} />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-[#FFF9F7]">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (user?.role === 'CASHIER') {
                    toast.info('Nhân viên chỉ được xem trạng thái Loa báo tiền');
                    return;
                  }
                  toggleSpeaker();
                }}
                aria-label={speakerEnabled ? 'Loa báo tiền đang bật' : 'Loa báo tiền đang tắt'}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95 ${
                  speakerEnabled
                    ? 'bg-orange-50 text-orange-600 ring-1 ring-orange-200'
                    : 'bg-slate-100 text-slate-400'
                }`}
              >
                {speakerEnabled ? <IconSpeaker size={18} /> : <IconSpeakerOff size={18} />}
              </button>

              <button
                type="button"
                onClick={() => {
                  closeAllMobileSheets();
                  setAccountOpen(true);
                }}
                aria-label="Tài khoản"
                className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-extrabold transition active:scale-95 ${roleMeta.avatarCls}`}
              >
                {getInitials(user?.name, user?.phone || user?.email)}
              </button>
            </div>
          </div>
        </header>

        {/* ==================== DESKTOP HEADER ==================== */}
        <header className="hidden border-b border-slate-200/80 bg-white shadow-sm md:block">
          <div className="flex flex-wrap items-center gap-2.5 px-4 py-2.5">
            <select
              className="input w-56 py-1.5 text-sm font-medium"
              value={storeId ?? ''}
              onChange={(e) => {
                setStoreId(e.target.value);
                qc.invalidateQueries();
              }}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            {standaloneMode ? (
              <button
                type="button"
                onClick={switchToOnlineLogin}
                className="inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-800 ring-1 ring-orange-300 transition hover:bg-orange-200"
              >
                <span className="h-2 w-2 rounded-full bg-orange-500" />
                <span>Offline</span>
              </button>
            ) : (
              <div className="relative" ref={devicesRef}>
                <button
                  type="button"
                  onClick={() => setDevicesOpen((o) => !o)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    !online
                      ? 'bg-red-50 text-red-700 ring-1 ring-red-200'
                      : socketConnected
                        ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100'
                        : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100'
                  }`}
                  title="Xem danh sách các thiết bị đang đồng bộ trực tiếp"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      !online ? 'bg-red-500' : socketConnected ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {!online
                      ? 'Mất mạng'
                      : socketConnected
                        ? `Đồng bộ • ${liveDeviceCount} máy`
                        : 'Đang kết nối...'}
                  </span>
                </button>

                {devicesOpen && (
                  <div className="absolute left-0 z-50 mt-2 hidden w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl md:block">
                    <div className="flex items-center justify-between border-b border-slate-100 bg-emerald-50/70 px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                        <IconWifi size={15} />
                        Đang đồng bộ ({liveDeviceCount} máy)
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700">
                        {socketConnected ? 'Realtime' : 'Đang kết nối lại'}
                      </span>
                    </div>
                    <div className="max-h-72 overflow-y-auto">{renderDevicesBody()}</div>
                  </div>
                )}
              </div>
            )}

            {pending > 0 && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800"
                onClick={() =>
                  syncNow()
                    .then((n) => n && toast.success(`Đã đồng bộ ${n} đơn`))
                    .catch(() => toast.error('Đồng bộ thất bại'))
                }
              >
                <IconRefresh size={13} />
                <span>{pending} chờ sync</span>
              </button>
            )}

            <div className="ml-auto flex items-center gap-2">
              {/* Desktop Notification Popover */}
              <div className="relative" ref={notifRef}>
                <button
                  type="button"
                  className="btn-outline relative h-9 w-9 p-0"
                  onClick={() => setNotifOpen((o) => !o)}
                  title="Trung tâm thông báo"
                >
                  <IconBell size={18} />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white shadow">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 z-50 mt-2 hidden w-96 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl md:block">
                    <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
                      <span className="text-sm font-bold text-slate-900">
                        Thông báo
                      </span>
                      <div className="flex items-center gap-3 text-xs">
                        {unreadCount > 0 && (
                          <button type="button" className="font-semibold text-brand-600 hover:underline" onClick={markAllRead}>
                            Đọc hết
                          </button>
                        )}
                        {notifications.length > 0 && (
                          <button type="button" className="text-slate-500 hover:text-red-600 hover:underline" onClick={clearNotifications}>
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="max-h-96 overflow-y-auto">{renderNotificationsBody()}</div>
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`btn h-9 px-3 text-xs ${
                  speakerEnabled
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : 'btn-outline'
                }`}
                onClick={toggleSpeaker}
                title="Loa báo tiền (Loa Heo Vàng)"
              >
                {speakerEnabled ? <IconSpeaker size={16} /> : <IconSpeakerOff size={16} />}
                <span>{speakerEnabled ? 'Loa bật' : 'Loa tắt'}</span>
              </button>

              <div className="hidden items-center gap-2 lg:flex">
                <span className="max-w-[150px] truncate text-sm font-semibold text-slate-700">
                  {user?.name || user?.phone || user?.email}
                </span>
                <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${roleMeta.badgeCls}`}>
                  {roleMeta.label}
                </span>
              </div>

              <button
                type="button"
                className={`h-9 px-3 text-xs ${
                  user?.role === 'OWNER'
                    ? 'btn-outline'
                    : 'btn border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100'
                }`}
                onClick={handleRoleSwitchClick}
              >
                <IconShield size={15} />
                <span>{switchBtnLabel}</span>
              </button>

              <button type="button" className="btn-outline h-9 px-3 text-xs" onClick={logout}>
                <IconLogout size={15} />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </header>

        {/* Desktop Live Synchronized Money Bar */}
        {storeId && (
          <div className="hidden flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-brand-100 bg-gradient-to-r from-brand-50/80 via-white to-emerald-50/70 px-4 py-1.5 text-xs md:flex">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                <span>Hôm nay:</span>
                <b className="text-sm font-extrabold text-brand-700 tabular-nums">{money(moneySync.todayRevenue)}</b>
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-700">
                Tiền mặt: <b className="text-emerald-700 tabular-nums">{money(moneySync.todayCash)}</b>
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-700">
                VietQR: <b className="text-sky-700 tabular-nums">{money(moneySync.todayVietQr)}</b>
              </span>
              {moneySync.todayCard > 0 && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="text-slate-700">
                    Thẻ: <b className="tabular-nums">{money(moneySync.todayCard)}</b>
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {moneySync.pendingTakeawayCount > 0 && (
                <button
                  type="button"
                  onClick={() => nav('/tables?tab=takeaway')}
                  className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-brand-700"
                >
                  <span>{moneySync.pendingTakeawayCount} Mang về chờ</span>
                </button>
              )}
              <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200">
                Đồng bộ {roleMeta.short}
              </span>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#FFF9F7] p-3 pb-24 sm:p-4 md:bg-slate-100 md:pb-4">
          {storeId ? (
            <Outlet />
          ) : (
            <div className="card">
              Chưa có chi nhánh. Vui lòng tạo chi nhánh trong mục Chi nhánh.
              {(user?.role === 'OWNER' || user?.role === 'MANAGER') && <Outlet />}
            </div>
          )}
        </main>
      </div>

      {/* ==================== NATIVE 5-TAB BOTTOM NAVIGATION (MATCH FLUTTER MATERIAL 3) ==================== */}
      <nav
        aria-label="Điều hướng chính"
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-[#F4D9D7] bg-[#FDEEEE]/95 backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-5 items-center px-1.5 pt-1.5 pb-1">
          {mobilePrimary.map((n) => {
            const Icon = n.Icon;
            const isTables = n.to === '/tables';
            return (
              <NavLink
                key={n.to}
                to={n.to}
                onClick={closeAllMobileSheets}
                className="group flex flex-col items-center justify-center py-0.5"
              >
                {({ isActive }) => (
                  <>
                    <div
                      className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
                        isActive
                          ? 'bg-[#FADAD8] text-[#B91C1C]'
                          : 'text-slate-700 group-active:bg-[#FADAD8]/60'
                      }`}
                    >
                      <Icon size={20} strokeWidth={isActive ? 2.2 : 1.85} />
                      {isTables && activeTableBadge > 0 && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-600 px-1 text-[9px] font-extrabold leading-none text-white ring-2 ring-[#FDEEEE]">
                          {activeTableBadge > 99 ? '99+' : activeTableBadge}
                        </span>
                      )}
                    </div>
                    <span
                      className={`mt-0.5 max-w-full truncate text-[10.5px] leading-tight ${
                        isActive ? 'font-bold text-[#B91C1C]' : 'font-medium text-slate-700'
                      }`}
                    >
                      {n.shortLabel}
                    </span>
                  </>
                )}
              </NavLink>
            );
          })}

          {/* 5th Tab: Thêm */}
          <button
            type="button"
            onClick={() => {
              const next = !moreOpen;
              closeAllMobileSheets();
              setMoreOpen(next);
            }}
            className="group flex flex-col items-center justify-center py-0.5"
          >
            <div
              className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
                moreOpen || isMoreRouteActive
                  ? 'bg-[#FADAD8] text-[#B91C1C]'
                  : 'text-slate-700 group-active:bg-[#FADAD8]/60'
              }`}
            >
              <IconMore size={20} strokeWidth={moreOpen || isMoreRouteActive ? 2.2 : 1.85} />
            </div>
            <span
              className={`mt-0.5 max-w-full truncate text-[10.5px] leading-tight ${
                moreOpen || isMoreRouteActive ? 'font-bold text-[#B91C1C]' : 'font-medium text-slate-700'
              }`}
            >
              Thêm
            </span>
          </button>
        </div>
      </nav>

      <IosInstallPrompt />

      {/* ==================== MOBILE BOTTOM SHEET: NOTIFICATIONS ==================== */}
      {notifOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end bg-black/45 backdrop-blur-[2px] md:hidden"
          onClick={() => setNotifOpen(false)}
        >
          <div
            className="animate-sheet-up pb-safe flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 justify-center pt-2.5 pb-1">
              <span className="h-1.5 w-10 rounded-full bg-slate-300" />
            </div>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <h2 className="truncate text-base font-extrabold text-slate-900">
                  Thông báo
                </h2>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 active:scale-95"
                  >
                    <IconCheck size={13} />
                    <span>Đọc hết</span>
                  </button>
                )}
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={clearNotifications}
                    className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 active:scale-95"
                  >
                    Xóa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  aria-label="Đóng thông báo"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:scale-95"
                >
                  <IconX size={17} />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {renderNotificationsBody()}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MOBILE BOTTOM SHEET: ONLINE DEVICES ==================== */}
      {devicesOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end bg-black/45 backdrop-blur-[2px] md:hidden"
          onClick={() => setDevicesOpen(false)}
        >
          <div
            className="animate-sheet-up pb-safe flex max-h-[80dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 justify-center pt-2.5 pb-1">
              <span className="h-1.5 w-10 rounded-full bg-slate-300" />
            </div>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <IconWifi size={17} />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-extrabold text-slate-900">
                    Đang đồng bộ ({liveDeviceCount} máy)
                  </h2>
                  <p className="text-xs font-medium text-emerald-600">
                    {socketConnected ? 'Kết nối thời gian thực (Realtime)' : 'Đang kết nối lại...'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDevicesOpen(false)}
                aria-label="Đóng"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:scale-95"
              >
                <IconX size={17} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {renderDevicesBody()}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MOBILE BOTTOM SHEET: QUICK ACCOUNT ==================== */}
      {accountOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end bg-black/45 backdrop-blur-[2px] md:hidden"
          onClick={() => setAccountOpen(false)}
        >
          <div
            className="animate-sheet-up pb-safe flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 justify-center pt-2.5 pb-1">
              <span className="h-1.5 w-10 rounded-full bg-slate-300" />
            </div>
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-extrabold ${roleMeta.avatarCls}`}>
                  {getInitials(user?.name, user?.phone || user?.email)}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-base font-extrabold text-slate-900">
                    {user?.name || user?.phone || user?.email}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${roleMeta.badgeCls}`}>
                      {roleMeta.label}
                    </span>
                    {user?.phone && <span className="truncate text-xs text-slate-500">{user.phone}</span>}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAccountOpen(false)}
                aria-label="Đóng"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:scale-95"
              >
                <IconX size={17} />
              </button>
            </div>

            <div className="space-y-3 overflow-y-auto p-4">
              {stores.length > 0 && (
                <div>
                  <label className="label">Chi nhánh đang làm việc</label>
                  <select
                    className="input font-semibold text-slate-800"
                    value={storeId ?? ''}
                    onChange={(e) => {
                      setStoreId(e.target.value);
                      qc.invalidateQueries();
                      setAccountOpen(false);
                    }}
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50/70">
                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    nav('/settings');
                  }}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-slate-800 active:bg-slate-100"
                >
                  <span className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-slate-600 shadow-sm ring-1 ring-slate-200/70">
                      <IconSettings size={17} />
                    </span>
                    <span>Cài đặt cửa hàng &amp; Loa</span>
                  </span>
                  <IconChevronRight size={17} className="text-slate-400" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    handleRoleSwitchClick();
                  }}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-amber-800 active:bg-amber-50"
                >
                  <span className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                      <IconShield size={17} />
                    </span>
                    <span>{switchBtnLabel}</span>
                  </span>
                  <IconChevronRight size={17} className="text-amber-500" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    void logout();
                  }}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-red-600 active:bg-red-50"
                >
                  <span className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-red-100 text-red-600">
                      <IconLogout size={17} />
                    </span>
                    <span>Đăng xuất</span>
                  </span>
                  <IconChevronRight size={17} className="text-red-400" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MOBILE BOTTOM SHEET: "THÊM" GRID ==================== */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end bg-black/45 backdrop-blur-[2px] md:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="animate-sheet-up pb-safe flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 justify-center pt-2.5 pb-1">
              <span className="h-1.5 w-10 rounded-full bg-slate-300" />
            </div>
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src={`${import.meta.env.BASE_URL}logo.jpg`}
                  alt="Quán Thịt"
                  className="h-9 w-9 shrink-0 rounded-xl border border-slate-200 bg-white p-0.5 object-contain shadow-sm"
                />
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-extrabold text-slate-900">Tính năng mở rộng</div>
                  <div className="truncate text-xs text-slate-500">
                    {user?.name || user?.phone} • {roleMeta.label}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:scale-95"
                onClick={() => setMoreOpen(false)}
              >
                <IconX size={17} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
              <div className="grid grid-cols-3 gap-2.5">
                {mobileMore.map((n) => {
                  const Icon = n.Icon;
                  const active = location.pathname.startsWith(n.to);
                  return (
                    <button
                      key={n.to}
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        nav(n.to);
                      }}
                      className={`flex flex-col items-center justify-center rounded-2xl border p-3 text-center transition active:scale-[0.97] ${
                        active
                          ? 'border-brand-300 bg-brand-50/70 text-brand-700'
                          : 'border-slate-200/80 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <span className={`mb-2 flex h-10 w-10 items-center justify-center rounded-xl ${n.tint}`}>
                        <Icon size={20} />
                      </span>
                      <span className="line-clamp-2 text-[11.5px] font-bold leading-tight">
                        {n.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3.5">
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    handleRoleSwitchClick();
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-bold text-amber-800 active:scale-[0.98]"
                >
                  <IconShield size={16} />
                  <span className="truncate">{switchBtnLabel}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    void logout();
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700 active:scale-[0.98]"
                >
                  <IconLogout size={16} />
                  <span className="truncate">Đăng xuất</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Secure Modal: Nhập Mật khẩu Chủ sở hữu để chuyển từ Nhân viên -> Chủ sở hữu */}
      <Modal
        open={ownerSwitchOpen}
        onClose={() => setOwnerSwitchOpen(false)}
        title="Nhập Mật khẩu Chủ sở hữu"
        width="max-w-sm"
      >
        <form onSubmit={submitSwitchToOwner} className="space-y-3">
          <p className="text-xs leading-relaxed text-slate-600">
            Để chuyển sang quyền <b className="text-slate-900">Chủ sở hữu</b>, vui lòng nhập mật khẩu riêng của Chủ sở hữu.
          </p>
          <div>
            <label className="label">Mật khẩu Chủ sở hữu</label>
            <input
              type="password"
              className="input font-mono"
              required
              autoFocus
              placeholder="Nhập mật khẩu riêng của Chủ sở hữu..."
              value={ownerSwitchPw}
              onChange={(e) => setOwnerSwitchPw(e.target.value)}
            />
          </div>
          {ownerSwitchErr && (
            <div className="rounded-xl bg-red-50 p-2.5 text-xs font-semibold text-red-600">{ownerSwitchErr}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-outline" onClick={() => setOwnerSwitchOpen(false)}>
              Huỷ
            </button>
            <button type="submit" className="btn-primary" disabled={ownerSwitchLoading}>
              {ownerSwitchLoading ? 'Đang xác thực...' : 'Xác nhận chuyển quyền'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Chuyển từ Chủ sở hữu -> Đăng nhập Nhân viên (Offline) */}
      <Modal
        open={staffSwitchOpen}
        onClose={() => setStaffSwitchOpen(false)}
        title="Chuyển sang tài khoản Nhân viên"
        width="max-w-sm"
      >
        <form onSubmit={submitSwitchToStaff} className="space-y-3">
          <p className="text-xs leading-relaxed text-slate-600">
            Đăng nhập bằng SĐT nhân viên do Chủ sở hữu tạo để giao ca bán hàng (nhân viên sẽ không thể quay lại quyền Chủ nếu không có mật khẩu Chủ sở hữu).
          </p>
          <div>
            <label className="label">Số điện thoại nhân viên</label>
            <input
              className="input font-mono font-semibold"
              inputMode="tel"
              required
              autoFocus
              placeholder="Nhập SĐT nhân viên do Chủ quán tạo"
              value={staffSwitchPhone}
              onChange={(e) => setStaffSwitchPhone(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Mật khẩu nhân viên</label>
            <input
              type="password"
              className="input font-mono"
              required
              placeholder="Nhập mật khẩu"
              value={staffSwitchPw}
              onChange={(e) => setStaffSwitchPw(e.target.value)}
            />
          </div>
          {staffSwitchErr && (
            <div className="rounded-xl bg-red-50 p-2.5 text-xs font-semibold text-red-600">{staffSwitchErr}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-outline" onClick={() => setStaffSwitchOpen(false)}>
              Huỷ
            </button>
            <button type="submit" className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={staffSwitchLoading}>
              {staffSwitchLoading ? 'Đang chuyển...' : 'Chuyển sang Nhân viên'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
