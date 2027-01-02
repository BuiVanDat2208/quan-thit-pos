import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import {
  clearCloudMirror,
  CLOUD_MIRROR_UPDATED_EVENT,
  CloudMirrorMeta,
  getCloudMirrorMeta,
  normalizeBackupSnapshot,
  saveCloudMirror,
} from '../lib/cloudMirror';
import { dt, numInputDisplay, parseNumericText } from '../lib/format';
import {
  BANK_NAMES,
  buildStaticVietQrUrl,
  DEFAULT_BANK_ACCOUNT,
} from '../lib/localDb';
import {
  alertPaymentReceived,
  getNotificationPermission,
  pushPhoneAlert,
  requestBrowserNotificationPermission,
  useHeadsUpStore,
} from '../lib/notify';
import { Store, useAuth, User, useSettings } from '../store/auth';
import { useMoneySync, useNotifications } from '../store/notifications';
import { announcePayment } from '../lib/speech';
import { pendingCount, syncNow } from '../lib/offline';
import Modal from '../components/Modal';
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
  const { user, stores, storeId, standaloneMode } = useAuth();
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

  // Browser Push Notification Permission State
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission(),
  );

  // Owner Private Password Change Form
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [showPw, setShowPw] = useState(false);
  const [pwError, setPwError] = useState('');

  // Owner Factory Reset Modal
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const [resetErr, setResetErr] = useState('');

  // Backup & Restore state (OWNER only)
  const [mirrorMeta, setMirrorMeta] = useState<CloudMirrorMeta>(() => getCloudMirrorMeta());
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const { data: healthData } = useQuery({
    queryKey: ['server-health', standaloneMode],
    enabled: user?.role === 'OWNER',
    queryFn: async () =>
      (await api.get('/health')).data as {
        status?: string;
        mode?: string;
        storageMode?: string;
        timestamp?: string;
      },
    retry: 1,
  });

  useEffect(() => {
    const refreshMeta = () => setMirrorMeta(getCloudMirrorMeta());
    refreshMeta();
    window.addEventListener(CLOUD_MIRROR_UPDATED_EVENT, refreshMeta);
    return () => window.removeEventListener(CLOUD_MIRROR_UPDATED_EVENT, refreshMeta);
  }, []);

  const [bankForm, setBankForm] = useState({
    id: DEFAULT_BANK_ACCOUNT.id,
    bankBin: DEFAULT_BANK_ACCOUNT.bankBin,
    accountNo: DEFAULT_BANK_ACCOUNT.accountNo,
    accountName: DEFAULT_BANK_ACCOUNT.accountName,
    provider: DEFAULT_BANK_ACCOUNT.provider as 'SEPAY' | 'CASSO' | 'PAYOS',
    webhookSecret: '',
  });

  const { data: webhookStatus, refetch: refetchWebhookStatus } = useQuery({
    queryKey: ['bank-webhook-status'],
    enabled: user?.role === 'OWNER' || user?.role === 'MANAGER',
    queryFn: async () =>
      (await api.get('/bank-accounts/webhook-status')).data as {
        configured?: boolean;
        source?: string;
        provider?: string;
        webhookUrl?: string;
        recentLogs?: Array<{
          at: string;
          provider: string;
          status: 'MATCHED' | 'UNMATCHED' | 'AUTH_FAILED';
          amount?: number;
          accountNumber?: string;
          content?: string;
          orderCode?: string;
          reason?: string;
        }>;
      },
    retry: 1,
  });

  const store = stores.find((s) => s.id === storeId);

  const { data: banksData } = useQuery({
    queryKey: ['bank-accounts'],
    queryFn: async () => listOf<BankAccount>((await api.get('/bank-accounts', { params: { limit: 20 } })).data),
  });

  useEffect(() => {
    const def = (banksData || []).find((b) => b.isDefault) || (banksData || [])[0];
    if (def) {
      setBankForm((prev) => ({
        ...prev,
        id: def.id,
        bankBin: def.bankBin,
        accountNo: def.accountNo,
        accountName: def.accountName,
        provider: def.provider || 'SEPAY',
      }));
    }
  }, [banksData]);

  useEffect(() => {
    pendingCount().then(setPending);
  }, []);

  const changePasswordMut = useMutation({
    mutationFn: async () => {
      if (!pwForm.currentPassword) throw new Error('Vui lòng nhập mật khẩu hiện tại');
      if (pwForm.newPassword.trim().length < 4) throw new Error('Mật khẩu mới cần tối thiểu 4 ký tự');
      if (pwForm.newPassword !== pwForm.confirmPassword) throw new Error('Mật khẩu nhập lại không khớp');
      return (
        await api.post('/auth/change-password', {
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword.trim(),
        })
      ).data;
    },
    onSuccess: () => {
      setPwError('');
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      pushPhoneAlert({
        category: 'info',
        title: 'Đã cập nhật Mật khẩu Chủ sở hữu 🔐',
        body: 'Mật khẩu riêng mới đã có hiệu lực ngay cho cả đăng nhập & chuyển quyền.',
      });
      toast.success('🔐 Đổi mật khẩu Chủ sở hữu thành công!', { skipNotif: true });
    },
    onError: (e) => {
      const msg = errMsg(e);
      setPwError(msg);
      toast.error(msg);
    },
  });

  const handleChangePassword = (e: FormEvent) => {
    e.preventDefault();
    setPwError('');
    changePasswordMut.mutate();
  };

  const resetDataMut = useMutation({
    mutationFn: async (password: string) => {
      if (!password.trim()) throw new Error('Vui lòng nhập mật khẩu riêng của Chủ sở hữu');
      return (await api.post('/admin/reset-data', { password })).data as {
        ok?: boolean;
        message?: string;
        user?: User;
        stores?: Store[];
      };
    },
    onSuccess: (data) => {
      clearCloudMirror();
      try {
        localStorage.removeItem('mseller-notifications');
        localStorage.removeItem('quanthit-notifications');
      } catch {
        /* ignore */
      }
      useNotifications.getState().clear();
      useHeadsUpStore.getState().clearAll();
      useMoneySync.getState().setSnapshot({
        todayRevenue: 0,
        todayCash: 0,
        todayVietQr: 0,
        todayCard: 0,
        todayOrderCount: 0,
        provisionalTotal: 0,
        activeTableCount: 0,
        pendingTakeawayCount: 0,
        lastPaymentAmount: undefined,
        lastPaymentMethod: undefined,
        lastOrderCode: undefined,
      });
      if (data?.stores?.length) {
        useAuth.getState().setStores(data.stores);
      }
      if (data?.user) {
        useAuth.getState().setUser(data.user);
      }
      qc.clear();
      qc.invalidateQueries();
      setResetModalOpen(false);
      setResetPassword('');
      setResetErr('');
      toast.success('🗑️ Đã xóa toàn bộ dữ liệu thành công — chỉ giữ lại tài khoản Chủ sở hữu!', {
        skipNotif: true,
      });
    },
    onError: (e) => {
      const msg = errMsg(e);
      setResetErr(msg);
      toast.error(msg);
    },
  });

  const handleResetDataSubmit = (e: FormEvent) => {
    e.preventDefault();
    setResetErr('');
    resetDataMut.mutate(resetPassword);
  };

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    try {
      const res = await api.get('/admin/backup');
      const payload = res.data;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `quanthit-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (!standaloneMode) {
        void saveCloudMirror();
      }
      toast.success('💾 Đã tải file sao lưu dữ liệu (.json) thành công!', { skipNotif: true });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleRestoreFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setRestoringBackup(true);
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('File không đúng định dạng JSON hợp lệ');
      }
      const snapshot = normalizeBackupSnapshot(parsed);
      if (!snapshot) {
        throw new Error('Nội dung file sao lưu không hợp lệ');
      }

      await api.post('/admin/restore', {
        mode: 'merge',
        snapshot,
      });

      qc.invalidateQueries();
      if (!standaloneMode) {
        await saveCloudMirror();
      }
      toast.success('♻️ Đã khôi phục & gộp toàn bộ dữ liệu thành công (không làm mất dữ liệu hiện có)!', {
        skipNotif: true,
      });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setRestoringBackup(false);
    }
  };

  const isPostgresPersistent = String(healthData?.storageMode || '')
    .toLowerCase()
    .includes('postgres');

  const handleEnableBrowserNotif = async () => {
    const res = await requestBrowserNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      pushPhoneAlert({
        category: 'payment',
        title: 'Đã bật thông báo hệ thống 🔔',
        body: 'Quan Thit sẽ gửi thông báo nổi kiểu điện thoại khi có thanh toán, đơn mới & mở bàn.',
      });
    } else if (res === 'denied') {
      toast.error('Trình duyệt đang chặn quyền Thông báo. Vui lòng cho phép trong cài đặt trang web.');
    } else if (res === 'unsupported') {
      toast.info('Trình duyệt này chỉ hỗ trợ thông báo nổi trong ứng dụng (Heads-Up Pill).');
    }
  };

  const handlePreviewHeadsUp = () => {
    alertPaymentReceived({
      orderCode: 'QT1005',
      amount: testAmount || 150000,
      method: 'VIETQR',
      tableName: 'Bàn 03',
      bankAccountNo: bankForm.accountNo || DEFAULT_BANK_ACCOUNT.accountNo,
      actorName: user?.name || 'Thu ngân',
    });
  };

  const saveBankMut = useMutation({
    mutationFn: async (secretOverride?: string) => {
      const secretToSave = (secretOverride ?? bankForm.webhookSecret).trim();
      const payload: Record<string, unknown> = {
        bankBin: bankForm.bankBin,
        accountNo: bankForm.accountNo.trim(),
        accountName: bankForm.accountName.trim().toUpperCase(),
        provider: bankForm.provider,
        webhookProvider: bankForm.provider,
        isDefault: true,
      };
      if (secretToSave) {
        payload.webhookSecret = secretToSave;
      }
      if (bankForm.id && (banksData || []).some((b) => b.id === bankForm.id)) {
        return (await api.patch(`/bank-accounts/${bankForm.id}`, payload)).data;
      }
      return (await api.post('/bank-accounts', payload)).data;
    },
    onSuccess: () => {
      toast.success('✅ Đã lưu tài khoản ngân hàng & cấu hình tự động xác nhận VietQR');
      qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      void refetchWebhookStatus();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handleSaveBank = (e: FormEvent) => {
    e.preventDefault();
    if (!bankForm.accountNo.trim() || !bankForm.accountName.trim()) {
      return toast.error('Vui lòng nhập đầy đủ số tài khoản và tên chủ tài khoản');
    }
    saveBankMut.mutate(undefined);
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
  const isManagerOrOwner = user?.role === 'OWNER' || user?.role === 'MANAGER';

  if (!isManagerOrOwner) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 pb-16 md:pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Cài đặt hệ thống — Quán Thịt</h1>
          <p className="text-xs text-slate-500">Chế độ chỉ xem dành cho tài khoản Nhân viên</p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
          <div className="font-bold">🔒 Tài khoản Nhân viên chỉ được xem</div>
          <p className="mt-1 text-xs text-amber-800">
            Bạn không có quyền chỉnh sửa Loa báo tiền, tài khoản ngân hàng VietQR, máy in, máy chủ hoặc các thiết lập hệ thống. Vui lòng liên hệ Chủ sở hữu hoặc Quản lý nếu cần thay đổi.
          </p>
        </div>

        <div className="card space-y-2.5 border border-[#F3DFDC] bg-[#FDF2F0]">
          <h2 className="text-sm font-bold text-slate-900">Thông tin tài khoản</h2>
          <div className="flex justify-between text-xs">
            <span className="text-slate-500">Họ tên</span>
            <span className="font-bold text-slate-900">{user?.name || 'Nhân viên'}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-slate-500">Số điện thoại / Email</span>
            <span className="font-semibold text-slate-800">{user?.phone || user?.email || '-'}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-slate-500">Vai trò</span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">Nhân viên</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-slate-500">Loa báo tiền (Loa Heo Vàng)</span>
            <span className="font-bold text-slate-800">{speakerEnabled ? 'Đang bật' : 'Đang tắt'}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-slate-500">Tài khoản VietQR nhận tiền</span>
            <span className="font-bold text-slate-800">
              {BANK_NAMES[bankForm.bankBin] || 'MB Bank'} • {bankForm.accountNo} ({bankForm.accountName})
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-16 md:pb-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">⚙️ Cài đặt hệ thống — Quan Thit</h1>
        <p className="text-xs text-slate-500">
          Bảo mật Chủ sở hữu / Quản lý, Thông báo kiểu điện thoại, Loa báo tiền (Loa Heo Vàng), VietQR MB Bank &amp; máy in nhiệt
        </p>
      </div>

      {/* 🔐 Bảo mật — Đổi mật khẩu Chủ sở hữu / Quản lý */}
      {isManagerOrOwner && (
        <div className="card space-y-4 border-2 border-brand-200 bg-gradient-to-br from-brand-50/40 via-white to-orange-50/20">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">🔐 Bảo mật — Đổi mật khẩu Chủ sở hữu</h2>
              <p className="text-xs text-slate-600">
                Mật khẩu riêng bảo vệ đăng nhập Chủ sở hữu và ngăn nhân viên tự ý chuyển quyền quản trị (hoạt động cả Online &amp; Offline).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="btn-outline px-2.5 py-1 text-xs"
            >
              {showPw ? '🙈 Ẩn mật khẩu' : '👁️ Hiện mật khẩu'}
            </button>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label">Mật khẩu hiện tại</label>
                <input
                  type={showPw ? 'text' : 'password'}
                  className="input font-mono"
                  required
                  placeholder="VD: 123456"
                  value={pwForm.currentPassword}
                  onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Mật khẩu mới</label>
                <input
                  type={showPw ? 'text' : 'password'}
                  className="input font-mono"
                  required
                  minLength={4}
                  placeholder="Tối thiểu 4 ký tự"
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Nhập lại mật khẩu mới</label>
                <input
                  type={showPw ? 'text' : 'password'}
                  className="input font-mono"
                  required
                  minLength={4}
                  placeholder="Nhập lại mật khẩu mới"
                  value={pwForm.confirmPassword}
                  onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                />
              </div>
            </div>

            {pwError && <div className="rounded-lg bg-red-50 p-2 text-xs font-medium text-red-600">{pwError}</div>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Tài khoản Chủ sở hữu: <b className="font-mono text-slate-700">{user.phone || user.email}</b>
              </span>
              <button type="submit" className="btn-primary" disabled={changePasswordMut.isPending}>
                {changePasswordMut.isPending ? 'Đang cập nhật...' : '🔐 Cập nhật mật khẩu Chủ sở hữu'}
              </button>
            </div>
          </form>

          {/* 🗑️ Factory Reset (OWNER only) inside Security */}
          <div className="rounded-xl border-2 border-red-200 bg-gradient-to-br from-red-50/70 via-white to-rose-50/40 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-red-700">
                  🗑️ Xóa toàn bộ dữ liệu (Chỉ giữ Chủ sở hữu)
                </h3>
                <p className="text-xs text-slate-600">
                  Xóa sạch toàn bộ dữ liệu mẫu &amp; vận hành: sản phẩm, tồn kho, sơ đồ bàn, đơn hàng, khách hàng, nhà cung cấp, phiếu nhập, khuyến mãi, ca làm việc, công nợ, sổ thu chi, bảng lương, hóa đơn điện tử, nhân viên &amp; thông báo.
                </p>
                <p className="text-[11px] font-medium text-emerald-700">
                  ✓ Giữ nguyên: Tài khoản Chủ sở hữu, mật khẩu riêng &amp; tài khoản VietQR MB Bank (6522082003).
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setResetPassword('');
                  setResetErr('');
                  setResetModalOpen(true);
                }}
                className="btn shrink-0 bg-red-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700"
              >
                🗑️ Xóa toàn bộ dữ liệu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 💾 Sao lưu & Khôi phục dữ liệu (OWNER only) */}
      {isManagerOrOwner && (
        <div className="card space-y-4 border-2 border-emerald-200 bg-gradient-to-br from-emerald-50/50 via-white to-teal-50/30">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                💾 Sao lưu &amp; Khôi phục dữ liệu (Không mất dữ liệu khi cập nhật)
              </h2>
              <p className="text-xs text-slate-600">
                Toàn bộ nhân viên, sản phẩm, bàn, đơn hàng, thu chi, bảng lương, khách hàng &amp; tài khoản ngân hàng được bảo vệ và tự động gộp an toàn qua mọi bản cập nhật.
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                isPostgresPersistent
                  ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300'
                  : 'bg-amber-100 text-amber-900 ring-1 ring-amber-300'
              }`}
            >
              {isPostgresPersistent
                ? '🟢 PostgreSQL bền vững (Lưu vĩnh viễn)'
                : '🟡 Tự động sao lưu gương trên máy Chủ quán'}
            </span>
          </div>

          <div className="rounded-xl border border-emerald-200/80 bg-white p-3 text-xs text-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-800">Bản sao lưu gương tự động gần nhất: </span>
                <span className="font-mono font-bold text-emerald-700">
                  {mirrorMeta.savedAt ? dt(mirrorMeta.savedAt) : 'Chưa có (sẽ tự lưu khi có dữ liệu)'}
                </span>
              </div>
              {mirrorMeta.dataScore > 0 && (
                <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  Đã bảo vệ: {mirrorMeta.counts.products} món • {mirrorMeta.counts.tables} bàn • {mirrorMeta.counts.orders} đơn • {Math.max(0, mirrorMeta.counts.users - 1)} NV
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={downloadingBackup}
              className="btn bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
            >
              {downloadingBackup ? 'Đang tạo file sao lưu...' : '⬇️ Tải file sao lưu (.json)'}
            </button>

            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleRestoreFileChange}
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              disabled={restoringBackup}
              className="btn border-2 border-emerald-600 bg-white px-4 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
            >
              {restoringBackup ? 'Đang khôi phục & gộp...' : '📥 Khôi phục & Gộp dữ liệu (.json)'}
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            ✓ Chế độ khôi phục <b>Gộp không ghi đè (Merge)</b>: Giữ nguyên toàn bộ dữ liệu hiện đang có và bổ sung các mục từ file sao lưu mà không xóa dữ liệu cũ.
          </p>
        </div>
      )}

      {/* 📱 Cài app trên iPhone & Android */}
      <div className="card space-y-4 border-2 border-sky-200 bg-gradient-to-br from-sky-50/50 via-white to-indigo-50/40">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src={`${import.meta.env.BASE_URL}logo.jpg`}
              alt="Quán Thịt POS"
              className="h-12 w-12 shrink-0 rounded-2xl bg-white p-0.5 object-contain shadow-sm ring-1 ring-slate-200"
            />
            <div>
              <h2 className="text-base font-bold text-slate-900">📱 Cài app trên iPhone &amp; Android</h2>
              <p className="text-xs text-slate-600">
                Chạy toàn màn hình chuẩn app gốc, hoạt động 100% ngoại tuyến, tự cập nhật OTA, Loa Heo Vàng &amp; Camera quét mã.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
            ✓ iOS &amp; Android Ready
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          <a
            href="/api/v1/ios/QuanThit-iPhone.mobileconfig"
            className="btn bg-brand-600 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-brand-700"
          >
            🍎 Tải Bộ Cài iPhone (1 chạm)
          </a>
          <a
            href="https://github.com/BuiVanDat2208/quan-thit-pos/releases/download/latest/QuanThit-POS-Android.apk"
            target="_blank"
            rel="noopener noreferrer"
            className="btn bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
          >
            🤖 Tải App Android (.APK)
          </a>
          <a
            href="/download"
            className="btn bg-slate-900 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
          >
            📲 Trang tải &amp; Copy link gửi NV
          </a>
        </div>

        <div className="rounded-xl border border-sky-200/80 bg-white p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-900">
              ✨ Cài nhanh iPhone Safari PWA (Khuyên dùng — Không bao giờ hết hạn, tự cập nhật!)
            </div>
            <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10.5px] font-bold text-brand-700">
              Không cần máy tính / Sideload
            </span>
          </div>
          <ol className="space-y-1.5 text-xs text-slate-700">
            <li className="flex items-start gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
                1
              </span>
              <span>
                Mở trang <b>Quán Thịt POS</b> bằng trình duyệt <b>Safari</b> trên iPhone / iPad.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
                2
              </span>
              <span>
                Bấm biểu tượng <b>Chia sẻ (⎋)</b> ở thanh dưới cùng của Safari.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
                3
              </span>
              <span>
                Cuộn xuống chọn <b>&quot;Thêm vào màn hình chính&quot;</b> → Bấm <b>Thêm</b> để dùng full màn hình không thanh Safari, chạy Offline &amp; tự cập nhật OTA!
              </span>
            </li>
          </ol>
        </div>
      </div>

      {/* 📱 Thông báo nổi kiểu điện thoại + Thông báo đẩy hệ thống */}
      <div className="card space-y-3 border border-slate-200 bg-gradient-to-br from-slate-900 via-stone-900 to-slate-800 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">📱 Thông báo nổi kiểu điện thoại &amp; Thông báo hệ thống</h2>
            <p className="text-xs text-zinc-300">
              Hiển thị thẻ thông báo trượt từ cạnh trên màn hình (kiểu VietinBank iPay) kèm chuông và đẩy thông báo ra hệ thống mỗi khi có <b>Thanh toán</b>, <b>Đơn mới</b> hoặc <b>Tạo / Mở bàn</b>.
            </p>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              notifPerm === 'granted'
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                : notifPerm === 'denied'
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/40'
                  : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
            }`}
          >
            {notifPerm === 'granted'
              ? '✓ Thông báo hệ thống đã bật'
              : notifPerm === 'denied'
                ? '✕ Đang bị chặn bởi trình duyệt'
                : notifPerm === 'unsupported'
                  ? '● Chỉ hỗ trợ trong ứng dụng'
                  : '● Chưa bật thông báo hệ thống'}
          </span>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={handleEnableBrowserNotif}
            className="btn bg-gradient-to-r from-brand-500 to-orange-500 px-4 py-2 text-xs font-semibold text-white shadow hover:from-brand-600 hover:to-orange-600"
          >
            🔔 Bật thông báo hệ thống trên điện thoại/máy tính
          </button>
          <button
            type="button"
            onClick={handlePreviewHeadsUp}
            className="btn border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
          >
            📱 Thử thông báo nổi (kiểu VietinBank iPay)
          </button>
        </div>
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

        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-amber-200/70 bg-white p-3">
          <div className="w-48">
            <label className="label">Số tiền thử loa (VND)</label>
            <input
              type="text"
              inputMode="numeric"
              className="input font-bold"
              placeholder="0"
              value={numInputDisplay(testAmount)}
              onChange={(e) => setTestAmount(parseNumericText(e.target.value, { min: 0 }))}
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
                  className="input font-semibold uppercase"
                  value={bankForm.accountName}
                  onChange={(e) => setBankForm({ ...bankForm, accountName: e.target.value.toUpperCase() })}
                />
              </div>
              <div className="sm:col-span-2">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-900">
                      ⚡ Tự động hoàn tất bill khi khách chuyển khoản ({bankForm.provider})
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                        webhookStatus?.configured
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-200 text-amber-900'
                      }`}
                    >
                      {webhookStatus?.configured ? '● Đã bật tự động' : '○ Chưa nhập API Key'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      readOnly
                      className="input bg-white py-1 font-mono text-[11px] text-slate-700"
                      value={
                        webhookStatus?.webhookUrl ||
                        `https://quan-thit-pos.onrender.com/api/v1/webhooks/${bankForm.provider.toLowerCase()}`
                      }
                    />
                    <button
                      type="button"
                      className="btn-outline shrink-0 px-2.5 py-1 text-xs font-bold"
                      onClick={() => {
                        const url =
                          webhookStatus?.webhookUrl ||
                          `https://quan-thit-pos.onrender.com/api/v1/webhooks/${bankForm.provider.toLowerCase()}`;
                        navigator.clipboard
                          .writeText(url)
                          .then(() => toast.success('Đã copy Webhook URL!'));
                      }}
                    >
                      Copy URL
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      className="input bg-white py-1 font-mono text-xs"
                      placeholder="Nhập API Key / Secret từ SePay / Casso (tối thiểu 8 ký tự)..."
                      value={bankForm.webhookSecret}
                      onChange={(e) => setBankForm({ ...bankForm, webhookSecret: e.target.value })}
                    />
                    <button
                      type="button"
                      className="btn-outline shrink-0 px-2.5 py-1 text-[11px] font-bold"
                      onClick={() => {
                        const rnd = Array.from(crypto.getRandomValues(new Uint8Array(16)))
                          .map((b) => b.toString(16).padStart(2, '0'))
                          .join('');
                        setBankForm((f) => ({ ...f, webhookSecret: rnd }));
                      }}
                    >
                      Tạo mã
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className="btn bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                      disabled={saveBankMut.isPending}
                      onClick={() => {
                        const rnd =
                          bankForm.webhookSecret.trim().length >= 8
                            ? bankForm.webhookSecret.trim()
                            : `QT${Array.from(crypto.getRandomValues(new Uint8Array(10)))
                                .map((b) => b.toString(16).padStart(2, '0'))
                                .join('')}`;
                        setBankForm((f) => ({ ...f, webhookSecret: rnd }));
                        const baseUrl =
                          webhookStatus?.webhookUrl ||
                          `https://quan-thit-pos.onrender.com/api/v1/webhooks/${bankForm.provider.toLowerCase()}`;
                        const oneLinkUrl = `${baseUrl}?key=${encodeURIComponent(rnd)}`;
                        navigator.clipboard?.writeText(oneLinkUrl).catch(() => {});
                        saveBankMut.mutate(rnd);
                        toast.success(
                          '⚡ Đã lưu API Key lên máy chủ & copy sẵn Link Webhook trọn gói! Chỉ cần dán link vào my.sepay.vn là xong.',
                        );
                      }}
                    >
                      ⚡ Tự tạo, Lưu &amp; Copy Link trọn gói
                    </button>
                    {bankForm.webhookSecret.trim().length >= 8 && (
                      <button
                        type="button"
                        className="btn-outline px-2.5 py-1.5 text-[11px] font-bold"
                        onClick={() => {
                          const baseUrl =
                            webhookStatus?.webhookUrl ||
                            `https://quan-thit-pos.onrender.com/api/v1/webhooks/${bankForm.provider.toLowerCase()}`;
                          navigator.clipboard
                            ?.writeText(`${baseUrl}?key=${encodeURIComponent(bankForm.webhookSecret.trim())}`)
                            .then(() => toast.success('Đã copy Link Webhook kèm sẵn API Key!'));
                        }}
                      >
                        📋 Copy Link kèm Key
                      </button>
                    )}
                    <a
                      href="https://my.sepay.vn"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-outline px-3 py-1.5 text-[11px] font-bold"
                    >
                      🚀 Mở my.sepay.vn
                    </a>
                  </div>
                  <p className="text-[11px] leading-snug text-emerald-800">
                    Dán <b>Webhook URL</b> và <b>API Key</b> này vào <b>my.sepay.vn → Webhooks</b> (miễn phí cho MB Bank). Khi khách chuyển khoản, bill sẽ <b>tự đóng + giải phóng bàn + Loa báo tiền</b> trên mọi máy nhân viên!
                  </p>
                  {webhookStatus?.recentLogs && webhookStatus.recentLogs.length > 0 ? (
                    <div className="mt-2 space-y-1 rounded-lg border border-emerald-200 bg-white p-2">
                      <div className="text-[11px] font-bold text-slate-700">
                        📡 Lịch sử Webhook ngân hàng gần nhất:
                      </div>
                      {webhookStatus.recentLogs.slice(0, 4).map((log, idx) => (
                        <div
                          key={`${log.at}-${idx}`}
                          className={`rounded px-2 py-1 text-[11px] ${
                            log.status === 'MATCHED'
                              ? 'bg-emerald-50 text-emerald-800'
                              : log.status === 'AUTH_FAILED'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          <b>
                            {log.status === 'MATCHED'
                              ? '✅ Khớp bill'
                              : log.status === 'AUTH_FAILED'
                                ? '🔒 Sai API Key'
                                : '⚠️ Chưa khớp'}
                          </b>
                          {log.amount ? ` • +${log.amount.toLocaleString('vi-VN')}đ` : ''}
                          {log.reason ? ` — ${log.reason}` : ''}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-white/80 px-2 py-1 text-[11px] text-slate-500">
                      📡 Chưa ghi nhận giao dịch nào từ SePay/Casso gửi về máy chủ. Sau khi gắn link &amp; API Key trên <b>my.sepay.vn</b>, mỗi lần có tiền vào hệ thống sẽ báo tại đây.
                    </div>
                  )}
                </div>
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
          <div>Nhân viên: {user?.name || user?.phone || user?.email} ({user?.role})</div>
        </div>
      </div>

      {/* Modal xác nhận Xóa toàn bộ dữ liệu (OWNER only) */}
      <Modal
        open={resetModalOpen}
        onClose={() => !resetDataMut.isPending && setResetModalOpen(false)}
        title="🗑️ Xóa toàn bộ dữ liệu (Chỉ giữ Chủ sở hữu)"
        width="max-w-md"
      >
        <form onSubmit={handleResetDataSubmit} className="space-y-3">
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            <b>⚠️ Cảnh báo:</b> Thao tác này sẽ xóa vĩnh viễn toàn bộ đơn hàng, sản phẩm, bàn, tồn kho, nhân viên, khách hàng, sổ thu chi, bảng lương và thông báo. Chỉ giữ lại tài khoản <b>Chủ sở hữu</b>, mật khẩu riêng và tài khoản ngân hàng <b>MB Bank 6522082003</b>.
          </div>
          <div>
            <label className="label">Mật khẩu riêng của Chủ sở hữu</label>
            <input
              type="password"
              className="input font-mono"
              required
              autoFocus
              placeholder="Nhập mật khẩu Chủ sở hữu để xác nhận..."
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
            />
          </div>
          {resetErr && (
            <div className="rounded-lg bg-red-50 p-2 text-xs font-medium text-red-600">{resetErr}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              className="btn-outline"
              disabled={resetDataMut.isPending}
              onClick={() => setResetModalOpen(false)}
            >
              Huỷ
            </button>
            <button
              type="submit"
              className="btn bg-red-600 text-white hover:bg-red-700"
              disabled={resetDataMut.isPending}
            >
              {resetDataMut.isPending ? 'Đang xóa dữ liệu...' : '🗑️ Xác nhận xóa toàn bộ'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
