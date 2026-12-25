import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { fmt, money, numInputDisplay, parseNumericText } from '../lib/format';
import { useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface ProductRef {
  id: string;
  name: string;
  sku?: string;
  barcode?: string;
  unit?: string;
  price?: number;
  cost?: number;
}

interface InventoryRow {
  id?: string;
  productId: string;
  storeId: string;
  qty: number;
  product?: ProductRef;
}

export default function Inventory() {
  const qc = useQueryClient();
  const { storeId, stores } = useAuth();
  const [q, setQ] = useState('');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [deltaQty, setDeltaQty] = useState<number>(0);
  const [reason, setReason] = useState('');
  const [toStoreId, setToStoreId] = useState('');

  const { data: invData, isLoading } = useQuery({
    queryKey: ['inventory', storeId, q],
    queryFn: async () =>
      listOf<InventoryRow>((await api.get('/inventory', { params: { storeId, q: q || undefined, limit: 200 } })).data),
  });

  const { data: prodData } = useQuery({
    queryKey: ['products-all'],
    queryFn: async () => listOf<ProductRef>((await api.get('/products', { params: { limit: 500 } })).data),
  });

  const rows = invData || [];
  const products = prodData || [];
  const prodMap = new Map(products.map((p) => [p.id, p]));

  const adjustMut = useMutation({
    mutationFn: () =>
      api.post('/inventory/adjust', {
        productId: selectedProductId,
        storeId,
        qty: Number(deltaQty),
        delta: Number(deltaQty),
        note: reason || undefined,
      }),
    onSuccess: () => {
      toast.success('Đã điều chỉnh tồn kho');
      setAdjustOpen(false);
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const transferMut = useMutation({
    mutationFn: () =>
      api.post('/inventory/transfer', {
        productId: selectedProductId,
        fromStoreId: storeId,
        toStoreId,
        qty: Math.abs(Number(deltaQty)),
        note: reason || undefined,
      }),
    onSuccess: () => {
      toast.success('Đã chuyển kho thành công');
      setTransferOpen(false);
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const openAdjust = (productId = '') => {
    setSelectedProductId(productId || products[0]?.id || '');
    setDeltaQty(0);
    setReason('');
    setAdjustOpen(true);
  };

  const openTransfer = (productId = '') => {
    setSelectedProductId(productId || products[0]?.id || '');
    setDeltaQty(1);
    setReason('');
    const other = stores.find((s) => s.id !== storeId);
    setToStoreId(other?.id || '');
    setTransferOpen(true);
  };

  const totalUnits = rows.reduce((s, r) => s + Number(r.qty || 0), 0);
  const totalValue = rows.reduce((s, r) => {
    const p = r.product || prodMap.get(r.productId);
    return s + Number(r.qty || 0) * Number(p?.cost || p?.price || 0);
  }, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Tồn kho cửa hàng</h1>
        <input
          className="input w-64"
          placeholder="Tìm theo tên / SKU..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="btn-outline" onClick={() => openAdjust()}>
          ± Điều chỉnh kho
        </button>
        {stores.length > 1 && (
          <button className="btn-primary" onClick={() => openTransfer()}>
            ⇄ Chuyển kho
          </button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card">
          <div className="text-xs text-slate-500">Số mặt hàng</div>
          <div className="mt-1 text-2xl font-bold">{fmt(rows.length)}</div>
        </div>
        <div className="card">
          <div className="text-xs text-slate-500">Tổng số lượng tồn</div>
          <div className="mt-1 text-2xl font-bold">{fmt(totalUnits)}</div>
        </div>
        <div className="card">
          <div className="text-xs text-slate-500">Giá trị tồn ước tính</div>
          <div className="mt-1 text-2xl font-bold text-brand-600">{money(totalValue)}</div>
        </div>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Sản phẩm</th>
              <th>ĐVT</th>
              <th className="text-right">Giá vốn</th>
              <th className="text-right">Tồn kho</th>
              <th className="w-40 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="text-center text-slate-400">Đang tải...</td></tr>}
            {!isLoading && !rows.length && <tr><td colSpan={6} className="text-center text-slate-400">Chưa có dữ liệu tồn kho</td></tr>}
            {rows.map((r) => {
              const p = r.product || prodMap.get(r.productId);
              const low = Number(r.qty) <= 5;
              return (
                <tr key={r.id || `${r.storeId}-${r.productId}`} className="hover:bg-slate-50">
                  <td className="font-mono text-xs">{p?.sku || '—'}</td>
                  <td className="font-medium">{p?.name || r.productId}</td>
                  <td>{p?.unit || 'Cái'}</td>
                  <td className="text-right text-slate-500">{money(p?.cost)}</td>
                  <td className="text-right">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${low ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                      {fmt(r.qty)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap text-right">
                    <button className="text-brand-600 hover:underline" onClick={() => openAdjust(r.productId)}>Điều chỉnh</button>
                    {stores.length > 1 && (
                      <button className="ml-3 text-indigo-600 hover:underline" onClick={() => openTransfer(r.productId)}>Chuyển</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Modal điều chỉnh */}
      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="Điều chỉnh tồn kho"
        footer={
          <>
            <button className="btn-outline" onClick={() => setAdjustOpen(false)}>Huỷ</button>
            <button className="btn-primary" disabled={adjustMut.isPending || !selectedProductId || deltaQty === 0} onClick={() => adjustMut.mutate()}>
              Xác nhận
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">Sản phẩm</label>
            <select className="input" value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)}>
              <option value="">-- Chọn sản phẩm --</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} {p.sku ? `(${p.sku})` : ''}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Số lượng thay đổi (+ nhập thêm, - giảm bớt)</label>
            <input
              type="text"
              inputMode="numeric"
              className="input"
              placeholder="0"
              value={numInputDisplay(deltaQty)}
              onChange={(e) => setDeltaQty(parseNumericText(e.target.value, { allowNegative: true }))}
            />
          </div>
          <div>
            <label className="label">Lý do</label>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Kiểm kho, hư hỏng..." />
          </div>
        </div>
      </Modal>

      {/* Modal chuyển kho */}
      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="Chuyển hàng giữa các cửa hàng"
        footer={
          <>
            <button className="btn-outline" onClick={() => setTransferOpen(false)}>Huỷ</button>
            <button className="btn-primary" disabled={transferMut.isPending || !selectedProductId || !toStoreId || deltaQty <= 0} onClick={() => transferMut.mutate()}>
              Chuyển kho
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">Sản phẩm</label>
            <select className="input" value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)}>
              <option value="">-- Chọn sản phẩm --</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Cửa hàng nhận</label>
            <select className="input" value={toStoreId} onChange={(e) => setToStoreId(e.target.value)}>
              <option value="">-- Chọn cửa hàng --</option>
              {stores.filter((s) => s.id !== storeId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Số lượng chuyển</label>
            <input
              type="text"
              inputMode="numeric"
              className="input"
              placeholder="1"
              value={numInputDisplay(deltaQty)}
              onChange={(e) => setDeltaQty(parseNumericText(e.target.value, { min: 0 }))}
            />
          </div>
          <div>
            <label className="label">Ghi chú</label>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
      </Modal>
    </div>
  );
}
