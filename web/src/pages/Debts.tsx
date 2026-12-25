import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { dt, money, numInputDisplay, parseNumericText } from '../lib/format';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface DebtParty {
  id: string;
  name: string;
  phone?: string;
  debt: number;
  type?: 'CUSTOMER' | 'SUPPLIER';
}

interface DebtTx {
  id: string;
  amount: number;
  method?: string;
  note?: string;
  createdAt?: string;
  customer?: { name: string };
  supplier?: { name: string };
}

export default function Debts() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'CUSTOMER' | 'SUPPLIER'>('CUSTOMER');
  const [payTarget, setPayTarget] = useState<DebtParty | null>(null);
  const [amount, setAmount] = useState<number>(0);
  const [method, setMethod] = useState('CASH');
  const [note, setNote] = useState('');

  const { data: debtResp, isLoading } = useQuery({
    queryKey: ['debts', tab],
    queryFn: async () => (await api.get('/debts', { params: { type: tab, limit: 100 } })).data,
  });

  const { data: customers } = useQuery({
    queryKey: ['customers-debt'],
    enabled: tab === 'CUSTOMER',
    queryFn: async () => listOf<DebtParty>((await api.get('/customers', { params: { limit: 200 } })).data),
  });

  const { data: suppliers } = useQuery({
    queryKey: ['suppliers-debt'],
    enabled: tab === 'SUPPLIER',
    queryFn: async () => listOf<DebtParty>((await api.get('/suppliers', { params: { limit: 200 } })).data),
  });

  const rawList = listOf<DebtParty & DebtTx>(debtResp);
  const parties: DebtParty[] =
    (tab === 'CUSTOMER' ? customers : suppliers)?.filter((p) => Number(p.debt || 0) !== 0) ||
    rawList.filter((r) => 'debt' in r && Number(r.debt || 0) !== 0);

  const transactions: DebtTx[] = Array.isArray((debtResp as { transactions?: DebtTx[] })?.transactions)
    ? (debtResp as { transactions: DebtTx[] }).transactions
    : rawList.filter((r) => 'amount' in r);

  const totalDebt = parties.reduce((s, p) => s + Number(p.debt || 0), 0);

  const payMut = useMutation({
    mutationFn: async () => {
      if (!payTarget) return;
      const body: Record<string, unknown> = {
        amount: Math.round(Number(amount)),
        method,
        note: note || undefined,
        type: tab,
      };
      if (tab === 'CUSTOMER') body.customerId = payTarget.id;
      else body.supplierId = payTarget.id;
      return api.post('/debts/pay', body);
    },
    onSuccess: () => {
      toast.success('Đã ghi nhận thanh toán công nợ');
      setPayTarget(null);
      qc.invalidateQueries({ queryKey: ['debts'] });
      qc.invalidateQueries({ queryKey: ['customers-debt'] });
      qc.invalidateQueries({ queryKey: ['suppliers-debt'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const openPay = (p: DebtParty) => {
    setPayTarget(p);
    setAmount(Math.max(0, Number(p.debt || 0)));
    setMethod('CASH');
    setNote('');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-bold">Quản lý công nợ</h1>
        <div className="flex rounded-lg border bg-white p-1">
          <button
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === 'CUSTOMER' ? 'bg-brand-500 text-white' : 'text-slate-600'}`}
            onClick={() => setTab('CUSTOMER')}
          >
            Công nợ Khách hàng
          </button>
          <button
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === 'SUPPLIER' ? 'bg-brand-500 text-white' : 'text-slate-600'}`}
            onClick={() => setTab('SUPPLIER')}
          >
            Công nợ Nhà cung cấp
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card">
          <div className="text-sm text-slate-500">Tổng {tab === 'CUSTOMER' ? 'khách hàng còn nợ' : 'nợ nhà cung cấp'}</div>
          <div className="mt-1 text-2xl font-bold text-red-600">{money(totalDebt)}</div>
        </div>
        <div className="card">
          <div className="text-sm text-slate-500">Số đối tượng có công nợ</div>
          <div className="mt-1 text-2xl font-bold text-slate-800">{parties.length}</div>
        </div>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>{tab === 'CUSTOMER' ? 'Khách hàng' : 'Nhà cung cấp'}</th>
              <th>Số điện thoại</th>
              <th className="text-right">Dư nợ hiện tại</th>
              <th className="w-36 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={4} className="text-center text-slate-400">Đang tải...</td></tr>}
            {!isLoading && !parties.length && (
              <tr><td colSpan={4} className="text-center text-slate-400">Không có công nợ tồn đọng</td></tr>
            )}
            {parties.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50">
                <td className="font-medium">{p.name}</td>
                <td>{p.phone || '—'}</td>
                <td className="text-right font-semibold text-red-600">{money(p.debt)}</td>
                <td className="text-right">
                  <button className="btn-primary px-3 py-1 text-xs" onClick={() => openPay(p)}>
                    {tab === 'CUSTOMER' ? 'Thu nợ' : 'Trả nợ'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {transactions.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <div className="border-b px-4 py-3 font-semibold">Lịch sử giao dịch công nợ</div>
          <table className="table">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Đối tượng</th>
                <th>Phương thức</th>
                <th>Ghi chú</th>
                <th className="text-right">Số tiền</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id}>
                  <td>{dt(t.createdAt)}</td>
                  <td>{t.customer?.name || t.supplier?.name || '—'}</td>
                  <td>{t.method || '—'}</td>
                  <td>{t.note || '—'}</td>
                  <td className="text-right font-medium">{money(t.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={!!payTarget}
        onClose={() => setPayTarget(null)}
        title={`${tab === 'CUSTOMER' ? 'Thu nợ khách hàng' : 'Trả nợ nhà cung cấp'}: ${payTarget?.name || ''}`}
        footer={
          <>
            <button className="btn-outline" onClick={() => setPayTarget(null)}>Huỷ</button>
            <button
              className="btn-primary"
              disabled={payMut.isPending || amount <= 0}
              onClick={() => payMut.mutate()}
            >
              {payMut.isPending ? 'Đang lưu...' : 'Xác nhận thanh toán'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            Dư nợ hiện tại: <b className="text-red-600">{money(payTarget?.debt)}</b>
          </div>
          <div>
            <label className="label">Số tiền thanh toán (VND)</label>
            <input
              type="text"
              inputMode="numeric"
              className="input"
              placeholder="0"
              value={numInputDisplay(amount)}
              onChange={(e) => setAmount(parseNumericText(e.target.value, { min: 0 }))}
            />
          </div>
          <div>
            <label className="label">Phương thức</label>
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="CASH">Tiền mặt</option>
              <option value="VIETQR">Chuyển khoản</option>
              <option value="CARD">Thẻ</option>
            </select>
          </div>
          <div>
            <label className="label">Ghi chú</label>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: Thu nợ đợt 1" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
