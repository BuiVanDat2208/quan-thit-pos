import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { dt, money, numInputDisplay, parseNumericText } from '../lib/format';
import { useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface Shift {
  id: string;
  openedAt?: string;
  closedAt?: string;
  income?:number;expenses?:number;nonCash?:number;userName?:string;
  openingCash: number;
  closingCash?: number | null;
  expectedCash?: number | null;
  cashSales?: number;
  vietqrSales?: number;
  cardSales?: number;
  totalSales?: number;
  orderCount?: number;
  status?: string;
  note?: string;
  user?: { name?: string; email?: string };
}

export default function Shifts() {
  const qc = useQueryClient();
  const storeId = useAuth((s) => s.storeId);
  const [openingCash, setOpeningCash] = useState(500000);
  const [closeModal, setCloseModal] = useState(false);
  const [closingCash, setClosingCash] = useState(0);
  const [note, setNote] = useState('');

  const { data: current, isLoading } = useQuery({
    queryKey: ['shift-current', storeId],refetchInterval:15000,
    queryFn: async () => {
      try {
        const res = (await api.get('/shifts/current')).data;
        return (res?.shift ?? res) as Shift | null;
      } catch {
        return null;
      }
    },
  });

  const { data: history } = useQuery({
    queryKey: ['shifts-list', storeId],
    queryFn: async () => {
      try {
        return listOf<Shift>((await api.get('/shifts', { params: { limit: 50 } })).data);
      } catch {
        return [];
      }
    },
  });

  const openMut = useMutation({
    mutationFn: () => api.post('/shifts/open', { storeId, openingCash: Math.round(Number(openingCash)) }),
    onSuccess: () => {
      toast.success('Đã mở ca làm việc');
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['shifts-list'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const closeMut = useMutation({
    mutationFn: () =>
      api.post(`/shifts/${current?.id}/close`, {
        expectedCash:current?.expectedCash,
        closingCash: Math.round(Number(closingCash)),
        note: note || undefined,
      }),
    onSuccess: () => {
      toast.success('Đã chốt ca làm việc');
      setCloseModal(false);
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['shifts-list'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const hasOpenShift = Boolean(current && current.id && !current.closedAt);
  const expected = Number(current?.expectedCash ?? (Number(current?.openingCash || 0) + Number(current?.cashSales || 0)));
  const diff = Number(closingCash) - expected;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Ca làm việc & Kết ca</h1>

      {isLoading ? (
        <div className="card text-center text-slate-400">Đang kiểm tra ca hiện tại...</div>
      ) : hasOpenShift && current ? (
        <div className="card space-y-4 border-brand-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">
                Đang trong ca
              </span>
              <div className="mt-1 text-sm text-slate-600">
                Mở ca lúc: <b>{dt(current.openedAt)}</b> • Nhân viên: <b>{current.userName || current.user?.name || current.user?.email || 'Hiện tại'}</b>
              </div>
            </div>
            <button
              className="btn-danger"
              onClick={() => {
                setClosingCash(expected);
                setNote('');
                setCloseModal(true);
              }}
            >
              Chốt ca (Đóng ca)
            </button>
          </div>

          <div className="flex flex-wrap gap-3 rounded-xl bg-stone-50 p-3 text-sm">
            <span>Bán tiền mặt <b>{money(current.cashSales??0)}</b></span>
            <span>Thẻ và chuyển khoản <b>{money(current.nonCash??0)}</b></span>
            <span>Thu khác <b>{money(current.income??0)}</b></span>
            <span>Chi tiền mặt <b>{money(current.expenses??0)}</b></span>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Tiền đầu ca</div>
              <div className="mt-1 text-lg font-bold">{money(current.openingCash)}</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Tiền mặt dự kiến</div>
              <div className="mt-1 text-lg font-bold text-brand-600">{money(expected)}</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Doanh thu ca</div>
              <div className="mt-1 text-lg font-bold text-green-600">{money(current.totalSales ?? current.cashSales ?? 0)}</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Số đơn hàng</div>
              <div className="mt-1 text-lg font-bold">{current.orderCount ?? 0}</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="card max-w-md space-y-3">
          <h2 className="text-base font-semibold">Mở ca làm việc mới</h2>
          <p className="text-sm text-slate-500">Nhập số tiền mặt có sẵn trong két để bắt đầu ca bán hàng.</p>
          <div>
            <label className="label">Tiền đầu ca (VND)</label>
            <input
              type="text"
              inputMode="numeric"
              className="input"
              placeholder="0"
              value={numInputDisplay(openingCash)}
              onChange={(e) => setOpeningCash(parseNumericText(e.target.value, { min: 0 }))}
            />
          </div>
          <button className="btn-primary w-full" disabled={openMut.isPending} onClick={() => openMut.mutate()}>
            {openMut.isPending ? 'Đang mở ca...' : 'Mở ca ngay'}
          </button>
        </div>
      )}

      {/* Lịch sử ca */}
      <div className="card overflow-x-auto p-0">
        <div className="border-b px-4 py-3 font-semibold">Lịch sử ca làm việc</div>
        <table className="table">
          <thead>
            <tr>
              <th>Mở ca</th>
              <th>Đóng ca</th>
              <th>Nhân viên</th>
              <th className="text-right">Đầu ca</th>
              <th className="text-right">Dự kiến</th>
              <th className="text-right">Thực tế</th>
              <th className="text-right">Chênh lệch</th>
            </tr>
          </thead>
          <tbody>
            {!(history || []).length && (
              <tr><td colSpan={7} className="text-center text-slate-400">Chưa có lịch sử ca</td></tr>
            )}
            {(history || []).map((s) => {
              const exp = Number(s.expectedCash ?? s.openingCash);
              const act = s.closingCash != null ? Number(s.closingCash) : null;
              const delta = act != null ? act - exp : null;
              return (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td>{dt(s.openedAt)}</td>
                  <td>{s.closedAt ? dt(s.closedAt) : <span className="text-green-600 font-medium">Đang mở</span>}</td>
                  <td>{s.user?.name || s.user?.email || '—'}</td>
                  <td className="text-right">{money(s.openingCash)}</td>
                  <td className="text-right">{money(exp)}</td>
                  <td className="text-right">{act != null ? money(act) : '—'}</td>
                  <td className={`text-right font-medium ${delta == null ? '' : delta === 0 ? 'text-green-600' : 'text-red-600'}`}>
                    {delta != null ? `${delta > 0 ? '+' : ''}${money(delta)}` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Modal đóng ca */}
      <Modal
        open={closeModal}
        onClose={() => setCloseModal(false)}
        title="Chốt ca làm việc"
        footer={
          <>
            <button className="btn-outline" onClick={() => setCloseModal(false)}>Huỷ</button>
            <button className="btn-danger" disabled={closeMut.isPending} onClick={() => closeMut.mutate()}>
              {closeMut.isPending ? 'Đang chốt ca...' : 'Xác nhận chốt ca'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex justify-between rounded-lg bg-slate-50 p-3 text-sm">
            <span>Tiền mặt dự kiến trong két:</span>
            <b className="text-brand-600">{money(expected)}</b>
          </div>
          <div>
            <label className="label">Tiền mặt thực tế kiểm đếm (VND)</label>
            <input
              type="text"
              inputMode="numeric"
              className="input text-lg font-semibold"
              placeholder="0"
              value={numInputDisplay(closingCash)}
              onChange={(e) => setClosingCash(parseNumericText(e.target.value, { min: 0 }))}
            />
          </div>
          <div className={`flex justify-between rounded-lg p-3 text-sm font-semibold ${diff === 0 ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-800'}`}>
            <span>Chênh lệch:</span>
            <span>{diff > 0 ? `+${money(diff)} (Thừa)` : diff < 0 ? `${money(diff)} (Thiếu)` : '0 đ (Khớp)'}</span>
          </div>
          <div>
            <label className="label">Ghi chú kết ca</label>
            <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
      </Modal>
    </div>
  );
}
