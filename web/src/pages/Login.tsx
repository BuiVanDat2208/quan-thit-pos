import { FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_BASE, errMsg, isBackendUnreachable } from '../lib/api';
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

  if (accessToken) return <Navigate to="/dashboard" replace />;

  const completeOfflineLogin = (data: AuthLoginResponse, greeting?: string) => {
    const fallbackStores = getLocalDemoSession().stores;
    setStandaloneMode(true);
    setSession(data.accessToken, data.refreshToken, data.user);
    setStores(data.stores?.length ? data.stores : fallbackStores);
    toast.success(greeting || `Đăng nhập Quan Thit (Offline) — Xin chào ${data.user.name || data.user.phone}`);
    nav('/dashboard');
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
    setF((prev) => ({ ...prev, identifier, password: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setLoading(true);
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
      const { data } = await axios.post(`${API_BASE}/auth/${mode}`, body, { timeout: 6000 });
      setSession(data.accessToken, data.refreshToken, data.user);
      toast.success(`Đăng nhập thành công — ${data.user?.name || data.user?.phone || data.user?.email || ''}`);
      nav('/dashboard');
    } catch (e2) {
      if (isBackendUnreachable(e2)) {
        try {
          const res = await handleLocalRequest({ method: 'POST', url: `/auth/${mode}`, data: body });
          const data = res.data as AuthLoginResponse;
          completeOfflineLogin(
            data,
            `Máy chủ ngoại tuyến — đã đăng nhập Offline (${data.user?.name || data.user?.phone})`,
          );
        } catch (localErr) {
          setErr(errMsg(localErr));
        }
      } else {
        setErr(errMsg(e2));
      }
    } finally {
      setLoading(false);
    }
  };

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-800 via-brand-600 to-brand-500 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-2xl">
        <div className="text-center">
          <img
            src="/logo.jpg"
            alt="Quán Thịt — Since 2020"
            className="mx-auto mb-2 h-24 w-24 rounded-2xl bg-white p-1 object-contain shadow-md ring-1 ring-brand-100"
          />
          <h1 className="text-2xl font-extrabold tracking-tight text-brand-600">QUÁN THỊT</h1>
          <p className="text-[11px] font-bold uppercase tracking-widest text-brand-500/80">SINCE 2020</p>
          <p className="mt-0.5 text-xs font-medium text-slate-500">Bán nhanh – Thu chuẩn – Quản gọn</p>
        </div>

        {/* Chế độ Offline — Yêu cầu mật khẩu riêng */}
        <div className="space-y-2 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3">
          <div className="text-center text-xs font-semibold uppercase tracking-wide text-amber-800">
            ⚡ Chế độ Offline (Không cần máy chủ)
          </div>
          <button
            type="button"
            onClick={() => {
              setOwnerPassword('');
              setOwnerErr('');
              setOwnerModalOpen(true);
            }}
            className="w-full rounded-xl bg-gradient-to-r from-brand-500 to-orange-500 px-3.5 py-2.5 text-sm font-semibold text-white shadow-md transition hover:from-brand-600 hover:to-orange-600 active:scale-[0.99]"
          >
            👑 Vào bằng Chủ sở hữu (Offline)
          </button>
          <button
            type="button"
            onClick={() => {
              setStaffPhone('');
              setStaffPassword('');
              setStaffErr('');
              setStaffModalOpen(true);
            }}
            className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-3.5 py-2.5 text-sm font-semibold text-white shadow-md transition hover:from-emerald-600 hover:to-teal-700 active:scale-[0.99]"
          >
            👤 Đăng nhập Nhân viên (Offline)
          </button>
          <div className="text-center text-[11px] text-amber-800/80">
            🔐 Tài khoản Chủ sở hữu được bảo vệ bằng mật khẩu riêng (mặc định: <span className="font-mono font-bold">123456</span>)
          </div>
        </div>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200" />
          <span className="mx-2 shrink text-xs text-slate-400">hoặc đăng nhập trực tiếp</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        {mode === 'login' && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500">Điền nhanh SĐT tài khoản Demo:</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => quickFill('0901234567')}
                className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100"
              >
                👑 Chủ (0901234567)
              </button>
              <button
                type="button"
                onClick={() => quickFill('0903333444')}
                className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100"
              >
                👤 NV (0903333444)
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
            placeholder={mode === 'login' ? 'VD: 0903333444 hoặc admin@demo.vn' : 'VD: owner@quanthit.vn'}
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

        {err && <div className="rounded-lg bg-red-50 p-2.5 text-xs font-medium text-red-600">{err}</div>}

        <button className="btn-primary w-full" disabled={loading}>
          {loading ? 'Đang xử lý...' : mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}
        </button>

        <button
          type="button"
          className="w-full text-sm text-brand-600 hover:underline"
          onClick={() => {
            setErr('');
            setMode(mode === 'login' ? 'register' : 'login');
          }}
        >
          {mode === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
        </button>
      </form>

      {/* Modal 1: Mật khẩu riêng của Chủ sở hữu (Offline) */}
      <Modal
        open={ownerModalOpen}
        onClose={() => setOwnerModalOpen(false)}
        title="🔐 Xác thực Chủ sở hữu (Offline)"
        width="max-w-sm"
      >
        <form onSubmit={handleOwnerOfflineSubmit} className="space-y-3">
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
          <p className="text-xs text-slate-600">
            Nhập <b>Số điện thoại</b> và <b>Mật khẩu</b> do Chủ sở hữu cấp (hỗ trợ tất cả nhân viên vừa tạo mới).
          </p>
          <button
            type="button"
            onClick={() => {
              setStaffPhone('0903333444');
              setStaffPassword('123456');
              setStaffErr('');
            }}
            className="w-full rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-left text-xs font-medium text-emerald-800 transition hover:bg-emerald-100"
          >
            ⚡ Điền nhanh Thu ngân mẫu: <span className="font-mono font-bold">0903333444</span> / <span className="font-mono font-bold">123456</span>
          </button>
          <div>
            <label className="label">Số điện thoại nhân viên</label>
            <input
              className="input font-mono font-semibold"
              inputMode="tel"
              required
              autoFocus
              placeholder="VD: 0903333444"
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
