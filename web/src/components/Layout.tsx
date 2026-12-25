import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, listOf } from '../lib/api';
import { Role, Store, useAuth, useSettings } from '../store/auth';
import { NotificationType, useNotifications } from '../store/notifications';
import { connectSocket, disconnectSocket, OrderCreatedEvent, PaymentReceived } from '../lib/socket';
import { getLocalDemoSession } from '../lib/localDb';
import { playNotificationChime, RealtimeEventPayload, subscribeLocalEvent } from '../lib/realtimeBus';
import { announcePayment } from '../lib/speech';
import { dt, money } from '../lib/format';
import { onQueueChange, pendingCount, startAutoSync, syncNow } from '../lib/offline';
import { toast } from './Toast';

const ROLE_BADGE: Record<Role, { label: string; cls: string }> = {
  OWNER: { label: '👑 Chủ sở hữu', cls: 'bg-amber-100 text-amber-800 border border-amber-200' },
  MANAGER: { label: '🛡️ Quản lý', cls: 'bg-blue-100 text-blue-800 border border-blue-200' },
  CASHIER: { label: '👤 Nhân viên', cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200' },
};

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
  const nav = useNavigate();
  const qc = useQueryClient();
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const seenEventsRef = useRef<Set<string>>(new Set());

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!notifOpen) return;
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

    const handleOrderCreated = (p: OrderCreatedEvent | RealtimeEventPayload) => {
      if (isDuplicate('order.created', p.orderId || p.orderCode)) return;
      playNotificationChime();
      const amountVal = Number(p.total ?? p.amount ?? 0);
      const tablePart = p.tableName ? ` (${p.tableName})` : '';
      const amountPart = amountVal > 0 ? ` — ${money(amountVal)}` : '';
      const message =
        p.message ||
        `${p.createdByName || 'Nhân viên'} vừa tạo đơn #${p.orderCode || ''}${tablePart}${amountPart}`;
      useNotifications.getState().add({ title: 'Đơn hàng mới', message, type: 'order' });
      toast.info(message, { skipNotif: true });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    };

    const handlePaymentReceived = (p: PaymentReceived | RealtimeEventPayload) => {
      if (isDuplicate('payment.received', p.orderId || p.orderCode)) return;
      const amt = Number(p.amount ?? ('total' in p ? p.total : 0) ?? 0);
      announcePayment(amt, p.speechText);
      const tablePart = p.tableName ? ` (${p.tableName})` : '';
      const message =
        ('message' in p && p.message) ||
        `Nhận thành công ${money(amt)} — đơn #${p.orderCode || ''}${tablePart}`;
      useNotifications.getState().add({ title: 'Loa báo tiền', message, type: 'payment' });
      toast.success(message, { skipNotif: true });
      window.dispatchEvent(new CustomEvent('payment.received', { detail: p }));
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['einvoices'] });
    };

    const handleKitchenSent = (p: RealtimeEventPayload) => {
      if (isDuplicate('kitchen.sent', `${p.orderId || p.orderCode}:${p.at || ''}`)) return;
      playNotificationChime();
      const message = p.message || `🍳 Đã gửi bếp ${p.tableName || ''} (#${p.orderCode || ''})`;
      useNotifications.getState().add({ title: 'Phiếu bếp mới', message, type: 'order' });
      toast.info(message, { skipNotif: true });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    };

    const handleTableUpdated = () => {
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    };

    const handleInv = () => qc.invalidateQueries({ queryKey: ['inventory'] });
    const handleOrderUpdated = () => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
    };

    // 1) Local BroadcastChannel / storage listener (zero-delay cross-tab even in Offline mode)
    const unsubLocal = subscribeLocalEvent((eventName, payload) => {
      if (eventName === 'order.created') handleOrderCreated(payload);
      else if (eventName === 'payment.received') handlePaymentReceived(payload);
      else if (eventName === 'kitchen.sent') handleKitchenSent(payload);
      else if (eventName === 'table.updated') handleTableUpdated();
      else if (eventName === 'order.updated') handleOrderUpdated();
      else if (eventName === 'inventory.updated') handleInv();
    });

    // 2) Socket.IO listener (when connected to backend)
    if (!storeId || standaloneMode) {
      return () => {
        unsubLocal();
      };
    }

    const s = connectSocket(accessToken, storeId);
    s.on('order.created', handleOrderCreated);
    s.on('payment.received', handlePaymentReceived);
    s.on('kitchen.sent', handleKitchenSent);
    s.on('table.updated', handleTableUpdated);
    s.on('inventory.updated', handleInv);
    s.on('order.updated', handleOrderUpdated);
    return () => {
      unsubLocal();
      s.off('order.created', handleOrderCreated);
      s.off('payment.received', handlePaymentReceived);
      s.off('kitchen.sent', handleKitchenSent);
      s.off('table.updated', handleTableUpdated);
      s.off('inventory.updated', handleInv);
      s.off('order.updated', handleOrderUpdated);
    };
  }, [accessToken, storeId, standaloneMode, qc]);

  const switchDemoRole = () => {
    if (standaloneMode) {
      const nextRole: 'OWNER' | 'CASHIER' = user?.role === 'OWNER' ? 'CASHIER' : 'OWNER';
      const demo = getLocalDemoSession(nextRole);
      setSession(demo.accessToken, demo.refreshToken, demo.user);
      setStores(demo.stores);
      qc.invalidateQueries();
      toast.info(`Đã chuyển sang vai trò ${nextRole === 'OWNER' ? '👑 Chủ sở hữu' : '👤 Nhân viên thu ngân'}`);
      nav('/dashboard');
      return;
    }
    void logout();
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
      : ['/dashboard', '/tables', '/pos', '/orders', '/einvoice'];
  const mobilePrimary = mobilePrimaryPaths
    .map((p) => items.find((i) => i.to === p))
    .filter((x): x is (typeof NAV)[number] => Boolean(x));
  const mobileMore = items.filter((i) => !mobilePrimaryPaths.includes(i.to));

  return (
    <div className="flex h-screen bg-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex ${collapsed ? 'w-16' : 'w-60'} shrink-0 flex-col bg-stone-950 text-stone-200 transition-all`}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-4 py-3.5">
          {!collapsed && (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-lg font-extrabold tracking-tight text-white">
                <span>🔥</span>
                <span>Quan Thit</span>
              </div>
              <div className="truncate text-[10px] text-orange-300/90">Bán nhanh – Thu chuẩn – Quản gọn</div>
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
        <header className="flex flex-wrap items-center gap-2 border-b bg-white px-3 py-2 shadow-sm sm:px-4">
          {/* Mobile Brand Mark */}
          <span className="font-extrabold text-brand-600 md:hidden">🔥 Quan Thit</span>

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
            <span
              className="hidden rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 sm:inline-block"
              title="Dữ liệu đang lưu cục bộ trên trình duyệt"
            >
              ⚡ Offline (Nội bộ)
            </span>
          ) : (
            <span
              className={`hidden rounded-full px-2.5 py-0.5 text-xs font-medium sm:inline-block ${
                online ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
              }`}
            >
              {online ? '● Online' : '● Ngoại tuyến'}
            </span>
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
                {user?.name || user?.email}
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
              className="btn-outline hidden px-2.5 py-1.5 text-xs sm:inline-flex"
              onClick={switchDemoRole}
              title={standaloneMode ? 'Chuyển nhanh giữa Chủ sở hữu và Nhân viên' : 'Đăng xuất để đổi tài khoản'}
            >
              🔄 Đổi vai trò
            </button>
            <button type="button" className="btn-outline px-2.5 py-1.5 text-xs" onClick={logout}>
              Đăng xuất
            </button>
          </div>
        </header>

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

      {/* Mobile Responsive Bottom Navigation Bar (mSeller-style) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-slate-200 bg-white px-1 py-1 shadow-lg md:hidden">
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
      </nav>

      {/* Mobile "Thêm..." Drawer */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 md:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="absolute inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b pb-2">
              <div>
                <div className="font-bold text-slate-900">🔥 Quan Thit — Danh mục tính năng</div>
                <div className="text-xs text-slate-500">{user?.name} ({ROLE_BADGE[user?.role || 'OWNER']?.label})</div>
              </div>
              <button type="button" className="text-xl text-slate-400" onClick={() => setMoreOpen(false)}>×</button>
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
                  switchDemoRole();
                }}
                className="flex flex-col items-center rounded-xl border border-amber-200 bg-amber-50 p-3 text-center text-xs font-semibold text-amber-800"
              >
                <span className="mb-1 text-xl">🔄</span>
                <span>Đổi vai trò</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
