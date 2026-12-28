import { ComponentType, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, listOf } from '../lib/api';
import { fmt, isoDate, money } from '../lib/format';
import { isOpenTakeaway, LocalDiningTable, LocalOrder } from '../lib/localDb';
import { Role, useAuth } from '../store/auth';
import { useMoneySync } from '../store/notifications';
import {
  IconChart,
  IconChevronRight,
  IconFinance,
  IconOrders,
  IconPos,
  IconProps,
  IconReceipt,
  IconScan,
  IconSettings,
  IconTables,
  IconTakeaway,
  IconUsers,
} from '../components/Icons';

interface EnrichedTable extends LocalDiningTable {
  status: 'EMPTY' | 'OCCUPIED';
  activeOrder?: LocalOrder | null;
}

interface SalesDay {
  date: string;
  revenue: number;
  orders?: number;
}

const ROLE_LABEL: Record<Role, string> = {
  OWNER: 'Chủ sở hữu',
  MANAGER: 'Quản lý',
  CASHIER: 'Nhân viên',
};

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
  const { storeId, stores, user, standaloneMode } = useAuth();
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
    queryFn: async () => listOf<LocalOrder>((await api.get('/orders/takeaway')).data).filter(isOpenTakeaway),
  });

  const { data: salesByDay } = useQuery({
    queryKey: ['report-sales-by-day', storeId, weekStartStr, todayStr],
    enabled: isOwnerOrManager,
    queryFn: async () =>
      listOf<SalesDay>((await api.get('/reports/sales-by-day', { params: { from: weekStartStr, to: todayStr } })).data),
  });

  const tables = tablesResp || [];
  const occupiedTables = tables.filter((t) => t.status === 'OCCUPIED' && t.activeOrder);
  const emptyTableCount = Math.max(0, tables.length - occupiedTables.length);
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
    const useSynced = !standaloneMode && moneySync.hydrated && moneySync.storeId === storeId;
    return {
      revenue: useSynced ? moneySync.todayRevenue : revenue,
      count: useSynced ? moneySync.todayOrderCount : list.length,
      cash: useSynced ? moneySync.todayCash : cash,
      qr: useSynced ? moneySync.todayVietQr : qr,
      other: useSynced ? moneySync.todayCard : other,
    };
  }, [ordersData, todayStr, storeId, standaloneMode, moneySync.storeId, moneySync.todayCard, moneySync.hydrated, moneySync.todayRevenue, moneySync.todayCash, moneySync.todayVietQr, moneySync.todayOrderCount]);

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

  const cashPlusQr = todayMetrics.cash + todayMetrics.qr;
  const qrRatio = cashPlusQr > 0 ? Math.round((todayMetrics.qr / cashPlusQr) * 100) : 50;
  const cashRatio = cashPlusQr > 0 ? 100 - qrRatio : 50;
  const avgOrder = todayMetrics.count > 0 ? Math.round(todayMetrics.revenue / todayMetrics.count) : 0;

  const quickActions: {
    title: string;
    desc: string;
    to: string;
    Icon: ComponentType<IconProps>;
    tint: string;
  }[] = [
    {
      title: 'Sơ đồ bàn',
      desc: `${occupiedTables.length}/${tables.length} đang dùng`,
      to: '/tables',
      Icon: IconTables,
      tint: 'bg-brand-50 text-brand-600',
    },
    {
      title: 'Bán hàng',
      desc: 'Gọi món 1 chạm',
      to: '/pos',
      Icon: IconPos,
      tint: 'bg-emerald-50 text-emerald-600',
    },
    {
      title: 'Mang về',
      desc: `${pendingTakeaways.length} đơn chờ lấy`,
      to: '/pos?mode=takeaway',
      Icon: IconTakeaway,
      tint: 'bg-amber-50 text-amber-600',
    },
    ...(isOwnerOrManager
      ? [
          {
            title: 'Thu chi & Lương',
            desc: 'Sổ quỹ & lương NV',
            to: '/finance',
            Icon: IconFinance,
            tint: 'bg-rose-50 text-rose-600',
          },
          {
            title: 'Nhân viên',
            desc: 'Tài khoản & quyền',
            to: '/users',
            Icon: IconUsers,
            tint: 'bg-indigo-50 text-indigo-600',
          },
          {
            title: 'Báo cáo',
            desc: 'Lợi nhuận & kho',
            to: '/reports',
            Icon: IconChart,
            tint: 'bg-sky-50 text-sky-600',
          },
        ]
      : [
          {
            title: 'Đơn hàng',
            desc: 'Xem & in lại bill',
            to: '/orders',
            Icon: IconOrders,
            tint: 'bg-violet-50 text-violet-600',
          },
          {
            title: 'Cài đặt',
            desc: 'Chỉ xem hệ thống',
            to: '/settings',
            Icon: IconSettings,
            tint: 'bg-slate-100 text-slate-700',
          },
        ]),
  ];

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Compact Crimson Hero Revenue Card */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-700 via-brand-600 to-red-700 p-4 text-white shadow-lg shadow-brand-900/15 sm:p-5">
        <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-white/10 blur-2xl" />

        {/* Top Row: Logo + Greeting + Role Badge + Live Sync Dot */}
        <div className="relative flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={`${import.meta.env.BASE_URL}logo.jpg`}
              alt="Quán Thịt"
              className="h-11 w-11 shrink-0 rounded-xl bg-white p-0.5 object-contain shadow-sm ring-1 ring-white/40 sm:h-12 sm:w-12"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-extrabold tracking-tight sm:text-base">
                  Xin chào, {user?.name || 'Quản lý'}
                </span>
                <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white backdrop-blur-sm">
                  {ROLE_LABEL[user?.role || 'CASHIER']}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-red-100">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span className="truncate">{store?.name || 'Quán Thịt • Cơ sở 1'}</span>
              </div>
            </div>
          </div>

          <span className="hidden shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-red-50 backdrop-blur-sm sm:inline-flex">
            MB Bank VietQR
          </span>
        </div>

        {/* Revenue Figure + Cash vs VietQR Split Bar */}
        <div className="relative mt-4 rounded-xl bg-black/15 p-3 backdrop-blur-sm sm:p-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium text-red-100">Đã thu hôm nay</span>
            <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-bold text-white tabular-nums">
              {fmt(todayMetrics.count)} đơn
            </span>
          </div>
          <div className="mt-1 text-2xl font-extrabold tracking-tight text-white tabular-nums sm:text-3xl">
            {money(todayMetrics.revenue)}
          </div>

          {/* Cash vs VietQR Split Bar */}
          <div className="mt-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-red-50">
              <span className="truncate tabular-nums">Tiền mặt: {money(todayMetrics.cash)}</span>
              <span className="truncate tabular-nums">VietQR: {money(todayMetrics.qr)} ({qrRatio}%)</span>
            </div>
            <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-white/20">
              <div
                className="h-full bg-emerald-300 transition-all duration-300"
                style={{ width: `${cashRatio}%` }}
              />
              <div
                className="h-full bg-white transition-all duration-300"
                style={{ width: `${qrRatio}%` }}
              />
            </div>
          </div>
        </div>

        {/* Action Pill Buttons */}
        <div className="relative mt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => nav('/tables')}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 py-2.5 text-xs font-extrabold text-brand-700 shadow-sm transition hover:bg-red-50 active:scale-[0.98] sm:flex-none sm:px-4 sm:text-sm"
          >
            <IconTables size={16} />
            <span>Sơ đồ bàn</span>
          </button>
          <button
            type="button"
            onClick={() => nav('/pos?mode=takeaway')}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/20 px-3.5 py-2.5 text-xs font-extrabold text-white ring-1 ring-white/30 backdrop-blur-sm transition hover:bg-white/30 active:scale-[0.98] sm:flex-none sm:px-4 sm:text-sm"
          >
            <IconTakeaway size={16} />
            <span>Đặt Mang về</span>
          </button>
          <button
            type="button"
            onClick={() => nav('/pos')}
            className="hidden items-center justify-center gap-1.5 rounded-xl bg-black/20 px-4 py-2.5 text-sm font-bold text-white ring-1 ring-white/20 backdrop-blur-sm transition hover:bg-black/30 sm:inline-flex"
          >
            <IconPos size={16} />
            <span>Bán nhanh POS</span>
          </button>
        </div>
      </section>
      {user?.role==="OWNER" && !standaloneMode && <OwnerPanel branch={storeId}/>}

      {/* Compact 2x2 KPI Grid — Warm Blush Cards matching Android Flutter 1-to-1 */}
      <section>
        <div className="mb-2 flex items-center justify-between px-0.5">
          <div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span>Dòng tiền trực tiếp hôm nay</span>
          </div>
          <span className="text-[11px] font-semibold text-brand-700">
            {String(today.getDate()).padStart(2, '0')}/{String(today.getMonth() + 1).padStart(2, '0')}/{today.getFullYear()}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#F3DFDC] bg-[#FDF2F0] p-3.5 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
              <IconFinance size={15} className="text-brand-600" />
              <span className="truncate">Tổng thu hôm nay</span>
            </div>
            <div className="mt-3 truncate text-lg font-extrabold text-brand-700 tabular-nums sm:text-xl">
              {money(todayMetrics.revenue)}
            </div>
            <div className="mt-0.5 truncate text-[11px] font-medium text-slate-500">
              {fmt(todayMetrics.count)} đơn • TB {money(avgOrder)}
            </div>
          </div>

          <div className="rounded-2xl border border-[#F3DFDC] bg-[#FDF2F0] p-3.5 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
              <IconReceipt size={15} className="text-emerald-600" />
              <span className="truncate">Tiền mặt</span>
            </div>
            <div className="mt-3 truncate text-lg font-extrabold text-emerald-700 tabular-nums sm:text-xl">
              {money(todayMetrics.cash)}
            </div>
            <div className="mt-0.5 truncate text-[11px] font-medium text-slate-500">
              {cashRatio}% tỷ trọng
            </div>
          </div>

          <div className="rounded-2xl border border-[#F3DFDC] bg-[#FDF2F0] p-3.5 shadow-sm">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
              <IconScan size={15} className="text-indigo-600" />
              <span className="truncate">VietQR / Chuyển khoản</span>
            </div>
            <div className="mt-3 truncate text-lg font-extrabold text-indigo-700 tabular-nums sm:text-xl">
              {money(todayMetrics.qr)}
            </div>
            <div className="mt-0.5 truncate text-[11px] font-medium text-slate-500">
              {qrRatio}% • MB Bank
            </div>
          </div>

          <button
            type="button"
            onClick={() => nav(pendingTakeaways.length > 0 ? '/tables?tab=takeaway' : '/tables')}
            className="rounded-2xl border border-[#F3DFDC] bg-[#FDF2F0] p-3.5 text-left shadow-sm transition active:scale-[0.98]"
          >
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
              <IconTakeaway size={15} className="text-orange-600" />
              <span className="truncate">Đơn mang về</span>
            </div>
            <div className="mt-3 truncate text-lg font-extrabold text-orange-700 tabular-nums sm:text-xl">
              {pendingTakeaways.length} đơn chờ
            </div>
            <div className="mt-0.5 truncate text-[11px] font-medium text-slate-500">
              {emptyTableCount}/{tables.length} bàn trống • Tạm {money(provisionalTotal)}
            </div>
          </button>
        </div>

        {/* Phân bổ Tiền mặt vs VietQR (Match Android Screenshot 1-to-1) */}
        <div className="mt-2.5 rounded-2xl border border-[#F3DFDC] bg-[#FDF2F0] p-3.5 shadow-sm">
          <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-900">
            <span>Phân bổ Tiền mặt vs VietQR</span>
            <span className="text-[11px] font-bold text-orange-600">Hôm nay</span>
          </div>
          <div className="mt-2.5 flex h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${cashRatio}%` }} />
            <div className="h-full bg-indigo-600 transition-all duration-300" style={{ width: `${qrRatio}%` }} />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div>
              <div className="flex items-center gap-1.5 text-slate-600">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Tiền mặt</span>
              </div>
              <div className="mt-0.5 font-extrabold text-slate-900 tabular-nums">{money(todayMetrics.cash)}</div>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-slate-600">
                <span className="h-2 w-2 rounded-full bg-indigo-600" />
                <span>VietQR / CK</span>
              </div>
              <div className="mt-0.5 font-extrabold text-slate-900 tabular-nums">{money(todayMetrics.qr)}</div>
            </div>
          </div>
        </div>
      </section>

      {/* Sleek 3-Column Quick Action Icon Grid */}
      <section>
        <div className="mb-2 flex items-center justify-between px-0.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">Thao tác nhanh</h2>
        </div>
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
          {quickActions.map((a) => {
            const Icon = a.Icon;
            return (
              <button
                key={a.title}
                type="button"
                onClick={() => nav(a.to)}
                className="group flex flex-col items-center rounded-2xl border border-slate-200/80 bg-white p-3 text-center shadow-sm transition hover:border-brand-300 hover:shadow-md active:scale-[0.97] sm:items-start sm:text-left"
              >
                <span
                  className={`mb-2 flex h-[42px] w-[42px] items-center justify-center rounded-xl transition group-hover:scale-105 ${a.tint}`}
                >
                  <Icon size={21} />
                </span>
                <span className="line-clamp-1 text-xs font-bold text-slate-800 group-hover:text-brand-700 sm:text-[13px]">
                  {a.title}
                </span>
                <span className="mt-0.5 hidden line-clamp-1 text-[11px] text-slate-500 sm:block">
                  {a.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom Grid: Live Table Occupancy + 7-day Revenue Chart (OWNER/MANAGER ONLY) */}
      <div className="grid gap-3.5 lg:grid-cols-12">
        {/* Live Table Occupancy */}
        <section className={`card ${isOwnerOrManager ? 'lg:col-span-5' : 'lg:col-span-12'}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <IconTables size={17} />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-extrabold text-slate-900 sm:text-base">
                  Bàn đang phục vụ
                </h2>
                <p className="truncate text-[11px] text-slate-500">Chạm bàn để gọi món hoặc thanh toán</p>
              </div>
            </div>
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-brand-600 hover:underline"
              onClick={() => nav('/tables')}
            >
              <span>Tất cả</span>
              <IconChevronRight size={14} />
            </button>
          </div>

          {occupiedTables.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
              Hiện chưa có bàn nào đang phục vụ.
              <div className="mt-2.5">
                <button type="button" className="btn-primary text-xs" onClick={() => nav('/tables')}>
                  Mở bàn ngay
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {occupiedTables.map((t) => {
                const ord = t.activeOrder!;
                const itemCount = ord.items.reduce((s, i) => s + Number(i.qty || 1), 0);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => nav(`/tables?tableId=${t.id}`)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-brand-200/80 bg-brand-50/40 p-3 text-left transition hover:border-brand-300 hover:bg-brand-50 active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-slate-900">{t.name}</span>
                        <span className="shrink-0 rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          {t.area || 'Ngoài sân'}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        #{ord.code} • {itemCount} món • {formatElapsed(t.occupiedSince || ord.createdAt, nowMs)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-sm font-extrabold text-brand-700 tabular-nums sm:text-base">
                        {money(ord.total)}
                      </div>
                      <div className="text-[10.5px] font-medium text-slate-500">
                        {ord.kitchenSentAt ? 'Đã gửi bếp' : 'Chờ gửi bếp'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 7-day Revenue Mini Chart — CHỈ HIỂN THỊ CHO CHỦ SỞ HỮU & QUẢN LÝ */}
        {isOwnerOrManager && (
        <section className="card lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                <IconChart size={17} />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-extrabold text-slate-900 sm:text-base">
                  Đã thu trong 7 ngày
                </h2>
                <p className="truncate text-[11px] text-slate-500">
                  Thực thu theo ngày tại {store?.name || 'Quán Thịt'}
                </p>
              </div>
            </div>
            {isOwnerOrManager && (
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-brand-600 hover:underline"
                onClick={() => nav('/reports')}
              >
                <span>Chi tiết</span>
                <IconChevronRight size={14} />
              </button>
            )}
          </div>
          <div className="h-56 w-full sm:h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 6, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis
                  tickFormatter={(v) =>
                    Number(v) >= 1000000 ? `${(Number(v) / 1000000).toFixed(1)}tr` : `${Math.round(Number(v) / 1000)}k`
                  }
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <Tooltip
                  formatter={(v: number) => [money(v), 'Doanh thu']}
                  contentStyle={{ borderRadius: 12, borderColor: '#e2e8f0', fontSize: 12 }}
                />
                <Bar dataKey="revenue" name="Doanh thu" fill="#c41e22" radius={[6, 6, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        )}
      </div>
    </div>
  );
}

type Summary = {
  today:string; sales:number; previous:number; discount:number;
  items:[string,number][]; staff:[string,number][]; hours:[string,number][];
  devices:{id:string;name:string;device:string;current:boolean;online:boolean;issuedAt:number}[];
  audit:{at:string;actor:string;action:string;resource:string;ref?:string;items?:string;total?:number;paid?:number;discount?:number}[];
};
const actions:Record<string,string>={created:'Tạo',updated:'Cập nhật',paid:'Thu tiền',cancelled:'Hủy',deleted:'Xóa',opened:'Mở',closed:'Đóng',revoked:'Đăng xuất',activated:'Kích hoạt',synced:'Đồng bộ',password_changed:'Đổi mật khẩu',items_added:'Thêm món', kitchen_sent:'Báo bếp'};
const areas:Record<string,string>={orders:'đơn hàng',shifts:'ca',sessions:'thiết bị',users:'nhân viên',tables:'bàn',cashbook:'sổ quỹ',payroll:'lương',products:'món',promotions:'khuyến mại'};
function OwnerPanel({branch}:{branch:string|null}){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const {data,refetch,isError}=useQuery<Summary>({
    queryKey:['operations',branch],enabled:open,refetchInterval:open?15000:false,
    queryFn:async()=>(await api.get('/operations')).data
  });
  async function revoke(id:string){
    if(busy||!window.confirm('Đăng xuất thiết bị này? Người dùng cần đăng nhập lại.'))return;
    setBusy(true);setError('');
    try{await api.post('/operations/revoke',{id});await refetch();}
    catch{setError('Không đăng xuất được. Hãy tải lại danh sách.');}
    finally{setBusy(false);}
  }
  const groups:[string,[string,number][]][] = data ? [
    ['Đã thu (đ)',[['Hôm nay',data.sales],['Hôm qua',data.previous],['Giảm giá hôm nay',data.discount]]],
    ['Theo người thu (đ)',data.staff],['Món bán chạy (số lượng)',data.items],['Khung giờ thanh toán (đơn)',data.hours]
  ] : [];
  function exportReport(print:boolean){
    if(!data)return;
    const rows=groups.flatMap(([title,list])=>[[title,''],...list]);
    const esc=(v:string|number)=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    if(print){
      const w=window.open('','_blank');
      if(!w){setError('Hãy cho phép mở cửa sổ in.');return;}
      w.opener=null;
      w.document.write('<!doctype html><meta charset="utf-8"><title>Quán Thịt POS</title><style>body{font:15px sans-serif}table{width:100%;border-collapse:collapse}td{padding:9px;border-bottom:1px solid #ddd}td+td{text-align:right}</style><h2>Quán Thịt · '+esc(data.today)+'</h2><table>'+rows.map(([a,b])=>'<tr><td>'+esc(a)+'</td><td>'+esc(b)+'</td></tr>').join('')+'</table>');
      w.document.close();w.focus();w.print();return;
    }
    const xml='<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Doanh thu"><Table><Column ss:Width="220"/><Column ss:Width="120"/>'+rows.map(row=>'<Row>'+row.map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'?'Number':'String')+'">'+esc(v)+'</Data></Cell>').join('')+'</Row>').join('')+'</Table></Worksheet></Workbook>';
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([xml],{type:'application/vnd.ms-excel'}));a.download='Bao-cao-'+data.today+'.xml';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  }
  return <section className="card space-y-3">
    <button className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-bold text-brand-800" aria-expanded={open} onClick={()=>setOpen(!open)}>Báo cáo, thiết bị và nhật ký <span>{open?'−':'+'}</span></button>
    {open && <>
      {isError || error ? <p role="alert">{error||'Không thể tải dữ liệu mới.'}</p>:null}
      {!data&&!isError&&<p>Đang tải…</p>}
      {data&&<>
        <div className="flex flex-wrap gap-2"><button className="btn-outline" onClick={()=>exportReport(false)}>Excel XML</button><button className="btn-outline" onClick={()=>exportReport(true)}>In / Lưu PDF</button></div>
        <div className="grid gap-3 md:grid-cols-2">{groups.map(([title,list])=><article key={title} className="rounded-2xl bg-stone-50 p-3">
          <h3 className="font-semibold">{title}</h3>
          {list.length===0&&<p className="text-sm">Chưa có đơn đã thanh toán</p>}
          {list.map(([label,value])=><div className="flex justify-between gap-3 py-1 text-sm" key={label}><span>{label}</span><b>{Number(value).toLocaleString('vi-VN')}</b></div>)}
        </article>)}</div>
        <details><summary className="cursor-pointer py-3 font-bold">Thiết bị đăng nhập ({data.devices.length})</summary>
        {data.devices.map(d=><div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm">
          <div><b>{d.name} · {d.device}</b><br/>{d.online?'Đang kết nối':'Ngoại tuyến'} · {new Date(d.issuedAt).toLocaleString('vi-VN')}</div>
          {d.current?'Máy này':<button className="btn-outline" disabled={busy} onClick={()=>revoke(d.id)}>Đăng xuất</button>}</div>)}</details>
        <details><summary className="cursor-pointer py-3 font-bold">Nhật ký gần đây</summary>
        {data.audit.map((r,i)=><div className="border-t py-2 text-sm" key={i}><b>{r.actor} · {actions[r.action]||r.action} {areas[r.resource]||r.resource}</b>
          <div>{new Date(r.at).toLocaleString('vi-VN')} · {r.ref}</div>
          {r.items&&<p>{r.items}</p>}{r.total!=null&&<p>Tổng {money(r.total)} · Giảm {money(r.discount||0)} · Đã thu {money(r.paid||0)}</p>}
        </div>)}</details>
      </>}
    </>}
  </section>;
}
