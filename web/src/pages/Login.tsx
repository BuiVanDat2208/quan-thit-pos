import { FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_BASE, errMsg, isBackendUnreachable } from '../lib/api';
import { getLocalDemoSession, handleLocalRequest } from '../lib/localDb';
import { useAuth } from '../store/auth';
import { toast } from '../components/Toast';

export default function Login() {
  const { accessToken, setSession, setStores, setStandaloneMode } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [f, setF] = useState({ email: '', password: '', name: '', tenantName: '', phone: '' });
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  if (accessToken) return <Navigate to="/dashboard" replace />;

  const enterStandalone = (role: 'OWNER' | 'CASHIER') => {
    const demo = getLocalDemoSession(role);
    setStandaloneMode(true);
    setSession(demo.accessToken, demo.refreshToken, demo.user);
    setStores(demo.stores);
    toast.success(`Đăng nhập Quan Thit (Offline) — Xin chào ${demo.user.name}`);
    nav('/dashboard');
  };

  const quickFill = (email: string) => {
    setMode('login');
    setErr('');
    setF((prev) => ({ ...prev, email, password: '123456' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setLoading(true);
    const body = mode === 'login' ? { email: f.email, password: f.password } : f;
    try {
      setStandaloneMode(false);
      const { data } = await axios.post(`${API_BASE}/auth/${mode}`, body, { timeout: 6000 });
      setSession(data.accessToken, data.refreshToken, data.user);
      toast.success(`Đăng nhập thành công — ${data.user?.name || data.user?.email || ''}`);
      nav('/dashboard');
    } catch (e2) {
      if (isBackendUnreachable(e2)) {
        setStandaloneMode(true);
        const res = await handleLocalRequest({ method: 'POST', url: `/auth/${mode}`, data: body });
        const data = res.data as { accessToken: string; refreshToken: string; user: ReturnType<typeof getLocalDemoSession>['user'] };
        const demo = getLocalDemoSession();
        setSession(data.accessToken, data.refreshToken, data.user);
        setStores(demo.stores);
        toast.info('Máy chủ ngoại tuyến — đã tự động chuyển sang Chế độ Offline (Nội bộ)');
        nav('/dashboard');
      } else {
        setErr(errMsg(e2));
      }
    } finally {
      setLoading(false);
    }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-700 via-brand-600 to-orange-500 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-2xl">
        <div className="text-center">
          <div className="mx-auto mb-1 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-orange-500 text-2xl text-white shadow">
            🔥
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-brand-600">Quan Thit</h1>
          <p className="text-xs font-medium text-slate-500">Bán nhanh – Thu chuẩn – Quản gọn</p>
        </div>

        <div className="space-y-2 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3">
          <div className="text-center text-xs font-semibold uppercase tracking-wide text-amber-800">
            ⚡ Chế độ Offline (Không cần máy chủ)
          </div>
          <button
            type="button"
            onClick={() => enterStandalone('OWNER')}
            className="w-full rounded-xl bg-gradient-to-r from-brand-500 to-orange-500 px-3.5 py-2.5 text-sm font-semibold text-white shadow-md transition hover:from-brand-600 hover:to-orange-600 active:scale-[0.99]"
          >
            👑 Vào bằng Chủ sở hữu (Offline)
          </button>
          <button
            type="button"
            onClick={() => enterStandalone('CASHIER')}
            className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-3.5 py-2.5 text-sm font-semibold text-white shadow-md transition hover:from-emerald-600 hover:to-teal-700 active:scale-[0.99]"
          >
            👤 Vào bằng Nhân viên thu ngân (Offline)
          </button>
        </div>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200" />
          <span className="mx-2 shrink text-xs text-slate-400">hoặc đăng nhập máy chủ</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        {mode === 'login' && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500">Điền nhanh tài khoản Demo (MK: 123456):</div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => quickFill('admin@demo.vn')}
                className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100"
              >
                👑 Chủ sở hữu (admin@demo.vn)
              </button>
              <button
                type="button"
                onClick={() => quickFill('cashier@demo.vn')}
                className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100"
              >
                👤 Nhân viên (cashier@demo.vn)
              </button>
            </div>
          </div>
        )}

        {mode === 'register' && (
          <>
            <div><label className="label">Tên cửa hàng / Doanh nghiệp</label><input className="input" required value={f.tenantName} onChange={set('tenantName')} /></div>
            <div><label className="label">Họ tên</label><input className="input" required value={f.name} onChange={set('name')} /></div>
            <div><label className="label">Số điện thoại</label><input className="input" value={f.phone} onChange={set('phone')} /></div>
          </>
        )}
        <div><label className="label">Email / SĐT</label><input className="input" required value={f.email} onChange={set('email')} autoFocus /></div>
        <div><label className="label">Mật khẩu</label><input className="input" type="password" required value={f.password} onChange={set('password')} /></div>
        {err && <div className="rounded bg-red-50 p-2 text-sm text-red-600">{err}</div>}
        <button className="btn-primary w-full" disabled={loading}>
          {loading ? 'Đang xử lý...' : mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}
        </button>
        <button
          type="button"
          className="w-full text-sm text-brand-600 hover:underline"
          onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
        >
          {mode === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
        </button>
      </form>
    </div>
  );
}
