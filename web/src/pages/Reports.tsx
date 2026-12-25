import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, listOf } from '../lib/api';
import { fmt, isoDate, money } from '../lib/format';
import { useAuth } from '../store/auth';

interface SummaryResp {
  revenue?: number;
  totalRevenue?: number;
  orders?: number;
  orderCount?: number;
  profit?: number;
  grossProfit?: number;
  avgOrderValue?: number;
  debt?: number;
}

interface SalesDay {
  date: string;
  revenue: number;
  orders?: number;
  profit?: number;
}

interface TopProduct {
  productId?: string;
  name: string;
  qty: number;
  revenue: number;
}

interface InvValueResp {
  totalValue?: number;
  totalCost?: number;
  totalRetail?: number;
  totalQty?: number;
  items?: { productId: string; name: string; qty: number; cost: number; value: number }[];
}

export default function Reports() {
  const storeId = useAuth((s) => s.storeId);
  const today = new Date();
  const weekAgo = new Date(today.getTime() - 13 * 86400000);
  const [from, setFrom] = useState(isoDate(weekAgo));
  const [to, setTo] = useState(isoDate(today));
  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');

  const { data: summary } = useQuery({
    queryKey: ['report-summary', storeId, from, to],
    queryFn: async () => (await api.get('/reports/summary', { params: { from, to } })).data as SummaryResp,
  });

  const { data: byDay } = useQuery({
    queryKey: ['report-sales-by-day', storeId, from, to],
    queryFn: async () => listOf<SalesDay>((await api.get('/reports/sales-by-day', { params: { from, to } })).data),
  });

  const { data: topProds } = useQuery({
    queryKey: ['report-top-products', storeId, from, to],
    queryFn: async () => listOf<TopProduct>((await api.get('/reports/top-products', { params: { from, to, limit: 10 } })).data),
  });

  const { data: invVal } = useQuery({
    queryKey: ['report-inventory-value', storeId],
    queryFn: async () => (await api.get('/reports/inventory-value')).data as InvValueResp,
  });

  const revenue = Number(summary?.revenue ?? summary?.totalRevenue ?? 0);
  const orderCount = Number(summary?.orders ?? summary?.orderCount ?? 0);
  const profit = Number(summary?.profit ?? summary?.grossProfit ?? 0);
  const avgOrder = Number(summary?.avgOrderValue ?? (orderCount > 0 ? Math.round(revenue / orderCount) : 0));
  const invTotal = Number(invVal?.totalValue ?? invVal?.totalCost ?? 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-bold">Báo cáo kinh doanh</h1>
        <div className="flex items-center gap-2 text-sm">
          <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          <span>→</span>
          <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card">
          <div className="text-xs text-slate-500">Doanh thu</div>
          <div className="mt-1 text-2xl font-bold text-brand-600">{money(revenue)}</div>
        </div>
        <div className="card">
          <div className="text-xs text-slate-500">Số đơn hàng</div>
          <div className="mt-1 text-2xl font-bold">{fmt(orderCount)}</div>
          <div className="text-xs text-slate-400">TB: {money(avgOrder)}/đơn</div>
        </div>
        <div className="card">
          <div className="text-xs text-slate-500">Lợi nhuận gộp</div>
          <div className="mt-1 text-2xl font-bold text-green-600">{money(profit)}</div>
        </div>
        <div className="card">
          <div className="text-xs text-slate-500">Giá trị tồn kho</div>
          <div className="mt-1 text-2xl font-bold text-indigo-600">{money(invTotal)}</div>
          {invVal?.totalQty != null && <div className="text-xs text-slate-400">Tổng SL: {fmt(invVal.totalQty)}</div>}
        </div>
      </div>

      {/* Sales by day chart */}
      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">Doanh thu theo ngày</h2>
          <div className="flex gap-1">
            <button className={`btn px-2.5 py-1 text-xs ${chartType === 'bar' ? 'bg-brand-500 text-white' : 'btn-outline'}`} onClick={() => setChartType('bar')}>Biểu đồ cột</button>
            <button className={`btn px-2.5 py-1 text-xs ${chartType === 'line' ? 'bg-brand-500 text-white' : 'btn-outline'}`} onClick={() => setChartType('line')}>Biểu đồ đường</button>
          </div>
        </div>
        <div className="h-72 w-full">
          {(byDay || []).length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              {chartType === 'bar' ? (
                <BarChart data={byDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                  <YAxis tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(v: number) => money(v)} />
                  <Bar dataKey="revenue" name="Doanh thu" fill="#e6391e" radius={[4, 4, 0, 0]} />
                </BarChart>
              ) : (
                <LineChart data={byDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                  <YAxis tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(v: number) => money(v)} />
                  <Line type="monotone" dataKey="revenue" name="Doanh thu" stroke="#e6391e" strokeWidth={2.5} dot={{ r: 3 }} />
                </LineChart>
              )}
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              Chưa có dữ liệu doanh thu trong khoảng thời gian này
            </div>
          )}
        </div>
      </div>

      {/* Top products */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card overflow-x-auto p-0">
          <div className="border-b px-4 py-3 font-semibold">Top sản phẩm bán chạy</div>
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Sản phẩm</th>
                <th className="text-right">SL bán</th>
                <th className="text-right">Doanh thu</th>
              </tr>
            </thead>
            <tbody>
              {!(topProds || []).length && (
                <tr><td colSpan={4} className="text-center text-slate-400">Chưa có dữ liệu</td></tr>
              )}
              {(topProds || []).map((p, idx) => (
                <tr key={p.productId || idx}>
                  <td className="text-slate-400">{idx + 1}</td>
                  <td className="font-medium">{p.name}</td>
                  <td className="text-right">{fmt(p.qty)}</td>
                  <td className="text-right font-semibold text-brand-700">{money(p.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2 className="mb-3 text-base font-semibold">Biểu đồ Top sản phẩm</h2>
          <div className="h-64 w-full">
            {(topProds || []).length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={(topProds || []).slice(0, 7)} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number) => money(v)} />
                  <Bar dataKey="revenue" name="Doanh thu" fill="#10b981" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">Chưa có dữ liệu</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
