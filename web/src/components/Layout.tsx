import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, getApiRoot, listOf } from '../lib/api';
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
import { playNotificationChime, RealtimeEventPayload, subscribeLocalEvent } from '../lib/realtimeBus';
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

const ROLE_BADGE: Record<Role, { label: string; cls: string }> = {
  OWNER: { label: '👑 Chủ sở hữu', cls: 'bg-amber-100 text-amber-800 border border-amber-200' },
  MANAGER: { label: '🛡️ Quản lý', cls: 'bg-blue-100 text-blue-800 border border-blue-200' },
  CASHIER: { label: '👤 Nhân viên', cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200' },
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
  ['suppliers'],
  ['purchase-orders'],
] as const;

function roleEmoji(role?: string): string {
  if (role === 'OWNER') return '👑';
  if (role === 'MANAGER') return '🛡️';
  return '👤';
}

const NOTIF_ICON: Record<NotificationType, string> = {
  payment: '💰',
  order: '🧾',
  product: '📦',
  error: '⚠️',
  info: '🔔',
};

const NAV: { to: string; icon: string; label: string; shortLabel: string; roles?: Role[] }[] = [
  { to: '/dashboard', icon: '🏠', label: '🏠 Tổng quan', shortLabel: 'Tổng quan' },
  { to: '/tables', icon: '🍽️', label: '🍽️ Sơ đồ bàn', shortLabel: 'Sơ đồ bàn' },
  { to: '/pos', icon: '🛒', label: '🛒 Bán hàng POS', shortLabel: 'Bán hàng' },
  { to: '/orders', icon: '🧾', label: '🧾 Đơn hàng', shortLabel: 'Đơn hàng' },
  { to: '/finance', icon: '💰', label: '💰 Thu chi & Lương', shortLabel: 'Thu chi', roles: ['OWNER', 'MANAGER'] },
  { to: '/einvoice', icon: '📑', label: '📑 Hóa đơn điện tử', shortLabel: 'HĐĐT', roles: ['OWNER', 'MANAGER'] },
  { to: '/products', icon: '🥩', label: '🥩 Thực đơn / Món', shortLabel: 'Thực đơn', roles: ['OWNER', 'MANAGER'] },
  { to: '/categories', icon: '🗂️', label: '🗂️ Danh mục', shortLabel: 'Danh mục', roles: ['OWNER', 'MANAGER'] },
  { to: '/inventory', icon: '🏬', label: '🏬 Tồn kho', shortLabel: 'Tồn kho', roles: ['OWNER', 'MANAGER'] },
  { to: '/purchase-orders', icon: '📥', label: '📥 Nhập hàng', shortLabel: 'Nhập hàng', roles: ['OWNER', 'MANAGER'] },
  { to: '/suppliers', icon: '🚚', label: '🚚 Nhà cung cấp', shortLabel: 'NCC', roles: ['OWNER', 'MANAGER'] },
  { to: '/customers', icon: '👥', label: '👥 Khách hàng', shortLabel: 'Khách hàng' },
  { to: '/debts', icon: '💳', label: '💳 Công nợ', shortLabel: 'Công nợ', roles: ['OWNER', 'MANAGER'] },
  { to: '/promotions', icon: '🎁', label: '🎁 Khuyến mãi', shortLabel: 'KM', roles: ['OWNER', 'MANAGER'] },
  { to: '/shifts', icon: '⏱️', label: '⏱️ Ca làm việc', shortLabel: 'Ca làm' },
  { to: '/reports', icon: '📊', label: '📊 Báo cáo', shortLabel: 'Báo cáo', roles: ['OWNER', 'MANAGER'] },
  { to: '/bank-accounts', icon: '🏦', label: '🏦 Tài khoản NH', shortLabel: 'Ngân hàng', roles: ['OWNER'] },
  { to: '/users', icon: '🔑', label: '🔑 Nhân viên', shortLabel: 'Nhân viên', roles: ['OWNER', 'MANAGER'] },
  { to: '/stores', icon: '🏪', label: '🏪 Chi nhánh', shortLabel: 'Chi nhánh', roles: ['OWNER'] },
  { to: '/settings', icon: '⚙️', label: '⚙️ Cài đặt', shortLabel: 'Cài đặt' },
];

export default function Layout() {
  const { user, storeId, stores, setStores, setStoreId, setSession, accessToken, logoutLocal, refreshToken, standaloneMode } = useAuth();
  const { speakerEnabled, toggleSpeaker } = useSettings();
  const { items: notifications, markRead, markAllRead, clear: clearNotifications } = useNotifications();
  const moneySync = useMoneySync();
  const nav = useNavigate();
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

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!devicesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (devicesRef.current && !devicesRef.current.contains(e.target as Node)) {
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
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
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
      setStores(s);
      return s;
    },
  });
  useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const me = (await api.get('/auth/me')).data;
      useAuth.getState().setUser(me.user || me);
      return me;
    },
  });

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

  const hydrateRealtimeState = useCallback(async () => {
    if (!accessToken || !storeId) return;
    try {
      const res = await api.get('/sync/realtime-state', { params: { storeId } });
      const d = res.data as SyncMoneyEvent & {
        money?: SyncMoneyEvent;
        notifications?: AppNotification[];
      };
      const m: SyncMoneyEvent | undefined = d?.money || d;
      if (m) {
        useMoneySync.getState().setSnapshot({
          storeId,
          todayRevenue: Number(m.todayRevenue ?? m.revenue ?? 0),
          todayCash: Number(m.todayCash ?? m.cash ?? 0),
          todayVietQr: Number(m.todayVietQr ?? m.vietqr ?? 0),
          todayCard: Number(m.todayCard ?? m.card ?? 0),
          todayOrderCount: Number(m.todayOrderCount ?? m.orderCount ?? 0),
          provisionalTotal: Number(m.provisionalTotal ?? 0),
          activeTableCount: Number(m.activeTableCount ?? 0),
          pendingTakeawayCount: Number(m.pendingTakeawayCount ?? 0),
          updatedAt: m.updatedAt || m.at || new Date().toISOString(),
        });
      }
      if (Array.isArray(d?.notifications) && d.notifications.length > 0) {
        useNotifications.getState().hydrate(d.notifications);
      }
    } catch {
      /* ignore hydration errors when backend/offline unavailable */
    }
  }, [accessToken, storeId]);

  useEffect(() => {
    void hydrateRealtimeState();
  }, [hydrateRealtimeState]);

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

    const handleSyncMoney = (p: SyncMoneyEvent | RealtimeEventPayload) => {
      if (p.storeId && storeId && p.storeId !== storeId) return;
      const snap = p as SyncMoneyEvent;
      useMoneySync.getState().setSnapshot({
        storeId: snap.storeId || storeId || undefined,
        todayRevenue: snap.todayRevenue ?? snap.revenue,
        todayCash: snap.todayCash ?? snap.cash,
        todayVietQr: snap.todayVietQr ?? snap.vietqr,
        todayCard: snap.todayCard ?? snap.card,
        todayOrderCount: snap.todayOrderCount ?? snap.orderCount,
        provisionalTotal: snap.provisionalTotal,
        activeTableCount: snap.activeTableCount,
        pendingTakeawayCount: snap.pendingTakeawayCount,
        lastPaymentAmount: snap.lastPaymentAmount,
        lastPaymentMethod: snap.lastPaymentMethod,
        lastOrderCode: snap.lastOrderCode,
        updatedAt: snap.updatedAt || snap.at || new Date().toISOString(),
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
    };

    const handleNotificationPush = (p: NotificationPushEvent | RealtimeEventPayload) => {
      const dedupId = p.id || `${p.title || ''}:${p.orderCode || p.orderId || ''}:${p.amount || ''}`;
      if (isDuplicate('notification.push', dedupId)) return;

      const title = p.title || 'Thông báo mới';
      const body = p.body || p.message || '';
      const category: HeadsUpCategory =
        p.category ||
        (p.type === 'payment' ? 'payment' : p.type === 'order' ? 'order' : 'info');
      const actor = 'actorName' in p ? p.actorName : 'createdByName' in p ? p.createdByName : undefined;
      const amount = Number(p.amount ?? 0);

      // Voice announcement for payment notifications on ALL devices (Owner, Manager & Staff)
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
      void hydrateRealtimeState();
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    };

    const handlePaymentReceived = (p: PaymentReceived | RealtimeEventPayload) => {
      if (isDuplicate('payment.received', p.orderId || p.orderCode)) return;
      const amt = Number(p.amount ?? ('total' in p ? p.total : 0) ?? 0);
      if (!isDuplicate('voice.payment', `${p.orderId || p.orderCode || ''}:${Math.round(amt)}`)) {
        announcePayment(amt, p.speechText, false, p.orderId || p.orderCode);
      }
      useMoneySync.getState().applyPaymentDelta({
        amount: amt,
        method: p.method,
        orderCode: p.orderCode,
        storeId: 'storeId' in p ? p.storeId : storeId || undefined,
      });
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
      void hydrateRealtimeState();
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['einvoices'] });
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
      qc.invalidateQueries({ queryKey: ['tables'] });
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
      void hydrateRealtimeState();
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    };

    const handleKitchenSent = (p: RealtimeEventPayload) => {
      if (isDuplicate('kitchen.sent', `${p.orderId || p.orderCode}:${p.at || ''}`)) return;
      playNotificationChime();
      const message = p.message || `🍳 Đã gửi bếp ${p.tableName || ''} (#${p.orderCode || ''})`;
      useNotifications.getState().add({ title: 'Phiếu bếp mới', message, type: 'order' });
      toast.info(message, { skipNotif: true });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
    };

    const handleTableUpdated = () => {
      void hydrateRealtimeState();
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
    };

    const handleInv = () => qc.invalidateQueries({ queryKey: ['inventory'] });
    const handleOrderUpdated = () => {
      void hydrateRealtimeState();
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
    };

    const handleDataChanged = (_p?: DataChangedEvent) => {
      for (const key of DATA_CHANGED_QUERY_KEYS) {
        qc.invalidateQueries({ queryKey: [...key] });
      }
      void hydrateRealtimeState();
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

    // 1) Local BroadcastChannel / storage listener (zero-delay cross-tab even in Offline mode)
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

    // 2) Socket.IO listener (when connected to backend)
    if (!storeId || standaloneMode) {
      setSocketConnected(false);
      setOnlineDevices([]);
      setOnlineDeviceCount(0);
      return () => {
        unsubLocal();
      };
    }

    const s = connectSocket(accessToken, storeId);
    setSocketConnected(s.connected);
    const onConnect = () => {
      setSocketConnected(true);
      setOnlineDeviceCount((prev) => (prev > 0 ? prev : 1));
      void hydrateRealtimeState();
    };
    const onDisconnect = () => {
      setSocketConnected(false);
    };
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
      unsubLocal();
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
        title: 'Đã bật thông báo hệ thống 🔔',
        body: 'Bạn sẽ nhận thông báo tức thời khi có đơn mới, mở bàn hoặc thanh toán.',
      });
    } else if (res === 'denied') {
      toast.error('Trình duyệt đang chặn thông báo — vui lòng bật lại trong cài đặt trình duyệt.');
    } else if (res === 'unsupported') {
      toast.info('Trình duyệt hiện tại chỉ hỗ trợ thông báo nổi trong ứng dụng.');
    }
  };

  const handleRoleSwitchClick = () => {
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
    // Cashier / Manager -> Owner ALWAYS requires Owner Private Password!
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

      if (data.accessToken && data.user) {
        setSession(data.accessToken, data.refreshToken || refreshToken || '', data.user);
        if (data.stores?.length) setStores(data.stores);
      } else if (standaloneMode) {
        const demo = getLocalDemoSession('OWNER');
        setSession(demo.accessToken, demo.refreshToken, demo.user);
        setStores(demo.stores);
      } else {
        // Backend verified password without returning new token -> guide to owner login or update if user returned
        if (data.user) {
          useAuth.getState().setUser(data.user);
        }
      }

      setOwnerSwitchOpen(false);
      setOwnerSwitchPw('');
      qc.invalidateQueries();
      toast.success('👑 Xác thực thành công — Đã chuyển sang vai trò Chủ sở hữu');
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
      setSession(data.accessToken, data.refreshToken, data.user);
      if (data.stores?.length) setStores(data.stores);
      setStaffSwitchOpen(false);
      setStaffSwitchPhone('');
      setStaffSwitchPw('');
      qc.invalidateQueries();
      toast.info(`👤 Đã chuyển sang tài khoản ${data.user.name || data.user.phone}`);
      nav('/dashboard');
    } catch (e2) {
      setStaffSwitchErr(errMsg(e2));
    } finally {
      setStaffSwitchLoading(false);
    }
  };

  const logout = async () => {
    try { await api.post('/auth/logout', { refreshToken }); } catch { /* ignore */ }
    disconnectSocket();
    logoutLocal();
    qc.clear();
    nav('/login');
  };

  const items = NAV.filter((n) => !n.roles || (user && n.roles.includes(user.role)));

  // Mobile bottom navigation tabs (5 primary + "Thêm...")
  const mobilePrimaryPaths =
    user?.role === 'CASHIER'
      ? ['/dashboard', '/tables', '/pos', '/orders', '/shifts']
      : ['/dashboard', '/tables', '/pos', '/orders', '/finance'];
  const mobilePrimary = mobilePrimaryPaths
    .map((p) => items.find((i) => i.to === p))
    .filter((x): x is (typeof NAV)[number] => Boolean(x));
  const mobileMore = items.filter((i) => !mobilePrimaryPaths.includes(i.to));

  const switchBtnLabel =
    user?.role === 'OWNER' ? '👤 Chuyển sang Nhân viên' : '👑 Chuyển sang Chủ sở hữu';

  const switchToOnlineLogin = () => {
    disconnectSocket();
    logoutLocal();
    qc.clear();
    nav('/login');
  };

  const liveDeviceCount = Math.max(onlineDeviceCount, onlineDevices.length, socketConnected ? 1 : 0);
  const displayedDevices: OnlineDeviceInfo[] =
    onlineDevices.length > 0
      ? onlineDevices
      : socketConnected && user
        ? [{ userId: user.id, name: user.name || user.phone || user.email, role: user.role }]
        : [];

  return (
    <div className="flex h-screen bg-slate-100">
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
            className="rounded p-1 text-stone-400 hover:bg-stone-800 hover:text-white"
            title="Thu gọn menu"
          >
            ☰
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {items.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              title={n.label}
              className={({ isActive }) =>
                `block truncate rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-stone-300 hover:bg-stone-800/80 hover:text-white'
                }`
              }
            >
              {collapsed ? n.icon : n.label}
            </NavLink>
          ))}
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
        {standaloneMode && (
          <button
            type="button"
            onClick={switchToOnlineLogin}
            className="flex w-full flex-wrap items-center justify-center gap-2 bg-orange-500 px-3 py-2 text-center text-xs font-semibold text-white shadow-sm transition hover:bg-orange-600"
          >
            <span>⚠️ Chế độ Offline — chỉ lưu trên máy này, KHÔNG đồng bộ với các máy khác.</span>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-orange-700 shadow-sm">
              Đăng nhập máy chủ chung
            </span>
          </button>
        )}

        <header className="pt-safe border-b bg-white shadow-sm md:pt-0">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
          {/* Mobile Brand Mark */}
          <div className="flex items-center gap-1.5 md:hidden">
            <img
              src={`${import.meta.env.BASE_URL}logo.jpg`}
              alt="Quán Thịt"
              className="h-7 w-7 rounded-lg bg-white p-0.5 object-contain shadow-sm ring-1 ring-slate-200"
            />
            <span className="font-extrabold tracking-tight text-brand-600">Quán Thịt</span>
          </div>

          <select
            className="input w-44 py-1.5 text-xs font-medium sm:w-56 sm:text-sm"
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
              className="rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-800 ring-1 ring-orange-300 transition hover:bg-orange-200"
              title="Dữ liệu đang lưu cục bộ trên máy này — bấm để đăng nhập máy chủ chung"
            >
              ⚠️ Offline
            </button>
          ) : (
            <div className="relative" ref={devicesRef}>
              <button
                type="button"
                onClick={() => setDevicesOpen((o) => !o)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                  !online
                    ? 'bg-red-100 text-red-700 ring-1 ring-red-200'
                    : socketConnected
                      ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-200'
                      : 'bg-amber-100 text-amber-800 ring-1 ring-amber-300 hover:bg-amber-200'
                }`}
                title="Xem danh sách các thiết bị đang đồng bộ trực tiếp"
              >
                {!online
                  ? '🔴 Mất mạng'
                  : socketConnected
                    ? `🟢 Đồng bộ • ${liveDeviceCount} máy`
                    : '🟡 Đang kết nối...'}
              </button>

              {devicesOpen && (
                <div className="absolute left-0 z-50 mt-2 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  <div className="flex items-center justify-between border-b bg-emerald-50/80 px-3.5 py-2.5">
                    <span className="text-xs font-bold text-emerald-900">
                      🟢 Đang đồng bộ ({liveDeviceCount} máy)
                    </span>
                    <span className="text-[10px] font-medium text-emerald-700">
                      {socketConnected ? 'Realtime' : 'Đang kết nối lại'}
                    </span>
                  </div>
                  <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                    {displayedDevices.length === 0 ? (
                      <div className="px-3.5 py-4 text-center text-xs text-slate-400">
                        Đang chờ danh sách thiết bị từ máy chủ...
                      </div>
                    ) : (
                      displayedDevices.map((d, idx) => {
                        const displayName = d.name || d.userName || d.phone || d.email || `Thiết bị #${idx + 1}`;
                        const isMe = Boolean(user?.id && d.userId === user.id);
                        return (
                          <div
                            key={d.socketId || d.id || `${d.userId || 'dev'}-${idx}`}
                            className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-slate-800">
                                {roleEmoji(d.role)} {displayName}
                              </div>
                              {(d.deviceName || d.device || d.phone) && (
                                <div className="truncate text-[11px] text-slate-400">
                                  {d.deviceName || d.device || d.phone}
                                </div>
                              )}
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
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
                  <div className="border-t bg-slate-50 px-3.5 py-1.5 text-[10px] text-slate-500">
                    Máy chủ: <span className="font-mono">{getApiRoot() || window.location.host}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {pending > 0 && (
            <button
              type="button"
              className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700"
              onClick={() =>
                syncNow()
                  .then((n) => n && toast.success(`Đã đồng bộ ${n} đơn`))
                  .catch(() => toast.error('Đồng bộ thất bại'))
              }
            >
              {pending} chờ sync ⟳
            </button>
          )}

          <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
            {/* Notification Center */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                className="btn-outline relative px-2.5 py-1.5"
                onClick={() => setNotifOpen((o) => !o)}
                title="Trung tâm thông báo"
              >
                <span className="text-base leading-none">🔔</span>
                {unreadCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white shadow">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-96">
                  <div className="flex items-center justify-between border-b bg-slate-50 px-3.5 py-2.5">
                    <span className="text-sm font-semibold text-slate-800">
                      Thông báo ({notifications.length})
                    </span>
                    <div className="flex items-center gap-2 text-xs">
                      {unreadCount > 0 && (
                        <button type="button" className="font-medium text-brand-600 hover:underline" onClick={markAllRead}>
                          Đã đọc hết
                        </button>
                      )}
                      {notifications.length > 0 && (
                        <button type="button" className="text-slate-500 hover:text-red-600 hover:underline" onClick={clearNotifications}>
                          Xóa tất cả
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 1-click System Push Notification permission bar */}
                  {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                    <div className="border-b border-amber-200/80 bg-amber-50 px-3 py-2">
                      <button
                        type="button"
                        onClick={handleEnableSystemNotifications}
                        className="w-full rounded-lg bg-gradient-to-r from-brand-500 to-orange-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-brand-600 hover:to-orange-600"
                      >
                        🔔 Bật thông báo hệ thống trên điện thoại/máy tính
                      </button>
                    </div>
                  )}

                  <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <div className="px-4 py-8 text-center text-sm text-slate-400">Chưa có thông báo nào</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => markRead(n.id)}
                          className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-slate-50 ${
                            !n.read ? 'bg-brand-50/50' : 'bg-white'
                          }`}
                        >
                          <span className="mt-0.5 text-base leading-none">{NOTIF_ICON[n.type] || '🔔'}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800">{n.title}</span>
                              {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-500" />}
                            </div>
                            <p className="mt-0.5 break-words text-xs text-slate-600">{n.message}</p>
                            <div className="mt-1 text-[11px] text-slate-400">{dt(n.createdAt)}</div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn-outline px-2.5 py-1.5 text-xs"
              onClick={toggleSpeaker}
              title="Loa báo tiền (Loa Heo Vàng)"
            >
              {speakerEnabled ? '🐷🔊' : '🐷🔇'}
              <span className="hidden sm:inline">{speakerEnabled ? 'Loa bật' : 'Loa tắt'}</span>
            </button>

            <div className="hidden items-center gap-2 lg:flex">
              <span className="max-w-[150px] truncate text-sm font-medium text-slate-700">
                {user?.name || user?.phone || user?.email}
              </span>
              {user?.role && (
                <span
                  className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    ROLE_BADGE[user.role]?.cls || 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {ROLE_BADGE[user.role]?.label || user.role}
                </span>
              )}
            </div>

            <button
              type="button"
              className={`hidden px-2.5 py-1.5 text-xs sm:inline-flex ${
                user?.role === 'OWNER'
                  ? 'btn-outline'
                  : 'btn border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100'
              }`}
              onClick={handleRoleSwitchClick}
              title={
                user?.role === 'OWNER'
                  ? 'Chuyển sang tài khoản nhân viên'
                  : 'Nhập mật khẩu riêng của Chủ sở hữu để chuyển quyền'
              }
            >
              {switchBtnLabel}
            </button>
            <button type="button" className="btn-outline px-2.5 py-1.5 text-xs" onClick={logout}>
              Đăng xuất
            </button>
          </div>
          </div>
        </header>

        {/* Live Synchronized Money Bar (Owner, Manager & Staff) */}
        {storeId && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-brand-100 bg-gradient-to-r from-brand-50/90 via-white to-emerald-50/70 px-3 py-1.5 text-xs sm:px-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                <span>Hôm nay:</span>
                <b className="text-sm font-extrabold text-brand-600">{money(moneySync.todayRevenue)}</b>
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-700">
                💵 Tiền mặt: <b className="text-emerald-700">{money(moneySync.todayCash)}</b>
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-700">
                📱 VietQR: <b className="text-indigo-700">{money(moneySync.todayVietQr)}</b>
              </span>
              {moneySync.todayCard > 0 && (
                <>
                  <span className="hidden text-slate-300 sm:inline">|</span>
                  <span className="hidden text-slate-700 sm:inline">
                    💳 Thẻ: <b>{money(moneySync.todayCard)}</b>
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
                  🛍️ {moneySync.pendingTakeawayCount} Mang về chờ
                </button>
              )}
              <span className="hidden rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200 sm:inline-block">
                {user?.role === 'OWNER'
                  ? '👑 Đồng bộ Chủ quán'
                  : user?.role === 'MANAGER'
                    ? '🛡️ Đồng bộ Quản lý'
                    : '👤 Đồng bộ Ca nhân viên'}
              </span>
            </div>
          </div>
        )}

        <main className="flex-1 overflow-auto p-3 sm:p-4">
          {storeId ? (
            <Outlet />
          ) : (
            <div className="card">
              Chưa có chi nhánh. Vui lòng tạo chi nhánh trong mục Chi nhánh.
              {user?.role === 'OWNER' && <Outlet />}
            </div>
          )}
        </main>
      </div>

      {/* Mobile Responsive Bottom Navigation Bar */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white shadow-lg md:hidden">
        <div className="flex items-center justify-around px-1 py-1">
          {mobilePrimary.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              onClick={() => setMoreOpen(false)}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center justify-center rounded-lg py-1 text-[10px] font-semibold transition ${
                  isActive ? 'text-brand-600' : 'text-slate-500'
                }`
              }
            >
              <span className="text-lg leading-none">{n.icon}</span>
              <span className="mt-0.5 truncate">{n.shortLabel}</span>
            </NavLink>
          ))}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex flex-1 flex-col items-center justify-center rounded-lg py-1 text-[10px] font-semibold ${
              moreOpen ? 'text-brand-600' : 'text-slate-500'
            }`}
          >
            <span className="text-lg leading-none">☰</span>
            <span className="mt-0.5">Thêm</span>
          </button>
        </div>
      </nav>

      <IosInstallPrompt />

      {/* Mobile "Thêm..." Drawer */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 md:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="pb-safe absolute inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <img
                  src={`${import.meta.env.BASE_URL}logo.jpg`}
                  alt="Quán Thịt"
                  className="h-9 w-9 rounded-xl bg-white p-0.5 object-contain shadow-sm ring-1 ring-slate-200"
                />
                <div>
                  <div className="font-bold text-slate-900">Quán Thịt — Danh mục tính năng</div>
                  <div className="text-xs text-slate-500">
                    {user?.name || user?.phone} ({ROLE_BADGE[user?.role || 'OWNER']?.label})
                  </div>
                </div>
              </div>
              <button type="button" className="text-xl text-slate-400" onClick={() => setMoreOpen(false)}>
                ×
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {mobileMore.map((n) => (
                <button
                  key={n.to}
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    nav(n.to);
                  }}
                  className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-3 text-center text-xs font-medium text-slate-700 hover:border-brand-400 hover:bg-brand-50"
                >
                  <span className="mb-1 text-xl">{n.icon}</span>
                  <span>{n.shortLabel}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  handleRoleSwitchClick();
                }}
                className="flex flex-col items-center rounded-xl border border-amber-200 bg-amber-50 p-3 text-center text-xs font-semibold text-amber-800"
              >
                <span className="mb-1 text-xl">{user?.role === 'OWNER' ? '👤' : '👑'}</span>
                <span>{user?.role === 'OWNER' ? 'Sang NV' : 'Sang Chủ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Secure Modal: Nhập Mật khẩu Chủ sở hữu để chuyển từ Nhân viên -> Chủ sở hữu */}
      <Modal
        open={ownerSwitchOpen}
        onClose={() => setOwnerSwitchOpen(false)}
        title="🔐 Nhập Mật khẩu Chủ sở hữu"
        width="max-w-sm"
      >
        <form onSubmit={submitSwitchToOwner} className="space-y-3">
          <p className="text-xs text-slate-600">
            Để chuyển sang quyền <b>👑 Chủ sở hữu</b>, vui lòng nhập mật khẩu riêng của Chủ sở hữu.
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
            <div className="rounded-lg bg-red-50 p-2 text-xs font-medium text-red-600">{ownerSwitchErr}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-outline" onClick={() => setOwnerSwitchOpen(false)}>
              Huỷ
            </button>
            <button type="submit" className="btn-primary" disabled={ownerSwitchLoading}>
              {ownerSwitchLoading ? 'Đang xác thực...' : '👑 Xác nhận chuyển quyền'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Chuyển từ Chủ sở hữu -> Đăng nhập Nhân viên (Offline) */}
      <Modal
        open={staffSwitchOpen}
        onClose={() => setStaffSwitchOpen(false)}
        title="👤 Chuyển sang tài khoản Nhân viên"
        width="max-w-sm"
      >
        <form onSubmit={submitSwitchToStaff} className="space-y-3">
          <p className="text-xs text-slate-600">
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
            <div className="rounded-lg bg-red-50 p-2 text-xs font-medium text-red-600">{staffSwitchErr}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-outline" onClick={() => setStaffSwitchOpen(false)}>
              Huỷ
            </button>
            <button type="submit" className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={staffSwitchLoading}>
              {staffSwitchLoading ? 'Đang chuyển...' : '👤 Chuyển sang Nhân viên'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
