import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { dt, fmt, money, numInputDisplay, parseNumericText } from '../lib/format';
import { getLocalDefaultBankAccountNo } from '../lib/localDb';
import { alertPaymentReceived } from '../lib/notify';
import { useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { Pager } from '../components/CrudPage';
import { printReceipt } from '../components/Receipt';
import { toast } from '../components/Toast';

interface OrderItem {
  id?: string;
  productId: string;
  qty: number;
  price: number;
  discount?: number;
  name?: string;
  product?: { name: string };
}

interface Payment {
  id?: string;
  method: string;
  amount: number;
  status?: string;
  createdAt?: string;
}

interface Order {
  id: string;
  code: string;
  status: 'DRAFT' | 'PENDING_PAYMENT' | 'PAID' | 'CANCELLED' | 'REFUNDED';
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  debt: number;
  createdAt?: string;
  customer?: { id: string; name: string; phone?: string };
  user?: { name?: string; email?: string };
  tableName?: string;
  createdByName?: string;
  createdByRole?: string;
  items?: OrderItem[];
  payments?: Payment[];
  note?: string;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: 'Nháp', cls: 'bg-slate-100 text-slate-700' },
  PENDING_PAYMENT: { label: 'Chờ thanh toán', cls: 'bg-amber-100 text-amber-800' },
  PAID: { label: 'Đã thanh toán', cls: 'bg-green-100 text-green-700' },
  CANCELLED: { label: 'Đã huỷ', cls: 'bg-red-100 text-red-700' },
  REFUNDED: { label: 'Hoàn tiền', cls: 'bg-purple-100 text-purple-700' },
};

