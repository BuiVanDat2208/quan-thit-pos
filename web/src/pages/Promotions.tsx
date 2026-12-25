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

export default function Promotions() {
  return (
    <CrudPage<Promotion>
      title="Khuyến mãi"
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
