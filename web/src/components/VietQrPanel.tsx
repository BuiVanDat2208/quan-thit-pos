import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { money } from '../lib/format';
import { buildStaticVietQrUrl, buildVietQrUrl, DEFAULT_BANK_ACCOUNT } from '../lib/localDb';
import { useAuth } from '../store/auth';
import { toast } from './Toast';

export interface VietQrInfo {
  qrDataUrl?: string;
  staticQrUrl?: string;
  amount: number;
  content: string;
  bankAccount?: {
    bankBin?: string;
    bankName?: string;
    accountNo?: string;
    accountName?: string;
  };
}

export default function VietQrPanel({
  orderId,
  orderCode,
  amount,
  qr,
  submitting,
  onConfirmPaid,
  onAutoConfirmed,
  onBack,
  defaultTab = 'dynamic',
}: {
  orderId?: string;
  orderCode: string;
  amount: number;
  qr: VietQrInfo;
  submitting?: boolean;
  onConfirmPaid: () => void;
  onAutoConfirmed?: (paidAmount: number) => void;
  onBack: () => void;
  defaultTab?: 'dynamic' | 'static';
}) {
  const standaloneMode = useAuth((s) => s.standaloneMode);
  const [tab, setTab] = useState<'dynamic' | 'static'>(defaultTab);
  const [seconds, setSeconds] = useState(300);
  const autoFiredRef = useRef(false);
  const onAutoRef = useRef(onAutoConfirmed);
  onAutoRef.current = onAutoConfirmed;

  useEffect(() => {
    setSeconds(300);
    autoFiredRef.current = false;
    const t = window.setInterval(() => {
      setSeconds((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [orderCode, orderId]);

  // Tự động kiểm tra trạng thái đơn mỗi 2 giây (dự phòng khi WebSocket tạm ngủ trên iPhone/Android)
  // Ngay khi webhook ngân hàng báo tiền về (status === 'PAID'), tự động hoàn tất bill luôn!
  useEffect(() => {
    if (!orderId || standaloneMode) return;
    let cancelled = false;
    const checkPaid = async () => {
      if (cancelled || autoFiredRef.current) return;
      try {
        const res = await api.get(`/orders/${orderId}`);
        const ord = res.data as { status?: string; paid?: number; total?: number } | null;
        if (!cancelled && ord && ord.status === 'PAID' && !autoFiredRef.current) {
          autoFiredRef.current = true;
          const paidAmt = Number(ord.paid || ord.total || amount || 0);
          if (onAutoRef.current) {
            onAutoRef.current(paidAmt);
          } else {
            window.dispatchEvent(
              new CustomEvent('payment.received', {
                detail: {
                  orderId,
                  orderCode,
                  amount: paidAmt,
                  method: 'VIETQR',
                  at: new Date().toISOString(),
                },
              }),
            );
          }
        }
      } catch {
        /* ignore transient network poll errors */
      }
    };
    const poll = window.setInterval(checkPaid, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [orderId, orderCode, amount, standaloneMode]);

  const bankBin = qr.bankAccount?.bankBin || DEFAULT_BANK_ACCOUNT.bankBin;
  const bankName = qr.bankAccount?.bankName || DEFAULT_BANK_ACCOUNT.bankName;
  const accountNo = qr.bankAccount?.accountNo || DEFAULT_BANK_ACCOUNT.accountNo;
  const accountName = qr.bankAccount?.accountName || DEFAULT_BANK_ACCOUNT.accountName;
  const content = qr.content || (orderCode.startsWith('QT') ? orderCode : `QT${orderCode}`);
  const amt = qr.amount || amount;

  const dynamicUrl = qr.qrDataUrl || buildVietQrUrl(bankBin, accountNo, accountName, amt, content);
  const staticUrl = qr.staticQrUrl || buildStaticVietQrUrl(bankBin, accountNo, accountName);

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className="space-y-4 text-center">
      {/* Live Waiting Banner — Always visible so staff know QR stays open until transfer completes */}
      <div className="rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-50 px-3.5 py-2.5 text-left shadow-sm">
        <div className="flex items-start gap-2.5">
          <span className="relative mt-1 flex h-3 w-3 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-amber-500" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="animate-pulse text-xs font-bold leading-snug text-amber-900 sm:text-sm">
              ⏳ Đang chờ tiền chuyển khoản về {bankName} {accountNo} ({accountName})...
            </div>
            <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-700">
              <span>Tự động hoàn tất &amp; hiện hóa đơn ngay khi nhận tiền</span>
              <span className="rounded-full bg-amber-200/70 px-2 py-0.5 font-mono font-bold text-amber-900">
                {mm}:{ss}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Dynamic vs Static Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => setTab('dynamic')}
          className={`rounded-lg py-2 text-xs font-semibold transition ${
            tab === 'dynamic'
              ? 'bg-brand-500 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          ⚡ VietQR Động (Tự điền tiền)
        </button>
        <button
          type="button"
          onClick={() => setTab('static')}
          className={`rounded-lg py-2 text-xs font-semibold transition ${
            tab === 'static'
              ? 'bg-brand-500 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          🏷️ VietQR Tĩnh (Quét nhanh)
        </button>
      </div>

      {tab === 'dynamic' ? (
        <>
          <img
            src={dynamicUrl}
            alt="VietQR Động"
            className="mx-auto aspect-square h-auto w-64 max-w-full rounded-xl border border-slate-200 bg-white p-2 object-contain shadow-sm"
          />

          <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-left text-sm border border-slate-200">
            <div className="flex flex-wrap justify-between gap-x-2">
              <span className="text-slate-500">Ngân hàng:</span>
              <b>{bankName}</b>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2">
              <span className="text-slate-500">Số tài khoản:</span>
              <b className="font-mono text-slate-900">{accountNo}</b>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2">
              <span className="text-slate-500">Chủ tài khoản:</span>
              <b>{accountName}</b>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2">
              <span className="text-slate-500">Số tiền chính xác:</span>
              <b className="text-lg text-brand-600">{money(amt)}</b>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Nội dung CK:</span>
              <div className="flex items-center gap-2">
                <b className="font-mono text-brand-700">{content}</b>
                <button
                  type="button"
                  className="btn-outline px-2 py-0.5 text-xs"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(content)
                      .then(() => toast.success('Đã sao chép nội dung chuyển khoản'))
                  }
                >
                  Copy
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="mx-auto max-w-xs overflow-hidden rounded-2xl border-2 border-brand-500 bg-white shadow-md">
          <div className="flex items-center justify-center gap-2 bg-gradient-to-r from-brand-700 to-brand-500 px-4 py-2.5 text-white">
            <img src={`${import.meta.env.BASE_URL}logo.jpg`} alt="Quán Thịt" className="h-8 w-8 rounded-lg bg-white p-0.5 object-contain shadow-sm" />
            <div className="text-left">
              <div className="text-sm font-bold tracking-wide">QUÁN THỊT — VIETQR TĨNH</div>
              <div className="text-[11px] opacity-90">Quét mã chuyển khoản nhanh</div>
            </div>
          </div>
          <div className="p-3">
            <img
              src={staticUrl}
              alt="VietQR Tĩnh MB Bank"
              className="mx-auto aspect-square h-auto w-56 max-w-full rounded-lg object-contain"
            />
            <div className="mt-2 rounded-lg bg-brand-50 p-2 text-xs text-slate-700">
              <div className="font-bold text-brand-700">{bankName} • {accountNo}</div>
              <div className="font-semibold text-slate-900">{accountName}</div>
              <div className="mt-1 text-slate-500">Số tiền đơn này: <b className="text-brand-600">{money(amt)}</b></div>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button type="button" className="btn-outline" onClick={onBack} disabled={submitting}>
          Quay lại
        </button>
        <button
          type="button"
          className="btn bg-emerald-600 px-4 py-2 font-semibold text-white shadow-sm hover:bg-emerald-700"
          disabled={submitting}
          onClick={onConfirmPaid}
        >
          {submitting ? 'Đang xác nhận...' : '✅ Đã nhận tiền (Xác nhận thủ công)'}
        </button>
      </div>
    </div>
  );
}
