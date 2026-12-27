import { FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { errMsg, getApiBase, getApiRoot, getSavedServerUrl, setSavedServerUrl } from '../lib/api';
import { Store, useAuth, User } from '../store/auth';

const key = () => 'pos.phone:' + getApiBase();
function remembered() {
  try { return localStorage.getItem(key()) || ''; } catch { return ''; }
}
function remember(phone: string) {
  try {
    if (/^0\d{9}$/.test(phone)) localStorage.setItem(key(), phone);
    else localStorage.removeItem(key());
  } catch { /* Private browsing */ }
}

export default function Login() {
  const { accessToken, setSession, setStores, setStandaloneMode } = useAuth();
  const nav = useNavigate();
  const [identifier, setId] = useState(remembered);
  const [saved, setSaved] = useState(() => !!remembered());
  const [password, setPassword] = useState('');
  const [activate, setActivate] = useState(false);
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState(getSavedServerUrl);
  if (accessToken) return <Navigate to="/dashboard" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (activate && (next !== confirm || next === password || next.trim().length < 8))
      return setError('Mật khẩu cần ít nhất 8 ký tự, khác mã SMS và trùng với xác nhận.');
    setBusy(true);
    setError('');
    try {
      const {data} = await axios.post<{accessToken:string;refreshToken:string;user:User;stores?:Store[];requiresNewPassword?:boolean}>(
        getApiBase() + '/auth/login', {identifier:identifier.trim(),password,newPassword:activate ? next : undefined}, {timeout:45000});
      if (data.requiresNewPassword) { setActivate(true); setShow(false); return; }
      if (!data.accessToken || !data.user) throw new Error('Phản hồi đăng nhập không hợp lệ');
      remember(identifier.replace(/[\s().-]/g,'').replace(/^\+84/,'0'));
      setStandaloneMode(false);
      setSession(data.accessToken,data.refreshToken,data.user);
      const stores = data.stores || (data.user as User & {stores?:Store[]}).stores;
      if (stores?.length) setStores(stores);
      nav('/dashboard',{replace:true});
    } catch (err) { setError(errMsg(err)); }
    finally { setBusy(false); }
  }

  return <main className="grid min-h-screen place-items-center bg-[#faf6f2] px-4 py-8 text-slate-900">
    <section className="pos-login-card w-full max-w-sm rounded-3xl border border-stone-100 bg-white p-5 shadow-lg sm:p-8">
      <img src={import.meta.env.BASE_URL+'logo.jpg'} alt="" className="mx-auto mb-3 h-16 w-16 rounded-2xl object-cover" />
      <p className="text-center text-xs font-bold tracking-widest text-brand-700">QUÁN THỊT POS</p>
      <h1 className="mb-5 mt-2 text-center text-2xl font-bold">{activate?'Đặt mật khẩu riêng':saved?'Chào mừng trở lại':'Đăng nhập'}</h1>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {saved || activate ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2">
            <strong>••• ••• {identifier.slice(-4)}</strong>
            <button className="py-2 text-sm font-semibold text-brand-700" type="button" onClick={()=>{
              remember('');setSaved(false);setId('');setPassword('');setActivate(false);setConfirm('');setNext('');setError('');setShow(false);
            }}>Đổi tài khoản</button>
          </div> : <label className="block text-sm font-semibold">Số điện thoại hoặc email
            <input className="input mt-2 min-h-12 text-base" autoComplete="username" required value={identifier} onChange={e=>setId(e.target.value)}/>
          </label>}
          {activate ? <>
            <label className="block text-sm font-semibold">Mật khẩu mới
              <input className="input mt-2 min-h-12 text-base" required minLength={8} maxLength={128} type="password" autoComplete="new-password" placeholder="Ít nhất 8 ký tự" value={next} onChange={e=>setNext(e.target.value)}/>
            </label>
            <label className="block text-sm font-semibold">Nhập lại mật khẩu
              <input className="input mt-2 min-h-12 text-base" required type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/>
            </label>
          </> : <div><label className="text-sm font-semibold" htmlFor="pw">Mật khẩu</label>
            <div className="relative mt-2"><input id="pw" className="input min-h-12 pr-16 text-base" type={show?'text':'password'} required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/>
              <button type="button" className="absolute inset-y-0 right-0 px-3 text-sm font-semibold text-brand-700" onClick={()=>setShow(!show)}>{show?'Ẩn':'Hiện'}</button>
            </div></div>}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <button className="min-h-12 w-full rounded-xl bg-brand-700 p-3 font-semibold text-white disabled:opacity-60">{busy?'Đang xác nhận…':activate?'Lưu và đăng nhập':'Đăng nhập'}</button>
        </fieldset>
      </form>
      <p className="my-4 text-center text-sm leading-5 text-slate-600">Lần đầu đăng nhập? Dùng số điện thoại và mật khẩu tạm trong SMS do chủ quán cấp.</p>
      <details className="border-t pt-3 text-sm text-slate-600">
        <summary className="cursor-pointer break-all">Máy chủ · {getApiRoot() || location.host}</summary>
        <input aria-label="Địa chỉ máy chủ" className="input my-2 text-base" value={server} onChange={e=>setServer(e.target.value)} placeholder="Để trống để dùng mặc định"/>
        <button disabled={busy} className="py-2 font-bold text-brand-700" onClick={()=>{setSavedServerUrl(server);location.reload();}}>Đổi máy chủ</button>
      </details>
    </section>
  </main>;
}
