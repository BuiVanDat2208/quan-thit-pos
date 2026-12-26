import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { api, errMsg } from '../lib/api';
import { useAuth } from '../store/auth';
import CrudPage from '../components/CrudPage';
import { dt, money } from '../lib/format';

interface Promotion {
  id: string;
  name: string;
  code?: string;
  type: 'PERCENT' | 'AMOUNT' | 'BUY_X_GET_Y';
  value?: number;
  conditions?: Record<string, unknown>;
  startAt?: string;
  endAt?: string;
  active?: boolean;
}

const TYPE_LABEL: Record<string, string> = {
  PERCENT: 'Giảm %',
  AMOUNT: 'Giảm tiền (VND)',
  BUY_X_GET_Y: 'Mua X tặng Y',
};

function toLocalDatetime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 16);
}

interface Offer {
  day: string;
  percent: number;
  revision: string | null;
  serverTime: number;
  expiresAt: number;
}

export function useDailyOffer() {
  const {storeId, standaloneMode} = useAuth();
  const query = useQuery({
    queryKey: ['daily-offer', storeId], enabled: !!storeId && !standaloneMode,
    queryFn: async () => (await api.get<Offer>('/daily-offer')).data,
    refetchOnWindowFocus: 'always', refetchInterval: 30000, retry: 1,
  });
  const {data, refetch} = query;
  useEffect(() => {
    if (!data || standaloneMode) return;
    const timer = window.setTimeout(() => void refetch(), Math.max(1000, data.expiresAt - data.serverTime + 50));
    return () => window.clearTimeout(timer);
  }, [data, refetch, standaloneMode]);
  return {...query, data: standaloneMode ? undefined : data};
}

export default function Promotions() {
  const {user, standaloneMode} = useAuth();
  const {data, refetch} = useDailyOffer();
  const [percent,setPercent] = useState('');
  const [password,setPassword] = useState('');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  if (user?.role !== 'OWNER') return <Navigate to="/dashboard" replace />;
  const save = async (value: number) => {
    if (!data || busy || !password) return;
    if (!window.confirm(value ? `Giảm ${value}% cho bill mới đến hết ngày ${data.day} (giờ Việt Nam)?` : 'Dừng giảm giá cho bill mới?')) return;
    setBusy(true);
    try {
      await api.post('/daily-offer', {day:data.day, revision:data.revision, percent:value, password});
      setMessage('Đã lưu. Các bill đã mở giữ nguyên mức giảm.');
      setPercent('');
    } catch (e) { setMessage(errMsg(e)); }
    finally { setPassword(''); await refetch(); setBusy(false); }
  };
  return <div className="space-y-5">
    <section className="card space-y-3 p-4">
      <h1 className="text-lg font-bold">Khuyến mại hôm nay</h1>
      {!data ? <p>{standaloneMode ? 'Cần kết nối máy chủ của quán.' : 'Đang kiểm tra chương trình với máy chủ…'}</p> : <>
        <p className="rounded-xl bg-emerald-50 p-3 font-semibold text-emerald-900">
          {data.day.split('-').reverse().join('/')} · {data.percent ? `Đang giảm ${data.percent}%` : 'Chưa áp dụng giảm tự động'}
        </p>
        <p className="text-sm text-slate-600">Áp dụng cho bill mới tại bàn và mang về đến 0 giờ Việt Nam. Không cộng thêm giảm giá khác trên bill. Bill đã lưu giữ nguyên tỷ lệ khi gọi thêm món.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Mức giảm (%)<input className="input" value={percent} inputMode="numeric" placeholder="Từ 1 đến 99" onChange={e=>setPercent(e.target.value)} /></label>
          <label>Mật khẩu chủ quán<input className="input" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} /></label>
        </div>
        {/^[1-9][0-9]?$/.test(percent) && <p>Bill 100.000 đ còn <b>{money(100000 - Number(percent)*1000)}</b></p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" disabled={busy || !password || !/^[1-9][0-9]?$/.test(percent)} onClick={()=>save(Number(percent))}>Áp dụng hôm nay</button>
          {!!data.percent && <button className="btn-outline" disabled={busy || !password} onClick={()=>save(0)}>Dừng khuyến mại</button>}
        </div>
      </>}
      <p role="status">{message}</p>
    </section>
    <ManualPromotions />
  </div>;
}

