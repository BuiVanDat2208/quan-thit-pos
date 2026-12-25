import { useEffect, useRef, useState } from 'react';
import { dt, fmt } from '../lib/format';
import { DEFAULT_BANK_ACCOUNT } from '../lib/localDb';
import Modal from './Modal';
import { printReceipt, ReceiptData } from './Receipt';

export interface PaidBillData {
  orderCode: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  tableName?: string;
  takeawayCode?: string;
  amount: number;
  paid?: number;
  change?: number;
  method: string;
  bankName?: string;
  accountNo?: string;
  accountName?: string;
  paidAt?: string;
  itemCount: number;
  cashier?: string;
  recipientName?: string;
  receipt: ReceiptData;
}

function formatMethodLabel(bill: PaidBillData): string {
  const m = (bill.method || '').toUpperCase();
  if (m === 'VIETQR') {
    const bankName = bill.bankName || DEFAULT_BANK_ACCOUNT.bankName;
    const accountNo = bill.accountNo || DEFAULT_BANK_ACCOUNT.accountNo;
    const accountName = bill.accountName || DEFAULT_BANK_ACCOUNT.accountName;
    return `Chuyển khoản VietQR • ${bankName} ${accountNo} (${accountName})`;
  }
  if (m === 'CASH') return 'Tiền mặt';
  if (m === 'CARD') return 'Thẻ';
  if (m === 'DEBT') return 'Ghi công nợ';
  return bill.method || 'Thanh toán';
}

export default function PaidBillModal({
  bill,
  onClose,
  autoCloseSeconds = 8,
}: {
  bill: PaidBillData | null;
  onClose: () => void;
  autoCloseSeconds?: number;
}) {
  const [secondsLeft, setSecondsLeft] = useState(autoCloseSeconds);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!bill) return;
    setSecondsLeft(autoCloseSeconds);
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          window.setTimeout(() => onCloseRef.current(), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [bill, autoCloseSeconds]);

  if (!bill) return null;

  const cleanBillNo = bill.orderCode.replace(/^#/, '');
  const isTakeaway = bill.orderType === 'TAKEAWAY' || Boolean(bill.takeawayCode);
  const cleanMvCode = bill.takeawayCode ? bill.takeawayCode.replace(/^#/, '') : '';
  const placeBadge = isTakeaway
    ? `🛍️ Mang về${cleanMvCode ? ` #${cleanMvCode}` : ''}`
    : `🌿 ${bill.tableName || 'Tại bàn'}`;
  const methodText = formatMethodLabel(bill);
  const isVietQr = (bill.method || '').toUpperCase() === 'VIETQR';
  const paidTime = dt(bill.paidAt || new Date().toISOString());
  const progressPct = Math.max(0, Math.min(100, Math.round((secondsLeft / Math.max(1, autoCloseSeconds)) * 100)));

  return (
    <Modal open={Boolean(bill)} onClose={onClose} width="max-w-md" hideHeader>
      <div className="overflow-hidden rounded-2xl bg-white">
        {/* Celebratory Emerald Header */}
        <div className="bg-gradient-to-br from-emerald-600 via-emerald-500 to-teal-500 px-5 pb-5 pt-6 text-center text-white">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white text-emerald-600 shadow-lg ring-4 ring-white/30">
            <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="mt-3 text-xl font-black tracking-wide uppercase">
            ✅ THANH TOÁN THÀNH CÔNG
          </h2>
          <p className="mt-0.5 text-xs font-medium text-emerald-50">
            {isVietQr ? 'Đã xác nhận tiền chuyển khoản & cập nhật doanh thu' : 'Hóa đơn đã được ghi nhận & hoàn tất'}
          </p>
        </div>

        {/* Highlighted Bill Number & Amount */}
        <div className="space-y-4 p-5">
          <div className="rounded-2xl border-2 border-emerald-200 bg-gradient-to-b from-emerald-50/70 to-white px-4 py-4 text-center shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
              Mã hóa đơn đã thanh toán
            </div>
            <div className="mt-1 font-mono text-3xl font-black tracking-wider text-slate-900 sm:text-4xl">
              BILL #{cleanBillNo}
            </div>

            {/* Table / Takeaway Badge */}
            <div className="mt-2.5 flex justify-center">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-extrabold shadow-sm ${
                  isTakeaway
                    ? 'border border-amber-300 bg-amber-100 text-amber-900'
                    : 'border border-emerald-300 bg-emerald-100 text-emerald-900'
                }`}
              >
                {placeBadge}
              </span>
            </div>

            {/* Amount Paid */}
            <div className="mt-3 border-t border-dashed border-slate-200 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Số tiền đã thanh toán
              </div>
              <div className="mt-0.5 text-3xl font-black tracking-tight text-brand-600 sm:text-4xl">
                {fmt(bill.amount)}đ
              </div>
              {(bill.method || '').toUpperCase() === 'CASH' && Boolean(bill.change && bill.change > 0) && (
                <div className="mt-1 text-xs font-semibold text-emerald-700">
                  Khách đưa: {fmt(bill.paid || bill.amount)}đ • Tiền thừa: {fmt(bill.change)}đ
                </div>
              )}
            </div>
          </div>

          {/* Bill Metadata Summary */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs sm:text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-slate-500">Phương thức:</span>
              <span className="text-right font-bold text-slate-900">{methodText}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500">Thời gian:</span>
              <span className="font-semibold text-slate-800">{paidTime}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500">Số lượng món:</span>
              <span className="font-semibold text-slate-800">{fmt(bill.itemCount)} món</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500">Thu ngân:</span>
              <span className="font-semibold text-slate-800">{bill.cashier || 'Thu ngân'}</span>
            </div>
            {bill.recipientName && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Người nhận:</span>
                <span className="font-semibold text-slate-800">{bill.recipientName}</span>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => printReceipt(bill.receipt)}
              className="btn-outline border-slate-300 py-2.5 text-sm font-bold text-slate-800 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
            >
              🖨️ In hóa đơn
            </button>
            <button
              type="button"
              onClick={onClose}
              className="btn relative overflow-hidden bg-emerald-600 py-2.5 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700"
            >
              <span className="relative z-10">Hoàn tất (tự đóng sau {secondsLeft}s)</span>
              <span
                className="absolute bottom-0 left-0 h-1 bg-white/40 transition-all duration-1000 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
