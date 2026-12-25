import { FormEvent, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import {
  BANK_NAMES,
  buildStaticVietQrUrl,
  DEFAULT_BANK_ACCOUNT,
} from '../lib/localDb';
import { useAuth, useSettings } from '../store/auth';
import { announcePayment } from '../lib/speech';
import { pendingCount, syncNow } from '../lib/offline';
import { printReceipt } from '../components/Receipt';
import { toast } from '../components/Toast';

interface BankAccount {
  id: string;
  bankBin: string;
  bankName?: string;
  accountNo: string;
  accountName: string;
  provider: 'SEPAY' | 'CASSO' | 'PAYOS';
  isDefault?: boolean;
}

export default function Settings() {
  const qc = useQueryClient();
  const { user, stores, storeId } = useAuth();
  const {
    speakerEnabled,
    speakerVolume,
    speakerRate,
    paperSize,
    autoPrint,
    toggleSpeaker,
    setSpeakerVolume,
    setSpeakerRate,
    setPaperSize,
    setAutoPrint,
  } = useSettings();

  const [testAmount, setTestAmount] = useState(250000);
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const [bankForm, setBankForm] = useState({
    id: DEFAULT_BANK_ACCOUNT.id,
    bankBin: DEFAULT_BANK_ACCOUNT.bankBin,
    accountNo: DEFAULT_BANK_ACCOUNT.accountNo,
    accountName: DEFAULT_BANK_ACCOUNT.accountName,
    provider: DEFAULT_BANK_ACCOUNT.provider as 'SEPAY' | 'CASSO' | 'PAYOS',
  });

  const store = stores.find((s) => s.id === storeId);

  const { data: banksData } = useQuery({
    queryKey: ['bank-accounts'],
    queryFn: async () => listOf<BankAccount>((await api.get('/bank-accounts', { params: { limit: 20 } })).data),
  });

  useEffect(() => {
    const def = (banksData || []).find((b) => b.isDefault) || (banksData || [])[0];
    if (def) {
      setBankForm({
        id: def.id,
        bankBin: def.bankBin,
        accountNo: def.accountNo,
        accountName: def.accountName,
        provider: def.provider || 'SEPAY',
      });
    }
  }, [banksData]);

  useEffect(() => {
    pendingCount().then(setPending);
  }, []);

  const saveBankMut = useMutation({
    mutationFn: async () => {
      const payload = {
        bankBin: bankForm.bankBin,
        accountNo: bankForm.accountNo.trim(),
        accountName: bankForm.accountName.trim().toUpperCase(),
        provider: bankForm.provider,
        isDefault: true,
      };
      if (bankForm.id && (banksData || []).some((b) => b.id === bankForm.id)) {
        return (await api.patch(`/bank-accounts/${bankForm.id}`, payload)).data;
      }
      return (await api.post('/bank-accounts', payload)).data;
    },
    onSuccess: () => {
      toast.success('✅ Đã lưu tài khoản ngân hàng VietQR (Tĩnh & Động)');
      qc.invalidateQueries({ queryKey: ['bank-accounts'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handleSaveBank = (e: FormEvent) => {
    e.preventDefault();
    if (!bankForm.accountNo.trim() || !bankForm.accountName.trim()) {
      return toast.error('Vui lòng nhập đầy đủ số tài khoản và tên chủ tài khoản');
    }
    saveBankMut.mutate();
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const n = await syncNow();
      setPending(await pendingCount());
      if (n > 0) toast.success(`Đã đồng bộ ${n} đơn offline`);
      else toast.info('Không có đơn nào cần đồng bộ');
    } catch {
      toast.error('Đồng bộ thất bại');
    } finally {
      setSyncing(false);
    }
  };

  const handleTestPrint = () => {
    printReceipt({
      code: 'QT-TEST01',
      createdAt: new Date().toISOString(),
      cashier: user?.name || user?.email,
      tableName: 'Bàn 01',
      items: [
        { name: 'Ba chỉ bò Mỹ nướng tảng', qty: 2, price: 139000, modifiers: [{ name: 'Thêm phô mai kéo sợi', price: 25000 }] },
        { name: 'Bia Tiger Bạc ướp lạnh', qty: 2, price: 25000 },
      ],
      subtotal: 378000,
      discount: 0,
      total: 378000,
      paid: 400000,
      change: 22000,
      method: 'CASH',
    });
  };

  const staticQrPreview = buildStaticVietQrUrl(bankForm.bankBin, bankForm.accountNo, bankForm.accountName);

  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-16 md:pb-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">⚙️ Cài đặt hệ thống — Quan Thit</h1>
        <p className="text-xs text-slate-500">Loa báo tiền (Loa Heo Vàng), VietQR MB Bank, máy in nhiệt &amp; đồng bộ ngoại tuyến</p>
      </div>

      {/* Loa báo tiền (Loa Heo Vàng) + MB Bank QR Tĩnh/Động */}
      <div id="speaker" className="card space-y-4 border-2 border-amber-200 bg-gradient-to-br from-amber-50/40 via-white to-orange-50/30">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">🐷 Loa báo tiền (Loa Heo Vàng / Biến động số dư)</h2>
            <p className="text-xs text-slate-600">
              Phát tiếng chuông <b>&quot;TING!&quot;</b> trong trẻo và đọc to giọng tiếng Việt <b>&quot;Nhận thành công ... đồng&quot;</b> ngay khi tiền về tài khoản.
            </p>
          </div>
          <button
            type="button"
            className={speakerEnabled ? 'btn-primary' : 'btn-outline'}
            onClick={toggleSpeaker}
          >
            {speakerEnabled ? '🔊 Loa đang bật' : '🔇 Loa đang tắt'}
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Âm lượng Loa Heo Vàng: {Math.round(speakerVolume * 100)}%</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={speakerVolume}
              onChange={(e) => setSpeakerVolume(Number(e.target.value))}
              className="w-full accent-brand-500"
            />
          </div>
          <div>
            <label className="label">Tốc độ giọng đọc: {speakerRate.toFixed(1)}x</label>
            <input
              type="range"
              min={0.6}
              max={1.6}
              step={0.1}
              value={speakerRate}
              onChange={(e) => setSpeakerRate(Number(e.target.value))}
              className="w-full accent-brand-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-xl bg-white p-3 border border-amber-200/70">
          <div className="w-48">
            <label className="label">Số tiền thử loa (VND)</label>
            <input
              type="number"
              className="input font-bold"
              value={testAmount}
              onChange={(e) => setTestAmount(Number(e.target.value))}
            />
          </div>
          <button
            type="button"
            className="btn bg-amber-500 px-4 py-2 text-white hover:bg-amber-600"
            onClick={() => announcePayment(testAmount || 250000, undefined, true)}
          >
            🔔 Thử tiếng TING + Đọc tiền
          </button>
        </div>

        {/* Inline MB Bank QR Tĩnh / Động config */}
        <div className="grid gap-4 border-t border-amber-200/60 pt-4 md:grid-cols-12">
          <form onSubmit={handleSaveBank} className="space-y-3 md:col-span-7">
            <div className="text-sm font-bold text-slate-800">🏦 Tài khoản nhận tiền VietQR (Tĩnh &amp; Động)</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Ngân hàng</label>
                <select
                  className="input"
                  value={bankForm.bankBin}
                  onChange={(e) => setBankForm({ ...bankForm, bankBin: e.target.value })}
                >
                  {Object.entries(BANK_NAMES).map(([bin, name]) => (
                    <option key={bin} value={bin}>
                      {name} ({bin})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Cổng đối soát tự động</label>
                <select
                  className="input"
                  value={bankForm.provider}
                  onChange={(e) => setBankForm({ ...bankForm, provider: e.target.value as 'SEPAY' | 'CASSO' | 'PAYOS' })}
                >
                  <option value="SEPAY">SePay</option>
                  <option value="CASSO">Casso</option>
                  <option value="PAYOS">PayOS</option>
                </select>
              </div>
              <div>
                <label className="label">Số tài khoản</label>
                <input
                  className="input font-mono font-semibold"
                  value={bankForm.accountNo}
                  onChange={(e) => setBankForm({ ...bankForm, accountNo: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Chủ tài khoản (không dấu)</label>
                <input
                  className="input uppercase font-semibold"
                  value={bankForm.accountName}
                  onChange={(e) => setBankForm({ ...bankForm, accountName: e.target.value.toUpperCase() })}
                />
              </div>
            </div>
            <button type="submit" className="btn-primary text-xs" disabled={saveBankMut.isPending}>
              {saveBankMut.isPending ? 'Đang lưu...' : '💾 Cập nhật tài khoản VietQR'}
            </button>
          </form>

          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-3 text-center md:col-span-5">
            <div className="text-xs font-bold text-brand-600">🏷️ Xem trước VietQR Tĩnh tại quầy</div>
            <img
              src={staticQrPreview}
              alt="VietQR Tĩnh"
              className="my-2 h-40 w-40 rounded-lg border object-contain p-1"
            />
            <div className="text-xs font-semibold text-slate-800">
              {BANK_NAMES[bankForm.bankBin] || bankForm.bankBin} • <span className="font-mono">{bankForm.accountNo}</span>
            </div>
            <div className="text-[11px] font-bold text-slate-600">{bankForm.accountName}</div>
          </div>
        </div>
      </div>

      {/* Máy in hoá đơn */}
      <div className="card space-y-4">
        <h2 className="text-base font-bold text-slate-800">🖨️ Máy in hoá đơn nhiệt &amp; Phiếu bếp</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Khổ giấy in</label>
            <select
              className="input"
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as '80' | '58')}
            >
              <option value="80">Khổ 80mm (tiêu chuẩn)</option>
              <option value="58">Khổ 58mm (mini)</option>
            </select>
          </div>
          <div className="flex items-end">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand-500"
                checked={autoPrint}
                onChange={(e) => setAutoPrint(e.target.checked)}
              />
              Tự động in hoá đơn sau khi thanh toán
            </label>
          </div>
        </div>
        <div>
          <button type="button" className="btn-outline" onClick={handleTestPrint}>
            🖨️ In hoá đơn mẫu Quan Thit
          </button>
        </div>
      </div>

      {/* Đồng bộ offline & Thông tin cửa hàng */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card space-y-2">
          <h2 className="text-base font-bold text-slate-800">📡 Đồng bộ ngoại tuyến</h2>
          <p className="text-sm text-slate-600">
            Trạng thái mạng:{' '}
            <b className={navigator.onLine ? 'text-green-600' : 'text-red-600'}>
              {navigator.onLine ? 'Trực tuyến' : 'Ngoại tuyến'}
            </b>
          </p>
          <p className="text-sm text-slate-600">
            Đơn hàng chờ đồng bộ: <b>{pending}</b>
          </p>
          <button type="button" className="btn-outline" disabled={syncing} onClick={handleSync}>
            {syncing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
          </button>
        </div>

        <div className="card space-y-1 text-sm">
          <h2 className="text-base font-bold text-slate-800">🏪 Chi nhánh hiện tại</h2>
          <div>Tên: <b>{store?.name || 'Quan Thit'}</b></div>
          <div>Địa chỉ: {store?.address || '—'}</div>
          <div>Điện thoại: {store?.phone || '—'}</div>
          <div>Nhân viên: {user?.name || user?.email} ({user?.role})</div>
        </div>
      </div>
    </div>
  );
}
