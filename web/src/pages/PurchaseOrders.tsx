import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { dt, fmt, money, numInputDisplay, parseNumericText } from '../lib/format';
import { useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface Supplier { id: string; name: string }
interface Product { id: string; name: string; sku?: string; cost?: number; price?: number }
interface PoItem { productId: string; qty: number; cost: number; product?: Product }
interface PurchaseOrder {
  id: string;
  code?: string;
  supplierId?: string;
  supplier?: Supplier;
  status: string;
  total: number;
  note?: string;
  createdAt?: string;
  receivedAt?: string;
  items?: PoItem[];
}

const STATUS_BADGE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  ORDERED: 'bg-amber-100 text-amber-700',
  RECEIVED: 'bg-green-100 text-green-700',
  CANCELLED: 'bg-red-100 text-red-700',
};
const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Nháp',
  ORDERED: 'Đã đặt',
  RECEIVED: 'Đã nhập kho',
  CANCELLED: 'Đã huỷ',
};

export default function PurchaseOrders() {
  const qc = useQueryClient();
  const storeId = useAuth((s) => s.storeId);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<PurchaseOrder | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [note, setNote] = useState('');
  const [items, setItems] = useState<{ productId: string; qty: number; cost: number }[]>([]);

  const { data: poList, isLoading } = useQuery({
    queryKey: ['purchase-orders', storeId],
    queryFn: async () => listOf<PurchaseOrder>((await api.get('/purchase-orders', { params: { limit: 100 } })).data),
  });
  const { data: suppliers } = useQuery({
    queryKey: ['suppliers-all'],
    queryFn: async () => listOf<Supplier>((await api.get('/suppliers', { params: { limit: 200 } })).data),
  });
  const { data: products } = useQuery({
    queryKey: ['products-all'],
    queryFn: async () => listOf<Product>((await api.get('/products', { params: { limit: 500 } })).data),
  });

  const prodMap = new Map((products || []).map((p) => [p.id, p]));
  const supMap = new Map((suppliers || []).map((s) => [s.id, s.name]));

  const createMut = useMutation({
    mutationFn: () =>
      api.post('/purchase-orders', {
        supplierId: supplierId || undefined,
        storeId,
        note: note || undefined,
        items: items.map((i) => ({ productId: i.productId, qty: Number(i.qty), cost: Math.round(Number(i.cost)) })),
      }),
    onSuccess: () => {
      toast.success('Đã tạo phiếu nhập hàng');
      setOpen(false);
      setItems([]);
      setNote('');
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const receiveMut = useMutation({
    mutationFn: (id: string) => api.post(`/purchase-orders/${id}/receive`, {}),
    onSuccess: () => {
      toast.success('Đã nhập kho thành công');
      setDetail(null);
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const addItem = () => {
    const first = products?.[0];
    if (!first) return toast.error('Chưa có sản phẩm nào');
    setItems((prev) => [...prev, { productId: first.id, qty: 1, cost: Number(first.cost || 0) }]);
  };

  const totalDraft = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.cost || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Phiếu nhập hàng</h1>
        <button
          className="btn-primary"
          onClick={() => {
            setSupplierId(suppliers?.[0]?.id || '');
            setItems(products?.[0] ? [{ productId: products[0].id, qty: 1, cost: Number(products[0].cost || 0) }] : []);
            setNote('');
            setOpen(true);
          }}
        >
          + Tạo phiếu nhập
        </button>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Mã phiếu</th>
              <th>Nhà cung cấp</th>
              <th>Ngày tạo</th>
              <th>Trạng thái</th>
              <th className="text-right">Tổng tiền</th>
              <th className="w-44 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="text-center text-slate-400">Đang tải...</td></tr>}
            {!isLoading && !(poList || []).length && <tr><td colSpan={6} className="text-center text-slate-400">Chưa có phiếu nhập</td></tr>}
            {(poList || []).map((po) => (
              <tr key={po.id} className="hover:bg-slate-50">
                <td className="font-mono font-medium">{po.code || po.id.slice(0, 8)}</td>
                <td>{po.supplier?.name || (po.supplierId ? supMap.get(po.supplierId) : '') || '—'}</td>
                <td>{dt(po.createdAt)}</td>
                <td>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[po.status] || 'bg-slate-100'}`}>
                    {STATUS_LABEL[po.status] || po.status}
                  </span>
                </td>
                <td className="text-right font-semibold">{money(po.total)}</td>
                <td className="whitespace-nowrap text-right">
                  <button className="text-brand-600 hover:underline" onClick={() => setDetail(po)}>Chi tiết</button>
                  {po.status !== 'RECEIVED' && po.status !== 'CANCELLED' && (
                    <button
                      className="ml-3 text-green-600 hover:underline"
                      disabled={receiveMut.isPending}
                      onClick={() => confirm('Xác nhận nhập hàng vào kho?') && receiveMut.mutate(po.id)}
                    >
                      Nhập kho
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Modal tạo PO */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Tạo phiếu nhập hàng"
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-outline" onClick={() => setOpen(false)}>Huỷ</button>
            <button
              className="btn-primary"
              disabled={createMut.isPending || !items.length}
              onClick={() => createMut.mutate()}
            >
              {createMut.isPending ? 'Đang lưu...' : `Tạo phiếu (${money(totalDraft)})`}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Nhà cung cấp</label>
              <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">-- Chọn NCC --</option>
                {(suppliers || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Ghi chú</label>
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Đợt nhập hàng..." />
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">Danh sách hàng nhập</span>
              <button type="button" className="btn-outline px-2 py-1 text-xs" onClick={addItem}>+ Thêm dòng</button>
            </div>
            <div className="space-y-2">
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2">
                  <select
                    className="input col-span-6"
                    value={it.productId}
                    onChange={(e) => {
                      const p = prodMap.get(e.target.value);
                      setItems((arr) => arr.map((x, i) => (i === idx ? { ...x, productId: e.target.value, cost: Number(p?.cost ?? x.cost) } : x)));
                    }}
                  >
                    {(products || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="input col-span-2"
                    placeholder="1"
                    value={numInputDisplay(it.qty)}
                    onChange={(e) => setItems((arr) => arr.map((x, i) => (i === idx ? { ...x, qty: parseNumericText(e.target.value, { min: 0 }) } : x)))}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    className="input col-span-3"
                    placeholder="0"
                    value={numInputDisplay(it.cost)}
                    onChange={(e) => setItems((arr) => arr.map((x, i) => (i === idx ? { ...x, cost: parseNumericText(e.target.value, { min: 0 }) } : x)))}
                  />
                  <button
                    type="button"
                    className="col-span-1 text-center text-red-500 hover:text-red-700"
                    onClick={() => setItems((arr) => arr.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Modal chi tiết PO */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={`Chi tiết phiếu nhập ${detail?.code || detail?.id.slice(0, 8) || ''}`}
        width="max-w-xl"
        footer={
          detail && detail.status !== 'RECEIVED' && detail.status !== 'CANCELLED' ? (
            <button className="btn-primary" disabled={receiveMut.isPending} onClick={() => receiveMut.mutate(detail.id)}>
              Xác nhận nhập kho
            </button>
          ) : undefined
        }
      >
        {detail && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3">
              <div>Nhà cung cấp: <b>{detail.supplier?.name || (detail.supplierId ? supMap.get(detail.supplierId) : '') || '—'}</b></div>
              <div>Trạng thái: <b>{STATUS_LABEL[detail.status] || detail.status}</b></div>
              <div>Ngày tạo: {dt(detail.createdAt)}</div>
              <div>Tổng tiền: <b className="text-brand-600">{money(detail.total)}</b></div>
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th className="text-right">SL</th>
                  <th className="text-right">Giá nhập</th>
                  <th className="text-right">Thành tiền</th>
                </tr>
              </thead>
              <tbody>
                {(detail.items || []).map((i, idx) => (
                  <tr key={idx}>
                    <td>{i.product?.name || prodMap.get(i.productId)?.name || i.productId}</td>
                    <td className="text-right">{fmt(i.qty)}</td>
                    <td className="text-right">{money(i.cost)}</td>
                    <td className="text-right font-medium">{money(i.qty * i.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}