function ManualPromotions() {
  return (
    <CrudPage<Promotion>
      title="Khuyến mại chọn thủ công"
      endpoint="/promotions"
      queryKey="promotions"
      columns={[
        { key: 'name', label: 'Tên chương trình', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'code', label: 'Mã KM', render: (r) => r.code || '—' },
        {
          key: 'type',
          label: 'Loại',
          render: (r) => (
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
              {TYPE_LABEL[r.type] || r.type}
            </span>
          ),
        },
        {
          key: 'conditions',
          label: 'Giá trị / Điều kiện',
          render: (r) => {
            const c = r.conditions || {};
            if (r.type === 'PERCENT') return `${c.percent ?? r.value ?? 0}%${c.minOrder ? ` (đơn ≥ ${money(Number(c.minOrder))})` : ''}`;
            if (r.type === 'AMOUNT') return `${money(Number(c.amount ?? r.value ?? 0))}${c.minOrder ? ` (đơn ≥ ${money(Number(c.minOrder))})` : ''}`;
            return `Mua ${c.buyQty ?? 2} tặng ${c.getQty ?? 1}`;
          },
        },
        { key: 'startAt', label: 'Bắt đầu', render: (r) => dt(r.startAt) || '—' },
        { key: 'endAt', label: 'Kết thúc', render: (r) => dt(r.endAt) || '—' },
        {
          key: 'active',
          label: 'Trạng thái',
          render: (r) => (
            <span className={`rounded-full px-2 py-0.5 text-xs ${r.active !== false ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
              {r.active !== false ? 'Đang chạy' : 'Tạm dừng'}
            </span>
          ),
        },
      ]}
      fields={[
        { name: 'name', label: 'Tên khuyến mãi', required: true },
        { name: 'code', label: 'Mã áp dụng (tuỳ chọn)', placeholder: 'VD: GIAM10' },
        {
          name: 'type',
          label: 'Loại khuyến mãi',
          type: 'select',
          required: true,
          options: [
            { value: 'PERCENT', label: 'Giảm theo % (PERCENT)' },
            { value: 'AMOUNT', label: 'Giảm tiền mặt (AMOUNT)' },
            { value: 'BUY_X_GET_Y', label: 'Mua X tặng Y (BUY_X_GET_Y)' },
          ],
        },
        { name: 'active', label: 'Kích hoạt', type: 'checkbox' },
        { name: 'startAt', label: 'Thời gian bắt đầu', type: 'datetime' },
        { name: 'endAt', label: 'Thời gian kết thúc', type: 'datetime' },
        {
          name: 'conditions',
          label: 'Điều kiện (JSON)',
          type: 'json',
          placeholder: '{"percent": 10, "minOrder": 100000} hoặc {"amount": 20000} hoặc {"buyQty": 2, "getQty": 1}',
        },
      ]}
      defaults={{
        type: 'PERCENT',
        active: true,
        conditions: JSON.stringify({ percent: 10, minOrder: 0 }, null, 2),
      }}
      fromRow={(r) => ({
        name: r.name,
        code: r.code || '',
        type: r.type,
        active: r.active ?? true,
        startAt: toLocalDatetime(r.startAt),
        endAt: toLocalDatetime(r.endAt),
        conditions: JSON.stringify(r.conditions || {}, null, 2),
      })}
      toPayload={(v) => {
        let parsed: Record<string, unknown> = {};
        if (typeof v.conditions === 'string' && v.conditions.trim()) {
          try {
            parsed = JSON.parse(v.conditions);
          } catch {
            throw new Error('JSON điều kiện không hợp lệ');
          }
        } else if (v.conditions && typeof v.conditions === 'object') {
          parsed = v.conditions as Record<string, unknown>;
        }
        return {
          name: v.name,
          code: v.code || undefined,
          type: v.type,
          active: Boolean(v.active),
          startAt: v.startAt ? new Date(String(v.startAt)).toISOString() : undefined,
          endAt: v.endAt ? new Date(String(v.endAt)).toISOString() : undefined,
          conditions: parsed,
        };
      }}
    />
  );
}