export default function Orders() {
  const qc = useQueryClient();
  const storeId = useAuth((s) => s.storeId);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState<Order | null>(null);
  const [payModal, setPayModal] = useState<Order | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('CASH');
  const limit = 20;

  const { data, isLoading } = useQuery({
    queryKey: ['orders', storeId, page, q, status],
    queryFn: async () =>
      (await api.get('/orders', { params: { page, limit, q: q || undefined, status: status || undefined } })).data,
  });

  const rows = listOf<Order>(data);
  const total = (data as { total?: number })?.total ?? rows.length;

  const openDetail = async (o: Order) => {
    setDetail(o);
    try {
      const full = (await api.get(`/orders/${o.id}`)).data as Order;
      setDetail(full);
    } catch {
      /* keep list item */
    }
  };

  const payMut = useMutation({
    mutationFn: () => api.post(`/orders/${payModal?.id}/pay`, { method: payMethod, amount: Math.round(Number(payAmount)) }),
    onSuccess: () => {
      if (payModal) {
        alertPaymentReceived({
          orderId: payModal.id,
          orderCode: payModal.code,
          amount: Math.round(Number(payAmount)),
          method: payMethod,
          tableName: payModal.tableName,
          bankAccountNo: getLocalDefaultBankAccountNo(),
        });
      }
      toast.success('Đã thanh toán bổ sung', { skipNotif: true });
      setPayModal(null);
      setDetail(null);
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => api.post(`/orders/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success('Đã huỷ đơn hàng');
      setDetail(null);
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const refundMut = useMutation({
    mutationFn: (id: string) => api.post(`/orders/${id}/refund`, {}),
    onSuccess: () => {
      toast.success('Đã hoàn tiền đơn hàng');
      setDetail(null);
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handlePrint = (o: Order) => {
    printReceipt({
      code: o.code,
      createdAt: o.createdAt,
      cashier: o.createdByName || o.user?.name || o.user?.email,
      tableName: o.tableName,
      customerName: o.customer?.name,
      items: (o.items || []).map((i) => ({
        name: i.product?.name || i.name || i.productId,
        qty: i.qty,
        price: i.price,
        discount: i.discount,
      })),
      subtotal: o.subtotal,
      discount: o.discount,
      total: o.total,
      paid: o.paid,
      debt: o.debt,
      method: o.payments?.[0]?.method,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Lịch sử đơn hàng</h1>
        <input
          className="input w-64"
          placeholder="Tìm mã đơn, khách hàng..."
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
        />
        <select className="input w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">Tất cả trạng thái</option>
          <option value="PAID">Đã thanh toán</option>
          <option value="PENDING_PAYMENT">Chờ thanh toán</option>
          <option value="CANCELLED">Đã huỷ</option>
          <option value="REFUNDED">Hoàn tiền</option>
        </select>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Mã đơn</th>
              <th>Bàn / Quầy</th>
              <th>Thời gian</th>
              <th>Khách hàng</th>
              <th>Trạng thái</th>
              <th className="text-right">Tổng tiền</th>
              <th className="text-right">Đã trả</th>
              <th className="text-right">Còn nợ</th>
              <th className="w-40 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={9} className="text-center text-slate-400">Đang tải...</td></tr>}
            {!isLoading && !rows.length && <tr><td colSpan={9} className="text-center text-slate-400">Chưa có đơn hàng</td></tr>}
            {rows.map((o) => {
              const st = STATUS_META[o.status] || { label: o.status, cls: 'bg-slate-100' };
              return (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="font-mono font-semibold text-brand-700">{o.code}</td>
                  <td>
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {o.tableName || 'Mang về'}
                    </span>
                  </td>
                  <td>{dt(o.createdAt)}</td>
                  <td>{o.customer?.name || 'Khách lẻ'}</td>
                  <td><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span></td>
                  <td className="text-right font-semibold">{money(o.total)}</td>
                  <td className="text-right text-green-700">{money(o.paid)}</td>
                  <td className="text-right text-red-600">{Number(o.debt) > 0 ? money(o.debt) : '—'}</td>
                  <td className="whitespace-nowrap text-right">
                    <button className="text-brand-600 hover:underline" onClick={() => openDetail(o)}>Chi tiết</button>
                    <button className="ml-3 text-slate-600 hover:underline" onClick={() => handlePrint(o)}>In lại</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} total={total} limit={limit} onChange={setPage} />

      {/* Detail Modal */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={`Chi tiết đơn hàng ${detail?.code || ''}`}
        width="max-w-2xl"
        footer={
          detail && (
            <div className="flex w-full flex-wrap justify-between gap-2">
              <div className="flex gap-2">
                {detail.status === 'PENDING_PAYMENT' && (
                  <button
                    className="btn-danger"
                    disabled={cancelMut.isPending}
                    onClick={() => confirm('Huỷ đơn hàng này?') && cancelMut.mutate(detail.id)}
                  >
                    Huỷ đơn
                  </button>
                )}
                {detail.status === 'PAID' && (
                  <button
                    className="btn-outline border-purple-300 text-purple-700"
                    disabled={refundMut.isPending}
                    onClick={() => confirm('Hoàn tiền và nhập lại kho cho đơn này?') && refundMut.mutate(detail.id)}
                  >
                    Hoàn tiền
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                {Number(detail.total) - Number(detail.paid) > 0 && detail.status !== 'CANCELLED' && detail.status !== 'REFUNDED' && (
                  <button
                    className="btn-primary"
                    onClick={() => {
                      setPayModal(detail);
                      setPayAmount(Math.max(0, Number(detail.total) - Number(detail.paid)));
                      setPayMethod('CASH');
                    }}
                  >
                    Thanh toán tiếp
                  </button>
                )}
                <button className="btn-outline" onClick={() => handlePrint(detail)}>🖨️ In hoá đơn</button>
              </div>
            </div>
          )
        }
      >
        {detail && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3">
              <div>Ngày tạo: <b>{dt(detail.createdAt)}</b></div>
              <div>Trạng thái: <b>{STATUS_META[detail.status]?.label || detail.status}</b></div>
              <div>Khách hàng: <b>{detail.customer?.name || 'Khách lẻ'}</b></div>
              <div>Thu ngân: <b>{detail.createdByName || detail.user?.name || detail.user?.email || '—'}</b></div>
              <div>Bàn / Quầy: <b>{detail.tableName || 'Mang về'}</b></div>
            </div>

            <table className="table">
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th className="text-right">SL</th>
                  <th className="text-right">Đơn giá</th>
                  <th className="text-right">Thành tiền</th>
                </tr>
              </thead>
              <tbody>
                {(detail.items || []).map((i, idx) => (
                  <tr key={idx}>
                    <td>{i.product?.name || i.name || i.productId}</td>
                    <td className="text-right">{fmt(i.qty)}</td>
                    <td className="text-right">{money(i.price)}</td>
                    <td className="text-right font-medium">{money(i.qty * i.price - (i.discount || 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="ml-auto max-w-xs space-y-1 border-t pt-2">
              <div className="flex justify-between"><span>Tạm tính:</span><span>{money(detail.subtotal)}</span></div>
              {Number(detail.discount) > 0 && <div className="flex justify-between text-green-600"><span>Giảm giá:</span><span>-{money(detail.discount)}</span></div>}
              <div className="flex justify-between text-base font-bold"><span>Tổng cộng:</span><span>{money(detail.total)}</span></div>
              <div className="flex justify-between text-green-700"><span>Đã thanh toán:</span><span>{money(detail.paid)}</span></div>
              {Number(detail.debt) > 0 && <div className="flex justify-between text-red-600"><span>Còn nợ:</span><span>{money(detail.debt)}</span></div>}
            </div>

            {!!detail.payments?.length && (
              <div>
                <div className="mb-1 font-semibold">Lịch sử thanh toán</div>
                <div className="space-y-1">
                  {detail.payments.map((p, idx) => (
                    <div key={idx} className="flex justify-between rounded bg-slate-50 px-3 py-1.5 text-xs">
                      <span>{p.method} • {dt(p.createdAt)}</span>
                      <b>{money(p.amount)}</b>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Pay Remaining Modal */}
      <Modal
        open={!!payModal}
        onClose={() => setPayModal(null)}
        title={`Thanh toán thêm - ${payModal?.code || ''}`}
        footer={
          <>
            <button className="btn-outline" onClick={() => setPayModal(null)}>Huỷ</button>
            <button className="btn-primary" disabled={payMut.isPending || payAmount <= 0} onClick={() => payMut.mutate()}>
              Xác nhận
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">Số tiền thanh toán (VND)</label>
            <input
              type="text"
              inputMode="numeric"
              className="input"
              placeholder="0"
              value={numInputDisplay(payAmount)}
              onChange={(e) => setPayAmount(parseNumericText(e.target.value, { min: 0 }))}
            />
          </div>
          <div>
            <label className="label">Phương thức</label>
            <select className="input" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              <option value="CASH">Tiền mặt</option>
              <option value="VIETQR">Chuyển khoản VietQR</option>
              <option value="CARD">Thẻ</option>
            </select>
          </div>
        </div>
      </Modal>
    </div>
  );
}
