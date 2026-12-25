import { FormEvent, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  DEFAULT_CLOUD_SERVER_URL,
  errMsg,
  getApiBase,
  getApiRoot,
  getSavedServerUrl,
  isBackendUnreachable,
  setSavedServerUrl,
} from '../lib/api';
import { getLocalDemoSession, handleLocalRequest } from '../lib/localDb';
import { Store, useAuth, User } from '../store/auth';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface AuthLoginResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
  stores?: Store[];
}

export default function Login() {
  const { accessToken, setSession, setStores, setStandaloneMode } = useAuth();
  const nav = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [f, setF] = useState({ identifier: '', password: '', name: '', tenantName: '', phone: '' });
  const [showPw, setShowPw] = useState(false);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [slowHint, setSlowHint] = useState(false);
  const [canRetry, setCanRetry] = useState(false);

  // Configurable Cloud / LAN server URL
  const [serverConfigOpen, setServerConfigOpen] = useState(false);
  const [serverInput, setServerInput] = useState(() => getSavedServerUrl());
  const [activeServerLabel, setActiveServerLabel] = useState(() => getApiRoot() || window.location.origin);

  // Offline Owner Password Modal (Private Password Gate)
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerErr, setOwnerErr] = useState('');
  const [ownerLoading, setOwnerLoading] = useState(false);

  // Offline Staff Phone + Password Modal
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [staffPhone, setStaffPhone] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffErr, setStaffErr] = useState('');
  const [staffLoading, setStaffLoading] = useState(false);

  const slowTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (slowTimerRef.current !== null) {
        window.clearTimeout(slowTimerRef.current);
      }
    };
  }, []);

  if (accessToken) return <Navigate to="/dashboard" replace />;

  const completeOfflineLogin = (data: AuthLoginResponse, greeting?: string) => {
    const fallbackStores = getLocalDemoSession().stores;
    setStandaloneMode(true);
    setSession(data.accessToken, data.refreshToken, data.user);
    setStores(data.stores?.length ? data.stores : fallbackStores);
    toast.success(greeting || `Đăng nhập Quan Thit (Offline) — Xin chào ${data.user.name || data.user.phone}`);
    nav('/dashboard');
  };

  const handleSaveServerUrl = () => {
    setSavedServerUrl(serverInput);
    const nextRoot = getApiRoot() || window.location.origin;
    setActiveServerLabel(nextRoot);
    setServerConfigOpen(false);
    setErr('');
    toast.success(`Đã cập nhật máy chủ chung: ${nextRoot}`);
  };

  const handleOwnerOfflineSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setOwnerErr('');
    if (!ownerPassword.trim()) {
      setOwnerErr('Vui lòng nhập mật khẩu riêng của Chủ sở hữu');
      return;
    }
    setOwnerLoading(true);
    try {
      const res = await handleLocalRequest({
        method: 'POST',
        url: '/auth/verify-owner-password',
        data: { password: ownerPassword },
      });
      const data = res.data as AuthLoginResponse;
      setOwnerModalOpen(false);
      setOwnerPassword('');
      completeOfflineLogin(data, `👑 Xin chào ${data.user.name || 'Chủ sở hữu'} (Offline)`);
    } catch (e2) {
      setOwnerErr(errMsg(e2));
    } finally {
      setOwnerLoading(false);
    }
  };

  const handleStaffOfflineSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setStaffErr('');
    if (!staffPhone.trim() || !staffPassword) {
      setStaffErr('Vui lòng nhập đầy đủ SĐT nhân viên và mật khẩu');
      return;
    }
    setStaffLoading(true);
    try {
      const res = await handleLocalRequest({
        method: 'POST',
        url: '/auth/login',
        data: {
          identifier: staffPhone.trim(),
          phone: staffPhone.trim(),
          email: staffPhone.trim(),
          password: staffPassword,
        },
      });
      const data = res.data as AuthLoginResponse;
      setStaffModalOpen(false);
      setStaffPhone('');
      setStaffPassword('');
      completeOfflineLogin(data, `👤 Xin chào ${data.user.name || data.user.phone} (Offline)`);
    } catch (e2) {
      setStaffErr(errMsg(e2));
    } finally {
      setStaffLoading(false);
    }
  };

  const quickFill = (identifier: string) => {
    setMode('login');
    setErr('');
    setCanRetry(false);
    setF((prev) => ({ ...prev, identifier, password: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setCanRetry(false);
    setSlowHint(false);
    setLoading(true);

    if (slowTimerRef.current !== null) {
      window.clearTimeout(slowTimerRef.current);
    }
    slowTimerRef.current = window.setTimeout(() => {
      setSlowHint(true);
    }, 3000);

    const idVal = f.identifier.trim();
    const body =
      mode === 'login'
        ? { identifier: idVal, email: idVal, phone: idVal, password: f.password }
        : {
            tenantName: f.tenantName,
            fullName: f.name,
            name: f.name,
            phone: f.phone,
            email: idVal,
            password: f.password,
          };
    try {
      setStandaloneMode(false);
      const { data } = await axios.post<AuthLoginResponse>(`${getApiBase()}/auth/${mode}`, body, {
        timeout: 45000,
      });
      setStandaloneMode(false);
      setSession(data.accessToken, data.refreshToken, data.user);
      if (data.stores?.length) {
        setStores(data.stores);
      }
      toast.success(`🟢 Đã kết nối máy chủ chung — Xin chào ${data.user?.name || data.user?.phone || data.user?.email || ''}`);
      nav('/dashboard');
    } catch (e2) {
      // NEVER silently divert an Online login attempt into Offline localDb!
      if (isBackendUnreachable(e2)) {
        setErr('Không kết nối được máy chủ chung — hãy kiểm tra mạng hoặc bấm Thử lại');
        setCanRetry(true);
      } else {
        setErr(errMsg(e2));
      }
    } finally {
      if (slowTimerRef.current !== null) {
        window.clearTimeout(slowTimerRef.current);
        slowTimerRef.current = null;
      }
      setSlowHint(false);
      setLoading(false);
    }
  };

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-800 via-brand-600 to-brand-500 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-2xl">
        <div className="text-center">
          <img
            src={`${import.meta.env.BASE_URL}logo.jpg`}
            alt="Quán Thịt — Since 2020"
            className="mx-auto mb-2 h-24 w-24 rounded-2xl bg-white p-1 object-contain shadow-md ring-1 ring-brand-100"
          />
          <h1 className="text-2xl font-extrabold tracking-tight text-brand-600">QUÁN THỊT</h1>
          <p className="text-[11px] font-bold uppercase tracking-widest text-brand-500/80">SINCE 2020</p>
          <p className="mt-0.5 text-xs font-medium text-slate-500">Bán nhanh – Thu chuẩn – Quản gọn</p>
        </div>

        {/* Cloud / Multi-device Sync Indicator */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-900">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold" title={activeServerLabel}>
              🟢 Đồng bộ nhiều máy (Cloud)
            </span>
            <button
              type="button"
              onClick={() => setServerConfigOpen((v) => !v)}
              className="shrink-0 text-[11px] font-semibold text-emerald-700 underline hover:text-emerald-900"
            >
              {serverConfigOpen ? 'Ẩn' : '⚙️ Đổi máy chủ'}
            </button>
          </div>
          <div className="mt-0.5 truncate font-mono text-[10px] text-emerald-700/90">{activeServerLabel}</div>
          {serverConfigOpen && (
            <div className="mt-2 space-y-1.5 border-t border-emerald-200 pt-2">
              <input
                type="url"
                className="input bg-white py-1 text-xs font-mono"
                placeholder={DEFAULT_CLOUD_SERVER_URL}
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
              />
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setServerInput('');
                    setSavedServerUrl('');
                    const nextRoot = getApiRoot() || window.location.origin;
                    setActiveServerLabel(nextRoot);
                    setServerConfigOpen(false);
                    toast.info(`Đã đặt lại máy chủ mặc định: ${nextRoot}`);
                  }}
                  className="text-[11px] text-slate-600 hover:underline"
                >
                  Mặc định
                </button>
                <button
                  type="button"
                  onClick={handleSaveServerUrl}
                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                >
                  Lưu địa chỉ
                </button>
              </div>
            </div>
          )}
        </div>

        {mode === 'login' && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500">Điền nhanh tài khoản Chủ sở hữu:</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => quickFill('0901234567')}
                className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100"
              >
                👑 SĐT (0901234567)
              </button>
              <button
                type="button"
                onClick={() => quickFill('admin@demo.vn')}
                className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100"
              >
                📧 admin@demo.vn
              </button>
            </div>
          </div>
        )}

        {mode === 'register' && (
          <>
            <div>
              <label className="label">Tên cửa hàng / Doanh nghiệp</label>
              <input className="input" required value={f.tenantName} onChange={set('tenantName')} />
            </div>
            <div>
              <label className="label">Họ tên</label>
              <input className="input" required value={f.name} onChange={set('name')} />
            </div>
            <div>
              <label className="label">Số điện thoại</label>
              <input className="input" value={f.phone} onChange={set('phone')} placeholder="VD: 0901234567" />
            </div>
          </>
        )}

        <div>
          <label className="label">{mode === 'login' ? 'Số điện thoại hoặc Email' : 'Email'}</label>
          <input
            className="input"
            required
            placeholder={mode === 'login' ? 'VD: 0901234567 hoặc admin@demo.vn' : 'VD: owner@quanthit.vn'}
            value={f.identifier}
            onChange={set('identifier')}
            autoFocus
          />
        </div>

        <div>
          <label className="label">Mật khẩu</label>
          <div className="relative">
            <input
              className="input pr-14"
              type={showPw ? 'text' : 'password'}
              required
              placeholder="Nhập mật khẩu"
              value={f.password}
              onChange={set('password')}
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              {showPw ? 'Ẩn' : 'Hiện'}
            </button>
          </div>
        </div>

        {slowHint && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-xs font-medium text-blue-800">
            ⏳ Đang đánh thức máy chủ chung Cloud (lần đầu mất 15–30 giây), vui lòng đợi...
          </div>
        )}

        {err && (
          <div className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs font-medium text-red-700">
            <div>⚠️ {err}</div>
            {canRetry && (
              <button
                type="submit"
                disabled={loading}
                className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
              >
                🔄 Thử lại kết nối
              </button>
            )}
          </div>
        )}

        <button className="btn-primary w-full" disabled={loading}>
          {loading ? 'Đang kết nối máy chủ chung...' : mode === 'login' ? '🌐 Đăng nhập đồng bộ (Online)' : 'Đăng ký'}
        </button>

        <div className="flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            className="text-brand-600 hover:underline"
            onClick={() => {
              setErr('');
              setCanRetry(false);
              setMode(mode === 'login' ? 'register' : 'login');
            }}
          >
            {mode === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
          </button>
          <a
            href="/download"
            className="font-semibold text-emerald-700 hover:underline"
          >
            📲 Tải App iPhone &amp; Android
          </a>
        </div>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200" />
          <span className="mx-2 shrink text-[11px] text-slate-400">hoặc dùng riêng không cần mạng</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        {/* Chế độ Offline — Tách riêng rõ ràng */}
        <div className="space-y-2 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3">
          <div className="text-center">
            <div className="text-xs font-semibold uppercase tracking-wide text-amber-900">
              ⚡ Chế độ Offline
            </div>
            <div className="text-[11px] font-medium text-amber-800">
              (Chỉ lưu riêng trên máy này — không đồng bộ máy khác)
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setOwnerPassword('');
              setOwnerErr('');
              setOwnerModalOpen(true);
            }}
            className="w-full rounded-xl bg-gradient-to-r from-brand-500 to-orange-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:from-brand-600 hover:to-orange-600 active:scale-[0.99]"
          >
            👑 Vào Chủ sở hữu (Offline — chỉ lưu riêng trên máy này)
          </button>
          <button
            type="button"
            onClick={() => {
              setStaffPhone('');
              setStaffPassword('');
              setStaffErr('');
              setStaffModalOpen(true);
            }}
            className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:from-emerald-600 hover:to-teal-700 active:scale-[0.99]"
          >
            👤 Vào Nhân viên (Offline — chỉ lưu riêng trên máy này)
          </button>
          <div className="text-center text-[11px] text-amber-800/80">
            🔐 Mật khẩu Chủ sở hữu Offline mặc định: <span className="font-mono font-bold">123456</span>
          </div>
        </div>
      </form>

      {/* Modal 1: Mật khẩu riêng của Chủ sở hữu (Offline) */}
      <Modal
        open={ownerModalOpen}
        onClose={() => setOwnerModalOpen(false)}
        title="🔐 Xác thực Chủ sở hữu (Offline)"
        width="max-w-sm"
      >
        <form onSubmit={handleOwnerOfflineSubmit} className="space-y-3">
          <div className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-800">
            ⚠️ Chế độ Offline: Chỉ lưu riêng trên máy này — không đồng bộ máy khác.
          </div>
          <p className="text-xs text-slate-600">
            Nhập <b>Mật khẩu riêng của Chủ sở hữu</b> để truy cập toàn quyền quản trị, báo cáo doanh thu và quản lý nhân viên.
          </p>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            💡 Mật khẩu mặc định ban đầu: <span className="font-mono font-bold">123456</span> (có thể đổi trong mục <b>Cài đặt → Bảo mật</b>).
          </div>
          <div>
            <label className="label">Mật khẩu Chủ sở hữu</label>
            <input
              type="password"
              className="input font-mono"
              required
              autoFocus
              placeholder="Nhập mật khẩu Chủ sở hữu..."
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
            />
          </div>
          {ownerErr && <div className="rounded-lg bg-red-50 p-2 text-xs font-medium text-red-600">{ownerErr}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-outline" onClick={() => setOwnerModalOpen(false)}>
              Huỷ
            </button>
            <button type="submit" className="btn-primary" disabled={ownerLoading}>
              {ownerLoading ? 'Đang kiểm tra...' : '👑 Xác nhận vào Chủ sở hữu'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal 2: Đăng nhập Nhân viên bằng SĐT + Mật khẩu (Offline) */}
      <Modal
        open={staffModalOpen}
        onClose={() => setStaffModalOpen(false)}
        title="👤 Đăng nhập Nhân viên (Offline)"
        width="max-w-sm"
      >
        <form onSubmit={handleStaffOfflineSubmit} className="space-y-3">
          <div className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-800">
            ⚠️ Chế độ Offline: Chỉ lưu riêng trên máy này — không đồng bộ máy khác.
          </div>
          <p className="text-xs text-slate-600">
            Nhập <b>Số điện thoại</b> và <b>Mật khẩu</b> của tài khoản nhân viên do Chủ sở hữu tạo trong mục <b>Nhân viên</b>.
          </p>
          <div>
            <label className="label">Số điện thoại nhân viên</label>
            <input
              className="input font-mono font-semibold"
              inputMode="tel"
              required
              autoFocus
              placeholder="Nhập SĐT nhân viên do Chủ quán tạo"
              value={staffPhone}
              onChange={(e) => setStaffPhone(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Mật khẩu</label>
            <input
              type="password"
              className="input font-mono"
              required
              placeholder="Nhập mật khẩu nhân viên"
              value={staffPassword}
              onChange={(e) => setStaffPassword(e.target.value)}
            />
          </div>
          {staffErr && <div className="rounded-lg bg-red-50 p-2 text-xs font-medium text-red-600">{staffErr}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-outline" onClick={() => setStaffModalOpen(false)}>
              Huỷ
            </button>
            <button type="submit" className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={staffLoading}>
              {staffLoading ? 'Đang đăng nhập...' : '🔓 Đăng nhập Nhân viên'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
