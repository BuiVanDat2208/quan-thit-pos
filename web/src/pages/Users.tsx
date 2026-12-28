import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { pushPhoneAlert } from '../lib/notify';
import { Role, useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface StaffRow {
  pendingActivation?: boolean;
  online?: boolean;
  id: string;
  name?: string;
  fullName?: string;
  email: string;
  phone?: string;
  role: Role;
  storeIds?: string[];
  active?: boolean;
  isActive?: boolean;
}

const ROLE_META: Record<Role, { label: string; cls: string }> = {
  OWNER: { label: '👑 Chủ sở hữu', cls: 'bg-amber-100 text-amber-800 border border-amber-200' },
  MANAGER: { label: '🛡️ Quản lý', cls: 'bg-blue-100 text-blue-800 border border-blue-200' },
  CASHIER: { label: '👤 Thu ngân', cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200' },
};

function getDisplayName(u: StaffRow): string {
  return u.name || u.fullName || u.phone || u.email;
}

function getIsActive(u: StaffRow): boolean {
  if (typeof u.active === 'boolean') return u.active;
  if (typeof u.isActive === 'boolean') return u.isActive;
  return true;
}

export default function Users() {
  const qc = useQueryClient();
  const { stores, user: currentUser, standaloneMode } = useAuth();
  const storeMap = useMemo(() => new Map(stores.map((s) => [s.id, s.name])), [stores]);

  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('');

  const [employee,setEmployee]=useState<StaffRow|null>(null);
  const [banks,setBanks]=useState<Record<string,string>>({});
  const blankBank={bankBin:'',accountNo:'',accountName:'',revision:'',confirmPassword:''};
  const [bank,setBank]=useState(blankBank);
  const [bankBusy,setBankBusy]=useState(false);
  async function editBank(u:StaffRow) {
    setBankBusy(true);
    try {
      const {data}=await api.get('/salary-account/'+encodeURIComponent(u.id));
      setBanks(data.banks);
      setBank({...blankBank,...data.account});
      setEmployee(u);
    } catch(e) {toast.error(errMsg(e));}
    finally {setBankBusy(false);}
  }
  async function saveBank(e:FormEvent) {
    e.preventDefault();
    if (!employee || bankBusy) return;
    setBankBusy(true);
    try {
      await api.put('/salary-account/'+encodeURIComponent(employee.id),bank);
      toast.success('Đã lưu tài khoản nhận lương.');
      setEmployee(null);setBank(blankBank);
    } catch(e) {toast.error(errMsg(e));}
    finally {setBankBusy(false);}
  }

  // Create / Edit Staff Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [showPw, setShowPw] = useState(false);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    password: '',
    role: 'CASHIER' as 'CASHIER' | 'MANAGER' | 'OWNER',
    storeIds: [] as string[],
    email: '',
  });

  // Change Staff Password Modal
  const [pwModalUser, setPwModalUser] = useState<StaffRow | null>(null);
  const [newStaffPw, setNewStaffPw] = useState('');
  const [confirmStaffPw, setConfirmStaffPw] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['users', q],
    refetchInterval: standaloneMode ? false : 20000,
    queryFn: async () => listOf<StaffRow>((await api.get('/users', { params: { page: 1, limit: 200, q: q || undefined } })).data),
  });

  const rows = useMemo(() => {
    const list = data || [];
    if (!roleFilter) return list;
    return list.filter((u) => u.role === roleFilter);
  }, [data, roleFilter]);

  const stats = useMemo(() => {
    const all = data || [];
    const activeCount = all.filter((u) => getIsActive(u) && !u.pendingActivation).length;
    const lockedCount = all.filter((u) => !getIsActive(u)).length;
    return { total: all.length, activeCount, lockedCount };
  }, [data]);

  const [draft,setDraft] = useState<{phone:string;body:string;until:number;name:string}|null>(null);
  const [recipient,setRecipient] = useState('');
  const [copied,setCopied] = useState(false);
  const [fallback,setFallback] = useState(false);
  useEffect(()=>{
    if (!draft) return;
    const expire = () => { if (Date.now() >= draft.until) setDraft(null); };
    const timer=window.setTimeout(()=>setDraft(null),Math.max(0,Math.min(600000,draft.until-Date.now())));
    document.addEventListener('visibilitychange',expire);
    return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',expire);};
  },[draft]);
  const [useInvite, setUseInvite] = useState(false);
  const [ownerPass, setOwnerPass] = useState('');
  const invite = !editing && useInvite;
  const openCreateModal = () => {
    setRecipient('');
    setCopied(false); setFallback(false);
    setUseInvite(currentUser?.role==='OWNER' && !standaloneMode);
    setOwnerPass('');
    setEditing(null);
    setShowPw(false);
    setForm({
      name: '',
      phone: '',
      password: '',
      role: 'CASHIER',
      storeIds: stores.map((s) => s.id),
      email: '',
    });
    setFormOpen(true);
  };

  const openEditModal = (u: StaffRow) => {
    setRecipient('');
    setEditing(u);
    setShowPw(false);
    setForm({
      name: getDisplayName(u),
      phone: u.phone || '',
      password: '',
      role: u.role,
      storeIds: u.storeIds?.length ? u.storeIds : stores.map((s) => s.id),
      email: u.email?.endsWith('@staff.quanthit.vn') ? '' : u.email || '',
    });
    setFormOpen(true);
  };

  const saveMut = useMutation({
    mutationFn: async () => {
      const cleanName = form.name.trim();
      const cleanPhone = form.phone.trim().replace(/[\s().-]+/g, '');
      const cleanEmail = form.email.trim();
      if (!cleanName) throw new Error('Vui lòng nhập họ tên nhân viên');
      if (!cleanPhone) throw new Error('Vui lòng nhập số điện thoại đăng nhập');

      const payload: Record<string, unknown> = {
        name: cleanName,
        fullName: cleanName,
        phone: cleanPhone,
        role: form.role,
        storeIds: form.storeIds.length ? form.storeIds : stores.map((s) => s.id),
      };
      if (cleanEmail) payload.email = cleanEmail;

      if (editing) {
        if (form.password.trim()) {
          if (form.password.trim().length < 4) throw new Error('Mật khẩu mới cần ít nhất 4 ký tự');
          payload.password = form.password.trim();
        }
        return (await api.patch(`/users/${editing.id}`, payload)).data as StaffRow;
      }

      if (invite) {
        const result = await api.post('/staff-invitations',{...payload,confirmPassword:ownerPass,
          delivery:'device',channel:'zalo',employeeId:recipient||undefined});
        const {draft:message,...saved}=result.data;
        if (!message?.body || message.channel!=='zalo' || !/^0[35789]\d{8}$/.test(message.phone) ||
            message.phone !== cleanPhone.replace(/^\+84/,'0').replace(/[()]/g,'') ||
            !Number.isFinite(message.until) || message.until <= Date.now()) throw new Error('Kiểm tra lại số điện thoại và thời hạn lời mời.');
        setDraft(message);
        return saved as StaffRow;
      }
      if (form.password.trim().length < 4) {
        throw new Error('Vui lòng nhập mật khẩu đăng nhập (tối thiểu 4 ký tự)');
      }
      payload.password = form.password.trim();
      return (await api.post('/users', payload)).data as StaffRow;
    },
    onSuccess: (saved) => {
      const displayName = saved?.name || saved?.fullName || form.name.trim();
      const displayPhone = saved?.phone || form.phone.trim();
      const roleLabel = ROLE_META[form.role]?.label || form.role;

      setOwnerPass('');
      if (invite) {
        setShowPw(false);
      } else if (editing) {
        toast.success(`Đã cập nhật thông tin nhân viên ${displayName}`);
      } else {
        pushPhoneAlert({
          category: 'staff',
          title: `Tạo nhân viên mới • ${displayName}`,
          body: `SĐT đăng nhập: ${displayPhone} • ${roleLabel}`,
          extraDetail: `Nhân viên có thể đăng nhập ngay bằng SĐT ${displayPhone} và mật khẩu vừa cấp`,
          dedupKey: `staff-new:${saved?.id || displayPhone}`,
        });
        toast.success(`Đã tạo tài khoản nhân viên ${displayName} (${displayPhone})`, { skipNotif: true });
      }
      setFormOpen(false);
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const resetPasswordMut = useMutation({
    mutationFn: async () => {
      if (!pwModalUser) throw new Error('Chưa chọn nhân viên');
      if (newStaffPw.trim().length < 4) throw new Error('Mật khẩu mới cần ít nhất 4 ký tự');
      if (newStaffPw !== confirmStaffPw) throw new Error('Mật khẩu nhập lại không khớp');
      return (
        await api.patch(`/users/${pwModalUser.id}`, {
          password: newStaffPw.trim(),
        })
      ).data;
    },
    onSuccess: () => {
      const targetName = pwModalUser ? getDisplayName(pwModalUser) : '';
      toast.success(`🔑 Đã đổi mật khẩu cho nhân viên ${targetName}`);
      setPwModalUser(null);
      setNewStaffPw('');
      setConfirmStaffPw('');
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const toggleActiveMut = useMutation({
    mutationFn: async (u: StaffRow) => {
      const next = !getIsActive(u);
      return (await api.patch(`/users/${u.id}`, { active: next, isActive: next })).data;
    },
    onSuccess: (_data, u) => {
      const next = !getIsActive(u);
      toast.success(next ? `🔓 Đã mở khóa tài khoản ${getDisplayName(u)}` : `🔒 Đã khóa tài khoản ${getDisplayName(u)}`);
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const deleteMut = useMutation({
    mutationFn: async (u: StaffRow) => (await api.delete(`/users/${u.id}`)).data,
    onSuccess: (_data, u) => {
      toast.success(`🗑️ Đã xóa nhân viên ${getDisplayName(u)}`);
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handleSubmitForm = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  const handleSubmitResetPw = (e: FormEvent) => {
    e.preventDefault();
    resetPasswordMut.mutate();
  };

  const toggleStoreId = (id: string) => {
    setForm((prev) => ({
      ...prev,
      storeIds: prev.storeIds.includes(id)
        ? prev.storeIds.filter((s) => s !== id)
        : [...prev.storeIds, id],
    }));
  };

  return (
    <div className="space-y-4 pb-16 md:pb-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Nhân viên</h1>
          <p className="text-xs text-slate-500">
            Quản lý tài khoản, quyền truy cập và lời mời đăng nhập.
          </p>
        </div>
        <button type="button" className="btn-primary shadow-sm" onClick={openCreateModal}>
          + Tạo nhân viên mới
        </button>
      </div>

      {/* Quick Stats */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-stone-200 bg-white px-3 py-3">
          <div className="text-xs text-slate-500">Tài khoản</div>
          <div className="mt-0.5 text-2xl font-extrabold text-slate-900">{stats.total}</div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white px-3 py-3">
          <div className="text-xs text-slate-500">Hoạt động</div>
          <div className="mt-0.5 text-2xl font-extrabold text-emerald-600">{stats.activeCount}</div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white px-3 py-3">
          <div className="text-xs text-slate-500">Đã khóa</div>
          <div className="mt-0.5 text-2xl font-extrabold text-rose-600">{stats.lockedCount}</div>
        </div>
      </div>

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input w-full sm:w-72"
          placeholder="Tìm theo họ tên, số điện thoại..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="input w-full sm:w-48"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
        >
          <option value="">Tất cả vai trò</option>
          <option value="OWNER">👑 Chủ sở hữu</option>
          <option value="MANAGER">🛡️ Quản lý</option>
          <option value="CASHIER">👤 Thu ngân</option>
        </select>
      </div>

      {/* Staff List Table */}
      <div className="card overflow-x-auto p-0">
        <table className="table staff-directory">
          <thead>
            <tr>
              <th>Nhân viên</th>
              <th>Điện thoại</th>
              <th>Vai trò</th>
              <th>Chi nhánh</th>
              <th>Trạng thái</th>
              <th className="text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400">
                  Đang tải danh sách nhân viên...
                </td>
              </tr>
            )}
            {!isLoading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400">
                  Chưa có nhân viên nào phù hợp. Nhấn &quot;+ Tạo nhân viên mới&quot; để thêm.
                </td>
              </tr>
            )}
            {rows.map((u) => {
              const name = getDisplayName(u);
              const active = getIsActive(u);
              const isOwner = u.role === 'OWNER';
              const isSelf = u.id === currentUser?.id;
              const roleMeta = ROLE_META[u.role] || { label: u.role, cls: 'bg-slate-100 text-slate-700' };
              const autoEmail = u.email?.endsWith('@staff.quanthit.vn');

              return (
                <tr key={u.id} className={!active ? 'bg-slate-50/70 opacity-75' : 'hover:bg-slate-50'}>
                  <td>
                    <div className="font-semibold text-slate-900">
                      <span aria-hidden className="mr-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-rose-50 text-sm text-brand-800">{name.slice(0,1).toUpperCase()}</span>
                      {name}
                      {isSelf && (
                        <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                          Bạn
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400">
                      {!autoEmail && u.email}
                      {!standaloneMode && active && !u.pendingActivation && u.online!=null && <span className={u.online?'block text-emerald-700':'block text-slate-500'}>{u.online?'Đang kết nối':'Ngoại tuyến'}</span>}
                    </div>
                  </td>
                  <td>
                    {u.phone ? (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-800">
                        📱 {u.phone}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Chưa có SĐT</span>
                    )}
                  </td>
                  <td>
                    <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${roleMeta.cls}`}>
                      {roleMeta.label}
                    </span>
                  </td>
                  <td className="max-w-[200px] text-xs text-slate-600">
                    {u.storeIds?.length
                      ? u.storeIds.map((id) => storeMap.get(id) || id).join(', ')
                      : 'Tất cả chi nhánh'}
                  </td>
                  <td>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
                        active ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      {active ? u.pendingActivation ? 'Chờ kích hoạt' : 'Hoạt động' : 'Đã khóa'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5 whitespace-normal">
                      {currentUser?.role==='OWNER' && !isOwner && <button type="button" className="rounded-lg border bg-rose-50 px-3 py-2 text-xs font-semibold text-brand-800" disabled={bankBusy} onClick={()=>editBank(u)}>Tài khoản lương</button>}
                      {active && !isOwner && u.phone && !standaloneMode && currentUser?.role==='OWNER' && <button type="button"
                        className="order-first rounded-xl bg-[#075bce] px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800" onClick={()=>{
                          openCreateModal(); setRecipient(u.id);
                          setForm({name,phone:u.phone || '',role:u.role,storeIds:u.storeIds||[],email:'',password:''});
                        }}>{u.pendingActivation?'Mời lại qua Zalo':'Mời qua Zalo'}</button>}
                      {!isOwner && !u.pendingActivation && <button
                        type="button"
                        className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                        onClick={() => {
                          setPwModalUser(u);
                          setNewStaffPw('');
                          setConfirmStaffPw('');
                          setShowResetPw(false);
                        }}
                        title="Đổi mật khẩu đăng nhập"
                      >
                        🔑 Đổi MK
                      </button>}
                      {!isOwner && <button
                        type="button"
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        onClick={() => openEditModal(u)}
                      >
                        ✏️ Sửa
                      </button>}
                      {!isOwner && !isSelf && (
                        <>
                          <button
                            type="button"
                            disabled={toggleActiveMut.isPending}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                              active
                                ? 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                            onClick={() => toggleActiveMut.mutate(u)}
                          >
                            {active ? '🔒 Khóa' : '🔓 Mở'}
                          </button>
                          <button
                            type="button"
                            disabled={deleteMut.isPending}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            onClick={() => {
                              if (window.confirm(`Xóa tài khoản nhân viên "${name}" (${u.phone || u.email})?`)) {
                                deleteMut.mutate(u);
                              }
                            }}
                          >
                            🗑️ Xóa
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {employee && <Modal open={true} width="max-w-md" onClose={()=>{if(!bankBusy){setEmployee(null);setBank(blankBank);}}} title="Tài khoản nhận lương">
        <form onSubmit={saveBank} className="space-y-4 text-sm">
          <div className="rounded-2xl bg-[#831c28] p-4 text-white"><b className="text-lg">{getDisplayName(employee)}</b><p>{employee.phone}</p></div>
          <label className="block">Ngân hàng<select className="input mt-1 min-h-12 text-base" required value={bank.bankBin} onChange={e=>setBank({...bank,bankBin:e.target.value})}>
            <option value="">Chọn ngân hàng</option>
            {Object.entries(banks).sort((a,b)=>a[1].localeCompare(b[1])).map(([bin,name])=><option key={bin} value={bin}>{name}</option>)}
          </select></label>
          <label className="block">Số tài khoản<input autoComplete="off" className="input mt-1 min-h-12 text-base" required inputMode="numeric" pattern="[0-9]{5,19}" value={bank.accountNo} onChange={e=>setBank({...bank,accountNo:e.target.value.replace(/\s/g,'')})}/></label>
          <label className="block">Tên chủ tài khoản<input className="input mt-1 min-h-12 text-base uppercase" required value={bank.accountName} onChange={e=>setBank({...bank,accountName:e.target.value})}/></label>
          <label className="block">Mật khẩu chủ quán<input type="password" autoComplete="current-password" className="input mt-1 min-h-12 text-base" required value={bank.confirmPassword} onChange={e=>setBank({...bank,confirmPassword:e.target.value})}/></label>
          <button className="btn-primary min-h-12 w-full" disabled={bankBusy}>Lưu tài khoản nhận lương</button>
        </form>
      </Modal>}
      {draft && <Modal open onClose={()=>setDraft(null)} title="Mời riêng qua Zalo" width="max-w-md">
        <div className="space-y-4 text-sm leading-6 text-slate-700">
          <div className="flex items-center gap-3 rounded-2xl bg-blue-50 p-4">
            <img src={import.meta.env.BASE_URL+'logo.jpg'} alt="" className="h-12 w-12 shrink-0 rounded-xl bg-white object-contain" />
            <div className="min-w-0">
              <p className="break-words text-lg font-bold text-slate-900">{draft.name}</p>
              <p className="text-base font-semibold tabular-nums text-blue-800">{draft.phone}</p>
            </div>
          </div>
          <p>Mã dùng một lần, có hiệu lực 10 phút. Chỉ dán vào cuộc trò chuyện riêng sau khi kiểm tra đúng người.</p>
          <div className="space-y-2">
            <button type="button" className="btn min-h-12 w-full bg-[#075bce] text-white" onClick={async()=>{
              if(Date.now()>=draft.until) return setDraft(null);
              try {await navigator.clipboard.writeText(draft.body);setCopied(true);}
              catch {setFallback(true);}
            }}>{copied?'Đã sao chép · Sao chép lại':'1. Sao chép lời mời'}</button>
            <a className="btn-outline flex min-h-12 w-full items-center justify-center" target="_blank" rel="noopener noreferrer"
              href={'https://zalo.me/'+draft.phone} onClick={e=>{if(Date.now()>=draft.until){e.preventDefault();setDraft(null);}}}>2. Mở Zalo</a>
          </div>
          <p role="status" className="text-sm font-medium text-blue-800">{copied?'Đã sao chép. Dán và nhấn Gửi trong Zalo.':'Chưa gửi tin nhắn.'}</p>
          <button type="button" className="font-semibold underline" onClick={()=>setFallback(!fallback)}>{fallback?'Ẩn nội dung':'Không mở được Zalo?'}</button>
          {fallback && <div><p>Tìm đúng người trong Zalo. Nếu cần, chọn và sao chép nội dung dưới đây.</p>
            <p className="mt-2 select-text whitespace-pre-line break-words rounded-xl bg-stone-100 p-3">{draft.body}</p></div>}
          <button type="button" className="btn-outline min-h-11 w-full" onClick={()=>setDraft(null)}>Đóng</button>
        </div>
      </Modal>}
      {/* Create / Edit Staff Modal */}
      <Modal
        open={formOpen}
        preventBackdropClose={saveMut.isPending} onClose={() => {setOwnerPass('');setFormOpen(false);}}
        title={recipient?'Mời riêng qua Zalo':editing ? `✏️ Sửa nhân viên — ${getDisplayName(editing)}` : '➕ Tạo tài khoản Nhân viên mới'}
        width="max-w-lg"
        footer={
          <>
            <button type="button" className="btn-outline" disabled={saveMut.isPending} onClick={() => {setOwnerPass('');setFormOpen(false);}}>
              Huỷ
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={saveMut.isPending}
              onClick={() => saveMut.mutate()}
            >
              {saveMut.isPending ? 'Đang lưu...' : editing ? 'Lưu thay đổi' : invite ? 'Tạo lời mời' : 'Tạo nhân viên'}
            </button>
          </>
        }
      >
        <form onSubmit={handleSubmitForm} className="space-y-3.5">
          <div>
            <label className="label">
              Họ và tên <span className="text-red-500">*</span>
            </label>
            <input
              className="input"
              required
              placeholder="VD: Nguyễn Minh Anh"
              disabled={!!recipient}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">
                Số điện thoại (dùng đăng nhập) <span className="text-red-500">*</span>
              </label>
              <input
                className="input font-mono font-semibold"
                required
                inputMode="tel"
                placeholder="VD: 0905123456"
                disabled={!!recipient}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>

            <div>
              <label className="label">
                Vai trò <span className="text-red-500">*</span>
              </label>
              <select
                className="input"
                disabled={!!recipient || editing?.role === 'OWNER'}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as 'CASHIER' | 'MANAGER' | 'OWNER' })}
              >
                <option value="CASHIER">👤 Thu ngân (CASHIER)</option>
                <option value="MANAGER">🛡️ Quản lý (MANAGER)</option>
                {editing?.role === 'OWNER' && <option value="OWNER">👑 Chủ sở hữu (OWNER)</option>}
              </select>
            </div>
          </div>

          {!editing && (
            <div>
              {currentUser?.role==='OWNER' && !standaloneMode && <div className="mb-3 rounded-xl bg-stone-50 p-3 text-sm">
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" disabled={!!recipient||saveMut.isPending} checked={useInvite} onChange={e=>{setUseInvite(e.target.checked);setOwnerPass('');setShowPw(false);}}/>
                  Mời riêng qua Zalo
                </label>
                {invite && <>
                  <p className="mt-1">Tạo mã dùng một lần trong 10 phút. Bạn tự gửi cho nhân viên qua Zalo.</p>
                  {recipient && <p className="mt-1">Mật khẩu hiện tại vẫn dùng được đến khi nhân viên đặt mật khẩu mới.</p>}
                </>}
              </div>}
              <label className="label">{invite?'Mật khẩu chủ quán để xác nhận':'Mật khẩu đăng nhập nhân viên'}</label>
              <div className="relative">
                <input
                  className="input pr-16 font-mono"
                  type={showPw ? 'text' : 'password'}
                  required
                  minLength={invite?1:8}
                  key={invite?'owner':'staff'}
                  autoComplete={invite?'current-password':'new-password'}
                  placeholder={invite?'Xác nhận tạo lời mời':'Tối thiểu 8 ký tự'}
                  value={invite?ownerPass:form.password}
                  onChange={(e) => invite?setOwnerPass(e.target.value):setForm({ ...form, password: e.target.value })}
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
          )}

          <div hidden={!!recipient}>
            <label className="label">Chi nhánh được phép truy cập</label>
            <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-2">
              {stores.map((s) => {
                const checked = form.storeIds.includes(s.id);
                return (
                  <label
                    key={s.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                      checked ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-brand-500"
                      checked={checked}
                      onChange={() => toggleStoreId(s.id)}
                    />
                    <span className="truncate">{s.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div hidden={invite}>
            <label className="label">
              Email <span className="font-normal text-slate-400">(tùy chọn — bỏ trống tự tạo theo SĐT)</span>
            </label>
            <input
              className="input"
              disabled={invite}
              type="email"
              placeholder={
                form.phone.trim()
                  ? `Mặc định: ${form.phone.trim().replace(/[\s().-]+/g, '')}@staff.quanthit.vn`
                  : 'Không bắt buộc'
              }
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
        </form>
      </Modal>

      {/* Change Staff Password Modal */}
      <Modal
        open={!!pwModalUser}
        onClose={() => setPwModalUser(null)}
        title={`🔑 Đổi mật khẩu — ${pwModalUser ? getDisplayName(pwModalUser) : ''}`}
        width="max-w-md"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setPwModalUser(null)}>
              Huỷ
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={resetPasswordMut.isPending}
              onClick={() => resetPasswordMut.mutate()}
            >
              {resetPasswordMut.isPending ? 'Đang cập nhật...' : '💾 Lưu mật khẩu mới'}
            </button>
          </>
        }
      >
        <form onSubmit={handleSubmitResetPw} className="space-y-3">
          {pwModalUser && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Tài khoản: <b>{getDisplayName(pwModalUser)}</b> • SĐT:{' '}
              <b className="font-mono text-slate-900">{pwModalUser.phone || pwModalUser.email}</b>
            </div>
          )}
          <div>
            <label className="label">Mật khẩu mới</label>
            <div className="relative">
              <input
                className="input pr-16 font-mono"
                type={showResetPw ? 'text' : 'password'}
                required
                minLength={4}
                placeholder="Nhập mật khẩu mới (tối thiểu 4 ký tự)"
                value={newStaffPw}
                onChange={(e) => setNewStaffPw(e.target.value)}
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowResetPw((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                {showResetPw ? 'Ẩn' : 'Hiện'}
              </button>
            </div>
          </div>
          <div>
            <label className="label">Nhập lại mật khẩu mới</label>
            <input
              className="input font-mono"
              type={showResetPw ? 'text' : 'password'}
              required
              minLength={4}
              placeholder="Nhập lại mật khẩu mới"
              value={confirmStaffPw}
              onChange={(e) => setConfirmStaffPw(e.target.value)}
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
