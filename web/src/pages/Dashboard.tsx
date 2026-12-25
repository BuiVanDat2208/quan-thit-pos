import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, listOf } from '../lib/api';
import { fmt, isoDate, money } from '../lib/format';
import { LocalDiningTable, LocalOrder } from '../lib/localDb';
import { useAuth } from '../store/auth';
import { useMoneySync } from '../store/notifications';

interface EnrichedTable extends LocalDiningTable {
  status: 'EMPTY' | 'OCCUPIED';
  activeOrder?: LocalOrder | null;
}

interface SalesDay {
  date: string;
  revenue: number;
  orders?: number;
}

function formatElapsed(since?: string | null, nowMs = Date.now()): string {
  if (!since) return '0 phút';
  const diffMin = Math.max(1, Math.floor((nowMs - new Date(since).getTime()) / 60000));
  if (diffMin < 60) return `${diffMin} phút`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return `${h}g ${m}p`;
}

export default function Dashboard() {
  const nav = useNavigate();
  const { storeId, stores, user } = useAuth();
  const [nowMs, setNowMs] = useState(Date.now());
  const store = stores.find((s) => s.id === storeId);
  const isOwnerOrManager = user?.role === 'OWNER' || user?.role === 'MANAGER';
  const moneySync = useMoneySync();

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const today = new Date();
  const todayStr = isoDate(today);
  const weekStartStr = isoDate(new Date(today.getTime() - 6 * 86400000));

  const { data: ordersData } = useQuery({
    queryKey: ['orders', storeId, 'dashboard'],
    queryFn: async () => listOf<LocalOrder>((await api.get('/orders', { params: { limit: 200 } })).data),
  });

  const { data: tablesResp } = useQuery({
    queryKey: ['tables', storeId],
    queryFn: async () => {
      const res = (await api.get('/tables')).data;
      return listOf<EnrichedTable>(res);
    },
  });

  const { data: takeawayData } = useQuery({
    queryKey: ['takeaway-orders', storeId],
    queryFn: async () => listOf<LocalOrder>((await api.get('/orders/takeaway')).data),
  });

  const { data: salesByDay } = useQuery({
    queryKey: ['report-sales-by-day', storeId, weekStartStr, todayStr],
    queryFn: async () =>
      listOf<SalesDay>((await api.get('/reports/sales-by-day', { params: { from: weekStartStr, to: todayStr } })).data),
  });

  const tables = tablesResp || [];
  const occupiedTables = tables.filter((t) => t.status === 'OCCUPIED' && t.activeOrder);
  const pendingTakeaways = takeawayData || [];
  const provisionalTotal =
    occupiedTables.reduce((s, t) => s + Number(t.activeOrder?.total || 0), 0) +
    pendingTakeaways.reduce((s, o) => s + Number(o.total || 0), 0);

  const todayMetrics = useMemo(() => {
    const list = (ordersData || []).filter(
      (o) => o.status === 'PAID' && (o.createdAt || '').slice(0, 10) === todayStr,
    );
    const revenue = list.reduce((s, o) => s + Number(o.total || 0), 0);
    let cash = 0;
    let qr = 0;
    let other = 0;
    list.forEach((o) => {
      (o.payments || []).forEach((p) => {
        if (p.method === 'CASH') cash += Number(p.amount || 0);
        else if (p.method === 'VIETQR') qr += Number(p.amount || 0);
        else other += Number(p.amount || 0);
      });
    });
    const useSynced = moneySync.hydrated && moneySync.todayRevenue > revenue;
    return {
      revenue: useSynced ? moneySync.todayRevenue : revenue,
      count: useSynced ? Math.max(list.length, moneySync.todayOrderCount) : list.length,
      cash: useSynced ? moneySync.todayCash : cash,
      qr: useSynced ? moneySync.todayVietQr : qr,
      other,
    };
  }, [ordersData, todayStr, moneySync.hydrated, moneySync.todayRevenue, moneySync.todayCash, moneySync.todayVietQr, moneySync.todayOrderCount]);

  // Fill all 7 days so chart always shows 7 bars
  const chartData = useMemo(() => {
    const map = new Map((salesByDay || []).map((d) => [d.date, d.revenue]));
    const rows: { date: string; label: string; revenue: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const iso = isoDate(d);
      const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      rows.push({ date: iso, label, revenue: Number(map.get(iso) || 0) });
    }
    return rows;
  }, [salesByDay, todayStr]);

  const qrRatio =
    todayMetrics.cash + todayMetrics.qr > 0
      ? Math.round((todayMetrics.qr / (todayMetrics.cash + todayMetrics.qr)) * 100)
      : 50;

  const quickActions = [
    { icon: '🍽️', title: 'Sơ đồ bàn', desc: `${occupiedTables.length}/${tables.length} bàn đang dùng`, to: '/tables', color: 'from-brand-600 to-brand-500' },
    { icon: '🛍️', title: 'Đặt Mang về', desc: `${pendingTakeaways.length} đơn đang chờ lấy`, to: '/pos?mode=takeaway', color: 'from-amber-500 to-orange-600' },
    { icon: '🛒', title: 'Bán nhanh POS', desc: 'Chọn món 1 chạm siêu tốc', to: '/pos', color: 'from-emerald-500 to-teal-600' },
    ...(isOwnerOrManager
      ? [{ icon: '🧾', title: 'Hóa đơn điện tử', desc: 'Nghị định 70 — Máy tính tiền', to: '/einvoice', color: 'from-violet-500 to-purple-600' }]
      : [{ icon: '📋', title: 'Đơn hàng', desc: 'Xem & in lại hóa đơn', to: '/orders', color: 'from-violet-500 to-purple-600' }]),
    { icon: '🐷', title: 'Loa báo tiền', desc: 'Loa Heo Vàng • MB Bank QR', to: '/settings#speaker', color: 'from-sky-500 to-blue-600' },
    ...(isOwnerOrManager
      ? [{ icon: '📊', title: 'Báo cáo', desc: 'Doanh thu, lợi nhuận, tồn kho', to: '/reports', color: 'from-rose-500 to-pink-600' }]
      : [{ icon: '⏱️', title: 'Ca làm việc', desc: 'Mở ca / chốt tiền cuối ca', to: '/shifts', color: 'from-rose-500 to-pink-600' }]),
  ];

  return (
    <div className="space-y-4 pb-16 md:pb-4">
      {/* Quán Thịt Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-brand-800 via-brand-600 to-brand-500 p-5 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img
              src="/logo.jpg"
              alt="Quán Thịt — Since 2020"
              className="h-16 w-16 shrink-0 rounded-2xl bg-white p-1 object-contain shadow-md"
            />
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-0.5 text-xs font-medium backdrop-blur-sm">
                QUÁN THỊT — SINCE 2020 • {store?.name || 'Cơ sở 1'}
              </div>
              <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight">
                Xin chào, {user?.name || 'Quản lý'}!
              </h1>
              <p className="mt-0.5 text-sm text-red-100">
                Bán nhanh – Thu chuẩn – Quản gọn • MB Bank VietQR &amp; Đồng bộ tiền thời gian thực
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => nav('/pos?mode=takeaway')}
              className="rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-extrabold text-stone-950 shadow transition hover:bg-amber-300"
            >
              🛍️ + Đặt Mang về
            </button>
            <button
              type="button"
              onClick={() => nav('/tables')}
              className="rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-brand-700 shadow transition hover:bg-red-50"
            >
              🍽️ Mở Sơ đồ bàn
            </button>
            <button
              type="button"
              onClick={() => nav('/pos')}
              className="rounded-xl border border-white/40 bg-white/15 px-4 py-2.5 text-sm font-bold text-white backdrop-blur-sm transition hover:bg-white/25"
            >
              🛒 Bán nhanh POS
            </button>
          </div>
        </div>
      </div>

      {/* Today's KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card border-l-4 border-l-brand-500">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Doanh thu hôm nay</span>
            <span className="rounded-full bg-brand-50 px-2 py-0.5 text-brand-700">Hôm nay</span>
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-brand-600">{money(todayMetrics.revenue)}</div>
          <div className="mt-1 text-xs text-slate-500">
            Tạm tính trên bàn: <b className="text-amber-600">{money(provisionalTotal)}</b>
          </div>
        </div>

        <div className="card border-l-4 border-l-emerald-500">
          <div className="text-xs font-medium text-slate-500">Số đơn đã thanh toán</div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900">{fmt(todayMetrics.count)} đơn</div>
          <div className="mt-1 text-xs text-slate-500">
            TB: <b>{todayMetrics.count > 0 ? money(Math.round(todayMetrics.revenue / todayMetrics.count)) : '0 đ'}</b> / đơn
          </div>
        </div>

        <div className="card border-l-4 border-l-amber-500">
          <div className="text-xs font-medium text-slate-500">Bàn / Phòng đang phục vụ</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-amber-600">{occupiedTables.length}</span>
            <span className="text-sm font-medium text-slate-400">/ {tables.length} bàn</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Trống: <b className="text-emerald-600">{Math.max(0, tables.length - occupiedTables.length)} bàn</b>
            {pendingTakeaways.length > 0 && (
              <>
                {' '}•{' '}
                <button
                  type="button"
                  onClick={() => nav('/tables?tab=takeaway')}
                  className="font-bold text-brand-600 hover:underline"
                >
                  🛍️ {pendingTakeaways.length} mang về
                </button>
              </>
            )}
          </div>
        </div>

        <div className="card border-l-4 border-l-indigo-500">
          <div className="text-xs font-medium text-slate-500">Tiền mặt vs Chuyển khoản QR</div>
          <div className="mt-1.5 flex items-center justify-between text-xs font-semibold">
            <span className="text-emerald-700">💵 TM: {money(todayMetrics.cash)}</span>
            <span className="text-indigo-700">📱 QR: {money(todayMetrics.qr)}</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-emerald-200">
            <div className="h-full bg-indigo-600 transition-all" style={{ width: `${qrRatio}%` }} />
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            VietQR chiếm {qrRatio}% • MB Bank 6522082003
          </div>
        </div>
      </div>

      {/* Quick Action Cards */}
      <div>
        <h2 className="mb-2.5 text-sm font-bold uppercase tracking-wide text-slate-500">Thao tác nhanh</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {quickActions.map((a) => (
            <button
              key={a.title}
              type="button"
              onClick={() => nav(a.to)}
              className="group flex flex-col items-start rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md"
            >
              <div
                className={`mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${a.color} text-xl text-white shadow-sm`}
              >
                {a.icon}
              </div>
              <div className="text-sm font-bold text-slate-800 group-hover:text-brand-600">{a.title}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{a.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Bottom Grid: Live Table Occupancy + 7-day Revenue Chart */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Live Table Occupancy */}
        <div className="card lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-800">🍽️ Bàn đang phục vụ</h2>
              <p className="text-xs text-slate-500">Chạm vào bàn để gọi thêm món, gửi bếp hoặc thanh toán</p>
            </div>
            <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => nav('/tables')}>
              Xem tất cả →
            </button>
          </div>

          {occupiedTables.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">
              Hiện chưa có bàn nào đang phục vụ.
              <div className="mt-2">
                <button type="button" className="btn-primary text-xs" onClick={() => nav('/tables')}>
                  Mở bàn ngay
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {occupiedTables.map((t) => {
                const ord = t.activeOrder!;
                const itemCount = ord.items.reduce((s, i) => s + Number(i.qty || 1), 0);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => nav(`/tables?tableId=${t.id}`)}
                    className="flex w-full items-center justify-between rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-left transition hover:border-brand-400 hover:bg-brand-50"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{t.name}</span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 border">
                          {t.area}
                        </span>
                        {t.isTimedRoom && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            ⏱️ Tính giờ
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        #{ord.code} • {itemCount} món • ⏱️ {formatElapsed(t.occupiedSince || ord.createdAt, nowMs)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-extrabold text-brand-600">{money(ord.total)}</div>
                      <div className="text-[11px] text-slate-500">
                        {ord.kitchenSentAt ? '🍳 Đã gửi bếp' : '⏳ Chờ gửi bếp'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 7-day Revenue Mini Chart */}
        <div className="card lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-800">📈 Doanh thu 7 ngày gần nhất</h2>
              <p className="text-xs text-slate-500">Tổng doanh thu thực thu theo ngày tại {store?.name || 'Quan Thit'}</p>
            </div>
            {isOwnerOrManager && (
              <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => nav('/reports')}>
                Báo cáo chi tiết →
              </button>
            )}
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis
                  tickFormatter={(v) => (Number(v) >= 1000000 ? `${(Number(v) / 1000000).toFixed(1)}tr` : `${Math.round(Number(v) / 1000)}k`)}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <Tooltip
                  formatter={(v: number) => [money(v), 'Doanh thu']}
                  contentStyle={{ borderRadius: 10, borderColor: '#e2e8f0' }}
                />
                <Bar dataKey="revenue" name="Doanh thu" fill="#c41e22" radius={[6, 6, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
