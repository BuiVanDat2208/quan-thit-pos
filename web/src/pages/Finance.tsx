import { FormEvent, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { dt, fmt, money, numInputDisplay, parseNumericText, sanitizeNumericText } from '../lib/format';
import {
  calcPayrollNetSalary,
  CashbookPaymentMethod,
  CashbookType,
  LocalCashbookEntry,
  LocalPayrollRecord,
  SalaryType,
} from '../lib/localDb';
import { pushPhoneAlert } from '../lib/notify';
import { Role, useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { toast } from '../components/Toast';

interface StaffOption {
  id: string;
  name?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  role: Role;
  active?: boolean;
  isActive?: boolean;
}

interface CashbookSummary {
  salesRevenue?: number;
  totalIncome?: number;
  totalExpense?: number;
  netProfit?: number;
  byPerson?: { personName: string; totalExpense: number; totalIncome?: number; count: number }[];
}

interface PayrollSummary {
  totalPayroll?: number;
  paidTotal?: number;
  unpaidTotal?: number;
  paidCount?: number;
  unpaidCount?: number;
  staffCount?: number;
}

const QUICK_CATEGORIES = [
  'Mua thịt & nguyên liệu',
  'Mua than / gas / đá',
  'Mua rau / gia vị',
  'Mặt bằng / điện nước',
  'Trả lương nhân viên',
  'Thu khác',
  'Chi khác',
];

const QUICK_AMOUNTS = [
  { label: '50k', value: 50000 },
  { label: '100k', value: 100000 },
  { label: '200k', value: 200000 },
  { label: '500k', value: 500000 },
  { label: '1tr', value: 1000000 },
];

const SALARY_TYPE_META: Record<SalaryType, { label: string; unitLabel: string; shortUnit: string }> = {
  SHIFT: { label: 'Theo ca', unitLabel: 'Số ca làm', shortUnit: 'ca' },
  DAY: { label: 'Theo ngày', unitLabel: 'Số ngày công', shortUnit: 'ngày' },
  HOUR: { label: 'Theo giờ', unitLabel: 'Số giờ làm', shortUnit: 'giờ' },
  MONTHLY: { label: 'Lương cố định', unitLabel: 'Ngày công thực tế', shortUnit: 'tháng' },
};

const ROLE_META: Record<Role, { label: string; cls: string }> = {
  OWNER: { label: '👑 Chủ quán', cls: 'bg-amber-100 text-amber-800 border border-amber-200' },
  MANAGER: { label: '🛡️ Quản lý', cls: 'bg-blue-100 text-blue-800 border border-blue-200' },
  CASHIER: { label: '👤 Thu ngân', cls: 'bg-emerald-100 text-emerald-800 border border-emerald-200' },
};

function currentYearMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function cleanStaffDisplayName(name?: string): string {
  return (name || '').replace(/\s*\(Chủ sở hữu\)$/, '').replace(/\s*\(Nhân viên\)$/, '').trim();
}

function normalizeSalaryType(raw?: string): SalaryType {
  const s = String(raw || 'SHIFT').toUpperCase();
  if (s === 'DAY' || s === 'HOUR' || s === 'MONTHLY') return s;
  if (s==='THEO_GIO') return 'HOUR';
  if (s==='THEO_NGAY') return 'DAY';
  if (s === 'FIXED' || s==='CO_DINH') return 'MONTHLY';
  return 'SHIFT';
}

function normalizeCashbookRow(raw: Record<string, unknown>): LocalCashbookEntry {
  const payRaw = String(raw.paymentMethod || raw.paidMethod || raw.method || 'CASH').toUpperCase();
  return {
    id: String(raw.id || ''),
    storeId: String(raw.storeId || ''),
    type: String(raw.type || 'EXPENSE').toUpperCase() === 'INCOME' ? 'INCOME' : 'EXPENSE',
    category: String(raw.category || 'Chi khác'),
    amount: Number(raw.amount || 0),
    paymentMethod: payRaw === 'VIETQR' || payRaw === 'BANK' || payRaw === 'TRANSFER' ? 'VIETQR' : 'CASH',
    personId: raw.personId ? String(raw.personId) : null,
    personName: String(raw.personName || raw.actorName || raw.spenderName || 'Chủ quán'),
    note: raw.note ? String(raw.note) : '',
    referenceId: raw.referenceId ? String(raw.referenceId) : null,
    createdAt: String(raw.createdAt || raw.date || new Date().toISOString()),
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
  };
}

function normalizePayrollRow(raw: Record<string, unknown>): LocalPayrollRecord {
  const userObj = (raw.user || {}) as Record<string, unknown>;
  const salaryType = normalizeSalaryType(String(raw.salaryType || raw.payType || 'SHIFT'));
  const baseRate = Number(raw.baseRate || 0);
  const workUnits = Number(raw.workUnits ?? raw.units ?? 0);
  const bonus = Number(raw.bonus || 0);
  const allowance = Number(raw.allowance || 0);
  const advance = Number(raw.advance || 0);
  const penalty = Number(raw.penalty || 0);
  const computedNet = calcPayrollNetSalary({
    salaryType,
    baseRate,
    workUnits,
    bonus,
    allowance,
    advance,
    penalty,
  });
  const payMethodRaw = raw.paymentMethod || raw.paidMethod || raw.method;
  return {
    id: String(raw.id || ''),
    storeId: String(raw.storeId || ''),
    month: String(raw.month || currentYearMonth()),
    userId: String(raw.userId || userObj.id || ''),
    staffName: String(raw.staffName || userObj.name || userObj.fullName || 'Nhân viên'),
    staffPhone: raw.staffPhone
      ? String(raw.staffPhone)
      : userObj.phone
        ? String(userObj.phone)
        : undefined,
    staffRole: (String(raw.staffRole || raw.role || userObj.role || 'CASHIER').toUpperCase() as Role),
    salaryType,
    baseRate,
    workUnits,
    bonus,
    allowance,
    advance,
    penalty,
    netSalary: raw.netSalary !== undefined ? Number(raw.netSalary) : raw.totalSalary !== undefined ? Number(raw.totalSalary) : computedNet,
    status: String(raw.status || 'PENDING').toUpperCase() === 'PAID' ? 'PAID' : 'PENDING',
    paidAt: raw.paidAt ? String(raw.paidAt) : null,
    paymentMethod: payMethodRaw
      ? String(payMethodRaw).toUpperCase() === 'VIETQR'
        ? 'VIETQR'
        : 'CASH'
      : null,
    cashbookEntryId: raw.cashbookEntryId ? String(raw.cashbookEntryId) : null,
    note: raw.note ? String(raw.note) : '',
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
  };
}

export default function Finance() {
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { storeId, user } = useAuth();

  const isAllowed = user?.role === 'OWNER' || user?.role === 'MANAGER';

  const [activeTab, setActiveTab] = useState<'cashbook' | 'payroll'>(
    searchParams.get('tab') === 'payroll' ? 'payroll' : 'cashbook',
  );

  // ---------------- TAB 1: CASHBOOK STATE ----------------
  const [cbTypeFilter, setCbTypeFilter] = useState<'ALL' | 'EXPENSE' | 'INCOME'>('ALL');
  const [cbPersonFilter, setCbPersonFilter] = useState<string>('');
  const [cbSearch, setCbSearch] = useState('');

  const [cbModalOpen, setCbModalOpen] = useState(false);
  const [cbEditing, setCbEditing] = useState<LocalCashbookEntry | null>(null);
  const [cbForm, setCbForm] = useState({
    type: 'EXPENSE' as CashbookType,
    category: 'Mua thịt & nguyên liệu',
    personSelect: '' as string, // userId, '__CUSTOM__', or ''
    customPersonName: '',
    amount: '',
    paymentMethod: 'CASH' as CashbookPaymentMethod,
    note: '',
  });

  // ---------------- TAB 2: PAYROLL STATE ----------------
  const [payrollMonth, setPayrollMonth] = useState<string>(currentYearMonth());
  const [editPayroll, setEditPayroll] = useState<LocalPayrollRecord | null>(null);
  const [payrollForm, setPayrollForm] = useState({
    salaryType: 'SHIFT' as SalaryType,
    baseRate: 250000,
    workUnits: 0,
    bonus: 0,
    allowance: 0,
    advance: 0,
    penalty: 0,
    note: '',
  });
  const [paySalaryTarget, setPaySalaryTarget] = useState<LocalPayrollRecord | null>(null);
  const [paySalaryMethod, setPaySalaryMethod] = useState<CashbookPaymentMethod>('CASH');
  const [paySalaryNote, setPaySalaryNote] = useState('');

  const [checked,setChecked]=useState(false);
  const [previewKey,setPreviewKey]=useState(0);
  const preview=useQuery({
    queryKey:['salary-preview',storeId,user?.id,paySalaryTarget?.id,previewKey],
    enabled:!!paySalaryTarget && paySalaryMethod==='VIETQR' && user?.role==='OWNER',
    retry:false,gcTime:0,refetchOnWindowFocus:false,refetchOnReconnect:false,
    queryFn:async()=>{
      const p=paySalaryTarget!;
      return (await api.post('/payroll/'+encodeURIComponent(p.id)+'/transfer',{userId:p.userId,month:p.month,amount:p.netSalary})).data;
    },
  });

  // ---------------- QUERIES ----------------
  const { data: usersData } = useQuery({
    queryKey: ['users', 'finance-dropdown'],
    enabled: isAllowed,
    queryFn: async () => listOf<StaffOption>((await api.get('/users', { params: { page: 1, limit: 200 } })).data),
  });

  const staffList = usersData || [];

  const { data: cashbookResp, isLoading: cbLoading } = useQuery({
    queryKey: ['cashbook', storeId],
    enabled: isAllowed,
    queryFn: async () => {
      const res = (await api.get('/cashbook', { params: { limit: 500 } })).data as {
        data?: Record<string, unknown>[];
        summary?: CashbookSummary;
      } | Record<string, unknown>[];
      const rawRows = listOf<Record<string, unknown>>(res);
      const entries = rawRows.map(normalizeCashbookRow);
      const summary = !Array.isArray(res) && res?.summary ? res.summary : undefined;
      return { entries, summary };
    },
  });

  const { data: reportSummary } = useQuery({
    queryKey: ['report-summary', storeId, 'finance'],
    enabled: isAllowed,
    queryFn: async () => (await api.get('/reports/summary')).data as { revenue?: number; totalRevenue?: number },
  });

  const { data: payrollResp, isLoading: prLoading } = useQuery({
    queryKey: ['payroll', storeId, payrollMonth],
    enabled: isAllowed,
    queryFn: async () => {
      const res = (await api.get('/payroll', { params: { month: payrollMonth } })).data as {
        data?: Record<string, unknown>[];
        summary?: PayrollSummary;
      } | Record<string, unknown>[];
      const rows = listOf<Record<string, unknown>>(res).map(normalizePayrollRow);
      const summary = !Array.isArray(res) && res?.summary ? res.summary : undefined;
      return { rows, summary };
    },
  });

  // ---------------- COMPUTED CASHBOOK METRICS ----------------
  const allEntries = cashbookResp?.entries || [];

  const cbMetrics = useMemo(() => {
    const serverSum = cashbookResp?.summary;
    const salesRevenue =
      serverSum?.salesRevenue !== undefined
        ? Number(serverSum.salesRevenue)
        : Number(reportSummary?.revenue ?? reportSummary?.totalRevenue ?? 0);
    const totalIncome =
      serverSum?.totalIncome !== undefined
        ? Number(serverSum.totalIncome)
        : allEntries.filter((e) => e.type === 'INCOME').reduce((s, e) => s + Number(e.amount || 0), 0);
    const totalExpense =
      serverSum?.totalExpense !== undefined
        ? Number(serverSum.totalExpense)
        : allEntries.filter((e) => e.type === 'EXPENSE').reduce((s, e) => s + Number(e.amount || 0), 0);
    const netProfit = salesRevenue + totalIncome - totalExpense;

    // Group expenses by person
    const byPersonMap = new Map<string, { personName: string; totalExpense: number; count: number }>();
    allEntries.forEach((e) => {
      if (e.type !== 'EXPENSE') return;
      const key = (e.personName || 'Không rõ').trim();
      const cur = byPersonMap.get(key) || { personName: key, totalExpense: 0, count: 0 };
      cur.totalExpense += Number(e.amount || 0);
      cur.count += 1;
      byPersonMap.set(key, cur);
    });
    const byPerson = Array.from(byPersonMap.values()).sort((a, b) => b.totalExpense - a.totalExpense);

    return { salesRevenue, totalIncome, totalExpense, netProfit, byPerson };
  }, [allEntries, cashbookResp?.summary, reportSummary]);

  const uniquePeople = useMemo(() => {
    const names = new Set<string>();
    staffList.forEach((s) => {
      const n = cleanStaffDisplayName(s.name || s.fullName);
      if (n) names.add(n);
    });
    allEntries.forEach((e) => {
      if (e.personName?.trim()) names.add(e.personName.trim());
    });
    return Array.from(names);
  }, [staffList, allEntries]);

  const filteredEntries = useMemo(() => {
    const q = cbSearch.trim().toLowerCase();
    return allEntries.filter((e) => {
      if (cbTypeFilter !== 'ALL' && e.type !== cbTypeFilter) return false;
      if (cbPersonFilter && e.personName.trim().toLowerCase() !== cbPersonFilter.trim().toLowerCase()) {
        return false;
      }
      if (q) {
        const hit =
          (e.note || '').toLowerCase().includes(q) ||
          (e.category || '').toLowerCase().includes(q) ||
          (e.personName || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allEntries, cbTypeFilter, cbPersonFilter, cbSearch]);

  // ---------------- COMPUTED PAYROLL METRICS ----------------
  const payrollRows = payrollResp?.rows || [];

  const payrollMetrics = useMemo(() => {
    const totalPayroll = payrollRows.reduce((s, r) => s + Number(r.netSalary || 0), 0);
    const paidRows = payrollRows.filter((r) => r.status === 'PAID');
    const paidTotal = paidRows.reduce((s, r) => s + Number(r.netSalary || 0), 0);
    const unpaidTotal = Math.max(0, totalPayroll - paidTotal);
    return {
      totalPayroll,
      paidTotal,
      unpaidTotal,
      paidCount: paidRows.length,
      unpaidCount: payrollRows.length - paidRows.length,
    };
  }, [payrollRows]);

  const liveEditNetSalary = useMemo(
    () => calcPayrollNetSalary(payrollForm),
    [payrollForm],
  );

  // ---------------- CASHBOOK MUTATIONS ----------------
  const openCreateCashbook = (defaultType: CashbookType = 'EXPENSE') => {
    setCbEditing(null);
    const defaultStaff = staffList.find((s) => s.id === user?.id) || staffList[0];
    setCbForm({
      type: defaultType,
      category: defaultType === 'EXPENSE' ? 'Mua thịt & nguyên liệu' : 'Thu khác',
      personSelect: defaultStaff ? defaultStaff.id : '__CUSTOM__',
      customPersonName: defaultStaff ? '' : cleanStaffDisplayName(user?.name || 'Chủ quán'),
      amount: '',
      paymentMethod: 'CASH',
      note: '',
    });
    setCbModalOpen(true);
  };

  const openEditCashbook = (entry: LocalCashbookEntry) => {
    setCbEditing(entry);
    const matchedStaff = staffList.find(
      (s) =>
        (entry.personId && s.id === entry.personId) ||
        cleanStaffDisplayName(s.name || s.fullName).toLowerCase() === entry.personName.trim().toLowerCase(),
    );
    setCbForm({
      type: entry.type,
      category: entry.category,
      personSelect: matchedStaff ? matchedStaff.id : '__CUSTOM__',
      customPersonName: matchedStaff ? '' : entry.personName,
      amount: String(entry.amount),
      paymentMethod: entry.paymentMethod,
      note: entry.note || '',
    });
    setCbModalOpen(true);
  };

  const saveCashbookMut = useMutation({
    mutationFn: async () => {
      const amt = Math.round(Number(cbForm.amount || 0));
      if (amt <= 0) throw new Error('Vui lòng nhập số tiền lớn hơn 0');

      let personId: string | null = null;
      let personName = '';
      if (cbForm.personSelect === '__CUSTOM__') {
        personName = cbForm.customPersonName.trim();
      } else {
        const picked = staffList.find((s) => s.id === cbForm.personSelect);
        if (picked) {
          personId = picked.id;
          personName = cleanStaffDisplayName(picked.name || picked.fullName || picked.phone || 'Nhân viên');
        }
      }
      if (!personName) throw new Error('Vui lòng chọn hoặc nhập tên người thực hiện');

      const payload = {
        storeId,
        type: cbForm.type,
        category: cbForm.category.trim() || (cbForm.type === 'EXPENSE' ? 'Chi khác' : 'Thu khác'),
        amount: amt,
        paymentMethod: cbForm.paymentMethod,
        method: cbForm.paymentMethod,
        personId,
        personName,
        note: cbForm.note.trim(),
      };

      if (cbEditing) {
        return (await api.patch(`/cashbook/${cbEditing.id}`, payload)).data;
      }
      return (await api.post('/cashbook', payload)).data;
    },
    onSuccess: () => {
      const label = cbForm.type === 'EXPENSE' ? 'Phiếu Chi' : 'Phiếu Thu';
      toast.success(cbEditing ? `✅ Đã cập nhật ${label}` : `✅ Đã thêm ${label} (${money(Number(cbForm.amount || 0))})`);
      setCbModalOpen(false);
      setCbEditing(null);
      qc.invalidateQueries({ queryKey: ['cashbook'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const deleteCashbookMut = useMutation({
    mutationFn: async (id: string) => (await api.delete(`/cashbook/${id}`)).data,
    onSuccess: () => {
      toast.success('🗑️ Đã xóa phiếu thu / chi');
      qc.invalidateQueries({ queryKey: ['cashbook'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  // ---------------- PAYROLL MUTATIONS ----------------
  const openEditPayrollModal = (rec: LocalPayrollRecord) => {
    setEditPayroll(rec);
    setPayrollForm({
      salaryType: rec.salaryType,
      baseRate: rec.baseRate,
      workUnits: rec.workUnits,
      bonus: rec.bonus,
      allowance: rec.allowance,
      advance: rec.advance,
      penalty: rec.penalty,
      note: rec.note || '',
    });
  };

  const updatePayrollMut = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      (await api.patch(`/payroll/${id}`, data)).data,
    onSuccess: (_res, vars) => {
      if (editPayroll && editPayroll.id === vars.id) {
        toast.success(`✅ Đã cập nhật lương cho ${editPayroll.staffName}`);
        setEditPayroll(null);
      }
      qc.invalidateQueries({ queryKey: ['payroll'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const payPayrollMut = useMutation({
    mutationFn: async () => {
      if (!paySalaryTarget) throw new Error('Chưa chọn nhân viên');
      return (
        await api.post(`/payroll/${paySalaryTarget.id}/pay`, {
          amount:paySalaryTarget.netSalary,userId:paySalaryTarget.userId,month:paySalaryTarget.month,
          revision:preview.data?.revision,confirmed:checked,
          paymentMethod: paySalaryMethod,
          method: paySalaryMethod,
          note: paySalaryNote.trim() || undefined,
        })
      ).data;
    },
    onSuccess: () => {
      const target = paySalaryTarget;
      if (target) {
        pushPhoneAlert({
          category: 'staff',
          title: `💸 Đã chi trả lương • ${target.staffName}`,
          body: `Tháng ${target.month}: ${money(target.netSalary)} (${paySalaryMethod === 'VIETQR' ? 'Chuyển khoản VietQR' : 'Tiền mặt'}) — Đã ghi vào Sổ Thu Chi`,
          extraDetail: `Tự động tạo phiếu chi "Trả lương nhân viên" trên Sổ Thu Chi`,
          dedupKey: `payroll-pay:${target.id}`,
        });
        toast.success(`💸 Đã chi trả lương ${money(target.netSalary)} cho ${target.staffName} & ghi Sổ Thu Chi!`, {
          skipNotif: true,
        });
      }
      setPaySalaryTarget(null);
      setPaySalaryNote('');
      qc.invalidateQueries({ queryKey: ['payroll'] });
      qc.invalidateQueries({ queryKey: ['cashbook'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handleQuickAdjustUnit = (rec: LocalPayrollRecord, delta: number) => {
    if (rec.status === 'PAID') return;
    const nextUnits = Math.max(0, Number(rec.workUnits || 0) + delta);
    updatePayrollMut.mutate({
      id: rec.id,
      data: { workUnits: nextUnits },
    });
  };

  const handleCashbookSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveCashbookMut.mutate();
  };

  const handleEditPayrollSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!editPayroll) return;
    updatePayrollMut.mutate({
      id: editPayroll.id,
      data: {
        salaryType: payrollForm.salaryType,
        baseRate: Math.max(0, Math.round(Number(payrollForm.baseRate || 0))),
        workUnits: Math.max(0, Number(payrollForm.workUnits || 0)),
        bonus: Math.max(0, Math.round(Number(payrollForm.bonus || 0))),
        allowance: Math.max(0, Math.round(Number(payrollForm.allowance || 0))),
        advance: Math.max(0, Math.round(Number(payrollForm.advance || 0))),
        penalty: Math.max(0, Math.round(Number(payrollForm.penalty || 0))),
        note: payrollForm.note.trim(),
      },
    });
  };

  if (!isAllowed) {
    return (
      <div className="card mx-auto max-w-md py-10 text-center">
        <div className="text-4xl">🔒</div>
        <h2 className="mt-2 text-lg font-bold text-slate-900">Chỉ dành cho Chủ sở hữu &amp; Quản lý</h2>
        <p className="mt-1 text-sm text-slate-500">
          Tài khoản hiện tại không có quyền truy cập mục Thu chi &amp; Tính lương nhân viên.
        </p>
        <button type="button" className="btn-primary mt-4" onClick={() => nav('/dashboard')}>
          Về trang Tổng quan
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-16 md:pb-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">💰 Thu chi &amp; Lương nhân viên</h1>
          <p className="text-xs text-slate-500">
            Quản lý chi mua đồ cho quán theo từng người, theo dõi lợi nhuận thực tế và chấm công tính lương nhân viên
          </p>
        </div>
        {activeTab === 'cashbook' ? (
          <button
            type="button"
            className="btn-primary shadow-sm"
            onClick={() => openCreateCashbook('EXPENSE')}
          >
            + Thêm phiếu Thu / Chi
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">Tháng lương:</label>
            <input
              type="month"
              className="input w-40 py-1.5 font-semibold"
              value={payrollMonth}
              onChange={(e) => setPayrollMonth(e.target.value || currentYearMonth())}
            />
          </div>
        )}
      </div>

      {/* Main 2-Tab Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab('cashbook');
            searchParams.delete('tab');
            setSearchParams(searchParams, { replace: true });
          }}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
            activeTab === 'cashbook'
              ? 'bg-brand-600 text-white shadow-sm'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span>📒 Sổ Thu Chi</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${
              activeTab === 'cashbook' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {allEntries.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('payroll');
            searchParams.set('tab', 'payroll');
            setSearchParams(searchParams, { replace: true });
          }}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
            activeTab === 'payroll'
              ? 'bg-brand-600 text-white shadow-sm'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span>💵 Tính lương nhân viên</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${
              activeTab === 'payroll' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {payrollRows.length} NV
          </span>
        </button>
      </div>

      {activeTab === 'cashbook' ? (
        /* ==================== TAB 1: SỔ THU CHI ==================== */
        <div className="space-y-4">
          {/* Top 4 KPI Summary Cards */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="card border-l-4 border-l-emerald-500">
              <div className="text-xs font-medium text-slate-500">Doanh thu bán hàng</div>
              <div className="mt-1 text-2xl font-extrabold text-emerald-700">
                {money(cbMetrics.salesRevenue)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">Tổng đơn đã thanh toán</div>
            </div>

            <div className="card border-l-4 border-l-sky-500">
              <div className="text-xs font-medium text-slate-500">Tổng Thu khác</div>
              <div className="mt-1 text-2xl font-extrabold text-sky-700">
                +{money(cbMetrics.totalIncome)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {allEntries.filter((e) => e.type === 'INCOME').length} phiếu thu khác
              </div>
            </div>

            <div className="card border-l-4 border-l-brand-600">
              <div className="text-xs font-medium text-slate-500">Tổng Chi (Mua đồ / Lương)</div>
              <div className="mt-1 text-2xl font-extrabold text-brand-600">
                −{money(cbMetrics.totalExpense)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {allEntries.filter((e) => e.type === 'EXPENSE').length} phiếu chi đã ghi
              </div>
            </div>

            <div className="card border-l-4 border-l-indigo-600 bg-gradient-to-br from-white to-indigo-50/40">
              <div className="text-xs font-medium text-slate-500">Lợi nhuận thực tế (Thu − Chi)</div>
              <div
                className={`mt-1 text-2xl font-extrabold ${
                  cbMetrics.netProfit >= 0 ? 'text-indigo-700' : 'text-red-600'
                }`}
              >
                {cbMetrics.netProfit >= 0 ? '' : '−'}
                {money(Math.abs(cbMetrics.netProfit))}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">Doanh thu + Thu khác − Tổng Chi</div>
            </div>
          </div>

          {/* Bảng tổng hợp chi theo từng người */}
          <div className="card">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-800">
                  👥 Tổng hợp chi mua đồ theo từng người
                </h2>
                <p className="text-xs text-slate-500">
                  Chạm vào tên từng người để lọc nhanh các khoản người đó đã chi cho quán
                </p>
              </div>
              {cbPersonFilter && (
                <button
                  type="button"
                  onClick={() => setCbPersonFilter('')}
                  className="rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700 hover:bg-brand-100"
                >
                  Đang lọc: {cbPersonFilter} ✕
                </button>
              )}
            </div>

            {cbMetrics.byPerson.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
                Chưa có khoản chi nào. Nhấn &ldquo;+ Thêm phiếu Thu / Chi&rdquo; để ghi nhận chi mua đồ.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {cbMetrics.byPerson.map((p) => {
                  const selected =
                    cbPersonFilter.trim().toLowerCase() === p.personName.trim().toLowerCase();
                  return (
                    <button
                      key={p.personName}
                      type="button"
                      onClick={() => {
                        if (selected) {
                          setCbPersonFilter('');
                        } else {
                          setCbPersonFilter(p.personName);
                          setCbTypeFilter('EXPENSE');
                        }
                      }}
                      className={`flex items-center gap-2.5 rounded-2xl border-2 px-3.5 py-2 text-left transition ${
                        selected
                          ? 'border-brand-600 bg-brand-50 shadow-sm'
                          : 'border-slate-200 bg-slate-50/70 hover:border-brand-300 hover:bg-white'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                          selected
                            ? 'bg-brand-600 text-white'
                            : 'bg-white text-brand-700 ring-1 ring-slate-200'
                        }`}
                      >
                        {p.personName.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <div className="text-xs font-bold text-slate-800">{p.personName}</div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-extrabold text-brand-600">
                            {money(p.totalExpense)}
                          </span>
                          <span className="text-[10px] text-slate-400">({p.count} phiếu)</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Filters Row */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 bg-white p-0.5">
              {([
                ['ALL', 'Tất cả'],
                ['EXPENSE', '📤 Chi'],
                ['INCOME', '📥 Thu'],
              ] as const).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setCbTypeFilter(val)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    cbTypeFilter === val
                      ? val === 'EXPENSE'
                        ? 'bg-brand-600 text-white shadow-sm'
                        : val === 'INCOME'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-slate-800 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              className="input w-full py-1.5 text-xs sm:w-48"
              value={cbPersonFilter}
              onChange={(e) => setCbPersonFilter(e.target.value)}
            >
              <option value="">Tất cả người thực hiện</option>
              {uniquePeople.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <input
              className="input w-full py-1.5 text-xs sm:w-64"
              placeholder="Tìm theo ghi chú, danh mục, tên người..."
              value={cbSearch}
              onChange={(e) => setCbSearch(e.target.value)}
            />

            {(cbTypeFilter !== 'ALL' || cbPersonFilter || cbSearch) && (
              <button
                type="button"
                className="btn-outline py-1.5 text-xs"
                onClick={() => {
                  setCbTypeFilter('ALL');
                  setCbPersonFilter('');
                  setCbSearch('');
                }}
              >
                ✕ Xóa lọc
              </button>
            )}
          </div>

          {/* Cashbook Table */}
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Loại</th>
                  <th>Danh mục</th>
                  <th>Người mua / Thực hiện</th>
                  <th>Ghi chú</th>
                  <th>Phương thức</th>
                  <th className="text-right">Số tiền</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {cbLoading && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      Đang tải sổ thu chi...
                    </td>
                  </tr>
                )}
                {!cbLoading && filteredEntries.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      Không có phiếu thu / chi nào khớp bộ lọc.
                    </td>
                  </tr>
                )}
                {filteredEntries.map((entry) => {
                  const isExp = entry.type === 'EXPENSE';
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap text-xs text-slate-500">
                        {dt(entry.createdAt)}
                      </td>
                      <td className="whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            isExp
                              ? 'bg-rose-100 text-brand-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {isExp ? '📤 Chi' : '📥 Thu'}
                        </span>
                      </td>
                      <td className="font-semibold text-slate-800">{entry.category}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setCbPersonFilter(entry.personName)}
                          className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 hover:bg-brand-50 hover:text-brand-700"
                          title="Nhấn để lọc theo người này"
                        >
                          👤 {entry.personName}
                        </button>
                      </td>
                      <td className="max-w-xs text-xs text-slate-600">{entry.note || '—'}</td>
                      <td className="whitespace-nowrap text-xs">
                        {entry.paymentMethod === 'VIETQR' ? (
                          <span className="rounded bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">
                            📱 Chuyển khoản
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                            💵 Tiền mặt
                          </span>
                        )}
                      </td>
                      <td
                        className={`whitespace-nowrap text-right text-sm font-extrabold ${
                          isExp ? 'text-brand-600' : 'text-emerald-600'
                        }`}
                      >
                        {isExp ? '−' : '+'}
                        {money(entry.amount)}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            onClick={() => openEditCashbook(entry)}
                          >
                            ✏️ Sửa
                          </button>
                          <button
                            type="button"
                            disabled={deleteCashbookMut.isPending}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Xóa phiếu ${isExp ? 'Chi' : 'Thu'} "${entry.category}" (${money(entry.amount)}) của ${entry.personName}?`,
                                )
                              ) {
                                deleteCashbookMut.mutate(entry.id);
                              }
                            }}
                          >
                            🗑️ Xóa
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* ==================== TAB 2: TÍNH LƯƠNG NHÂN VIÊN ==================== */
        <div className="space-y-4">
          {/* Top 3 Payroll KPI Cards */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="card border-l-4 border-l-brand-600">
              <div className="text-xs font-medium text-slate-500">
                Tổng quỹ lương tháng {payrollMonth}
              </div>
              <div className="mt-1 text-2xl font-extrabold text-brand-600">
                {money(payrollMetrics.totalPayroll)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {payrollRows.length} nhân viên đang được tính lương
              </div>
            </div>

            <div className="card border-l-4 border-l-emerald-500">
              <div className="text-xs font-medium text-slate-500">Đã chi trả</div>
              <div className="mt-1 text-2xl font-extrabold text-emerald-700">
                {money(payrollMetrics.paidTotal)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {payrollMetrics.paidCount} nhân viên đã nhận lương
              </div>
            </div>

            <div className="card border-l-4 border-l-amber-500">
              <div className="text-xs font-medium text-slate-500">Chưa chi trả</div>
              <div className="mt-1 text-2xl font-extrabold text-amber-600">
                {money(payrollMetrics.unpaidTotal)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {payrollMetrics.unpaidCount} nhân viên đang chờ trả
              </div>
            </div>
          </div>

          {/* Sync Banner with Users.tsx */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900">
            <span>
              🔄 <b>Tự động đồng bộ nhân viên:</b> Mọi nhân viên tạo mới bằng SĐT trong mục <b>Nhân viên</b> đều tự động xuất hiện tại bảng lương tháng này.
            </span>
            <button
              type="button"
              onClick={() => nav('/users')}
              className="rounded-lg bg-white px-3 py-1 font-bold text-blue-700 shadow-sm ring-1 ring-blue-200 hover:bg-blue-100"
            >
              🔑 Quản lý Nhân viên →
            </button>
          </div>

          {/* Payroll Table */}
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr>
                  <th>Nhân viên</th>
                  <th>Hình thức</th>
                  <th className="text-right">Đơn giá</th>
                  <th className="text-center">Số ca / ngày / giờ</th>
                  <th className="text-right">Thưởng &amp; PC</th>
                  <th className="text-right">Tạm ứng &amp; Phạt</th>
                  <th className="text-right">Thực lĩnh</th>
                  <th>Trạng thái</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {prLoading && (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-400">
                      Đang tải bảng lương tháng {payrollMonth}...
                    </td>
                  </tr>
                )}
                {!prLoading && payrollRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-400">
                      Chưa có nhân viên nào. Vào mục <b>Nhân viên</b> để tạo nhân viên bằng SĐT trước!
                    </td>
                  </tr>
                )}
                {payrollRows.map((rec) => {
                  const roleMeta = ROLE_META[rec.staffRole] || ROLE_META.CASHIER;
                  const typeMeta = SALARY_TYPE_META[rec.salaryType] || SALARY_TYPE_META.SHIFT;
                  const isPaid = rec.status === 'PAID';
                  const plusTotal = Number(rec.bonus || 0) + Number(rec.allowance || 0);
                  const minusTotal = Number(rec.advance || 0) + Number(rec.penalty || 0);

                  return (
                    <tr key={rec.id} className={isPaid ? 'bg-emerald-50/30' : 'hover:bg-slate-50'}>
                      <td>
                        <div className="font-bold text-slate-900">{rec.staffName}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          {rec.staffPhone && (
                            <span className="font-mono text-[11px] font-semibold text-slate-600">
                              📱 {rec.staffPhone}
                            </span>
                          )}
                          <span className={`rounded-full px-2 py-0.2 text-[10px] font-semibold ${roleMeta.cls}`}>
                            {roleMeta.label}
                          </span>
                        </div>
                        {rec.note && (
                          <div className="mt-0.5 text-[11px] italic text-slate-500">📝 {rec.note}</div>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                          {typeMeta.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-right font-semibold text-slate-800">
                        {money(rec.baseRate)}
                        <div className="text-[10px] font-normal text-slate-400">/{typeMeta.shortUnit}</div>
                      </td>
                      <td className="whitespace-nowrap text-center">
                        <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-0.5 shadow-sm">
                          <button
                            type="button"
                            disabled={isPaid || rec.workUnits <= 0 || updatePayrollMut.isPending}
                            onClick={() => handleQuickAdjustUnit(rec, -1)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-sm font-extrabold text-slate-700 hover:bg-slate-200 disabled:opacity-40"
                            title="Giảm 1"
                          >
                            −
                          </button>
                          <span className="min-w-[2.5rem] px-1 text-center text-sm font-extrabold text-slate-900">
                            {fmt(rec.workUnits)}
                          </span>
                          <button
                            type="button"
                            disabled={isPaid || updatePayrollMut.isPending}
                            onClick={() => handleQuickAdjustUnit(rec, 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-600 text-xs font-extrabold text-white hover:bg-brand-700 disabled:opacity-40"
                            title="Cộng thêm 1"
                          >
                            +1
                          </button>
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          {rec.salaryType === 'MONTHLY' ? 'ngày (cố định)' : typeMeta.shortUnit}
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-right text-xs">
                        {plusTotal > 0 ? (
                          <span className="font-bold text-emerald-700">+{money(plusTotal)}</span>
                        ) : (
                          <span className="text-slate-400">0 đ</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-right text-xs">
                        {minusTotal > 0 ? (
                          <span className="font-bold text-rose-600">−{money(minusTotal)}</span>
                        ) : (
                          <span className="text-slate-400">0 đ</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <div className="text-base font-extrabold text-brand-600">
                          {money(rec.netSalary)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        {isPaid ? (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                              ✅ Đã trả
                            </span>
                            <div className="mt-0.5 text-[10px] text-slate-500">
                              {rec.paymentMethod === 'VIETQR' ? '📱 VietQR' : '💵 Tiền mặt'}
                              {rec.paidAt ? ` • ${dt(rec.paidAt)}` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                            ⏳ Chờ trả
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            disabled={isPaid} onClick={() => openEditPayrollModal(rec)}
                          >
                            ✏️ Sửa lương
                          </button>
                          {!isPaid && (
                            <button
                              type="button"
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
                              onClick={() => {
                                setPreviewKey(k=>k+1); setChecked(false);
                                setPaySalaryTarget(rec);
                                setPaySalaryMethod('CASH');
                                setPaySalaryNote('');
                              }}
                            >
                              💸 Chi trả lương
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== MODAL: THÊM / SỬA PHIẾU THU CHI ==================== */}
      <Modal
        open={cbModalOpen}
        onClose={() => setCbModalOpen(false)}
        title={cbEditing ? '✏️ Sửa phiếu Thu / Chi' : '+ Thêm phiếu Thu / Chi mới'}
        width="max-w-lg"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setCbModalOpen(false)}>
              Huỷ
            </button>
            <button
              type="button"
              className={
                cbForm.type === 'EXPENSE'
                  ? 'btn-primary px-5 font-bold'
                  : 'btn bg-emerald-600 px-5 font-bold text-white hover:bg-emerald-700'
              }
              disabled={saveCashbookMut.isPending}
              onClick={() => saveCashbookMut.mutate()}
            >
              {saveCashbookMut.isPending
                ? 'Đang lưu...'
                : cbEditing
                  ? 'Lưu thay đổi'
                  : cbForm.type === 'EXPENSE'
                    ? '📤 Lưu phiếu Chi'
                    : '📥 Lưu phiếu Thu'}
            </button>
          </>
        }
      >
        <form onSubmit={handleCashbookSubmit} className="space-y-4">
          {/* Loại phiếu */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                setCbForm((f) => ({
                  ...f,
                  type: 'EXPENSE',
                  category: f.category === 'Thu khác' ? 'Mua thịt & nguyên liệu' : f.category,
                }))
              }
              className={`rounded-xl border-2 py-2.5 text-xs font-extrabold transition ${
                cbForm.type === 'EXPENSE'
                  ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              📤 Phiếu Chi (Mua đồ / Chi phí)
            </button>
            <button
              type="button"
              onClick={() =>
                setCbForm((f) => ({
                  ...f,
                  type: 'INCOME',
                  category: 'Thu khác',
                }))
              }
              className={`rounded-xl border-2 py-2.5 text-xs font-extrabold transition ${
                cbForm.type === 'INCOME'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-700 shadow-sm'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              📥 Phiếu Thu
            </button>
          </div>

          {/* Danh mục nhanh */}
          <div>
            <label className="label">Danh mục nhanh</label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUICK_CATEGORIES.map((cat) => {
                const active = cbForm.category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCbForm((f) => ({ ...f, category: cat }))}
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
            <input
              className="input text-xs"
              placeholder="Hoặc nhập danh mục tùy chỉnh..."
              value={cbForm.category}
              onChange={(e) => setCbForm((f) => ({ ...f, category: e.target.value }))}
            />
          </div>

          {/* Người thực hiện / mua đồ */}
          <div className="space-y-2">
            <label className="label">Người thực hiện / mua đồ *</label>
            <select
              className="input font-medium"
              value={cbForm.personSelect}
              onChange={(e) => setCbForm((f) => ({ ...f, personSelect: e.target.value }))}
            >
              {staffList.map((s) => {
                const dn = cleanStaffDisplayName(s.name || s.fullName || s.phone || s.email);
                return (
                  <option key={s.id} value={s.id}>
                    {dn} ({ROLE_META[s.role]?.label || s.role})
                  </option>
                );
              })}
              <option value="__CUSTOM__">✍️ Nhập tên tự do...</option>
            </select>
            {cbForm.personSelect === '__CUSTOM__' && (
              <input
                className="input"
                required
                placeholder="Nhập tên người mua đồ / thực hiện (VD: Anh Hùng giao than)..."
                value={cbForm.customPersonName}
                onChange={(e) => setCbForm((f) => ({ ...f, customPersonName: e.target.value }))}
              />
            )}
          </div>

          {/* Số tiền + Phương thức */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Số tiền (VND) *</label>
              <input
                type="text"
                inputMode="numeric"
                required
                className="input text-base font-extrabold text-brand-700"
                placeholder="0"
                value={numInputDisplay(cbForm.amount)}
                onChange={(e) => setCbForm((f) => ({ ...f, amount: sanitizeNumericText(e.target.value) }))}
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {QUICK_AMOUNTS.map((chip) => (
                  <button
                    key={chip.value}
                    type="button"
                    onClick={() => setCbForm((f) => ({ ...f, amount: String(chip.value) }))}
                    className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label">Phương thức</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCbForm((f) => ({ ...f, paymentMethod: 'CASH' }))}
                  className={`rounded-lg border py-2 text-xs font-bold transition ${
                    cbForm.paymentMethod === 'CASH'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  💵 Tiền mặt
                </button>
                <button
                  type="button"
                  onClick={() => setCbForm((f) => ({ ...f, paymentMethod: 'VIETQR' }))}
                  className={`rounded-lg border py-2 text-xs font-bold transition ${
                    cbForm.paymentMethod === 'VIETQR'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  📱 Chuyển khoản
                </button>
              </div>
            </div>
          </div>

          {/* Ghi chú */}
          <div>
            <label className="label">Ghi chú chi tiết</label>
            <textarea
              rows={2}
              className="input"
              placeholder="VD: Mua 10kg ba chỉ bò chợ sáng"
              value={cbForm.note}
              onChange={(e) => setCbForm((f) => ({ ...f, note: e.target.value }))}
            />
          </div>
        </form>
      </Modal>

      {/* ==================== MODAL: SỬA LƯƠNG NHÂN VIÊN ==================== */}
      <Modal
        open={!!editPayroll}
        onClose={() => setEditPayroll(null)}
        title={editPayroll ? `✏️ Sửa bảng lương — ${editPayroll.staffName} (${editPayroll.month})` : ''}
        width="max-w-lg"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setEditPayroll(null)}>
              Huỷ
            </button>
            <button
              type="button"
              className="btn-primary px-5 font-bold"
              disabled={updatePayrollMut.isPending}
              onClick={() => {
                if (!editPayroll) return;
                updatePayrollMut.mutate({
                  id: editPayroll.id,
                  data: {
                    salaryType: payrollForm.salaryType,
                    baseRate: Math.max(0, Math.round(Number(payrollForm.baseRate || 0))),
                    workUnits: Math.max(0, Number(payrollForm.workUnits || 0)),
                    bonus: Math.max(0, Math.round(Number(payrollForm.bonus || 0))),
                    allowance: Math.max(0, Math.round(Number(payrollForm.allowance || 0))),
                    advance: Math.max(0, Math.round(Number(payrollForm.advance || 0))),
                    penalty: Math.max(0, Math.round(Number(payrollForm.penalty || 0))),
                    note: payrollForm.note.trim(),
                  },
                });
              }}
            >
              {updatePayrollMut.isPending ? 'Đang lưu...' : '💾 Lưu bảng lương'}
            </button>
          </>
        }
      >
        {editPayroll && (
          <form onSubmit={handleEditPayrollSubmit} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Hình thức tính lương</label>
                <select
                  className="input font-semibold"
                  value={payrollForm.salaryType}
                  onChange={(e) => {
                    const nextType = e.target.value as SalaryType;
                    setPayrollForm((f) => ({
                      ...f,
                      salaryType: nextType,
                      baseRate:
                        nextType === 'MONTHLY' && f.baseRate < 1000000
                          ? 8000000
                          : nextType === 'SHIFT' && f.baseRate > 1000000
                            ? 250000
                            : nextType === 'HOUR' && f.baseRate > 200000
                              ? 35000
                              : f.baseRate,
                    }));
                  }}
                >
                  <option value="SHIFT">Theo ca</option>
                  <option value="DAY">Theo ngày</option>
                  <option value="HOUR">Theo giờ</option>
                  <option value="MONTHLY">Lương cố định (Tháng)</option>
                </select>
              </div>
              <div>
                <label className="label">
                  Đơn giá ({SALARY_TYPE_META[payrollForm.salaryType].shortUnit}) — VND
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input font-bold"
                  placeholder="0"
                  value={numInputDisplay(payrollForm.baseRate)}
                  onChange={(e) => setPayrollForm((f) => ({ ...f, baseRate: parseNumericText(e.target.value, { min: 0 }) }))}
                />
              </div>
            </div>

            <div>
              <label className="label">
                {SALARY_TYPE_META[payrollForm.salaryType].unitLabel}
                {payrollForm.salaryType === 'MONTHLY' && (
                  <span className="ml-1 font-normal text-slate-400">(ghi nhận chấm công, lương vẫn cố định)</span>
                )}
              </label>
              <input
                type="text"
                inputMode="decimal"
                className="input font-bold"
                placeholder="0"
                value={numInputDisplay(payrollForm.workUnits)}
                onChange={(e) => setPayrollForm((f) => ({ ...f, workUnits: parseNumericText(e.target.value, { allowDecimal: true, min: 0 }) }))}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-emerald-700">+ Thưởng (VND)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input"
                  placeholder="0"
                  value={numInputDisplay(payrollForm.bonus)}
                  onChange={(e) => setPayrollForm((f) => ({ ...f, bonus: parseNumericText(e.target.value, { min: 0 }) }))}
                />
              </div>
              <div>
                <label className="label text-emerald-700">+ Phụ cấp (ăn / xăng / trách nhiệm)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input"
                  placeholder="0"
                  value={numInputDisplay(payrollForm.allowance)}
                  onChange={(e) => setPayrollForm((f) => ({ ...f, allowance: parseNumericText(e.target.value, { min: 0 }) }))}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-rose-700">− Tạm ứng đã lấy (VND)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input"
                  placeholder="0"
                  value={numInputDisplay(payrollForm.advance)}
                  onChange={(e) => setPayrollForm((f) => ({ ...f, advance: parseNumericText(e.target.value, { min: 0 }) }))}
                />
              </div>
              <div>
                <label className="label text-rose-700">− Phạt / Khấu trừ (VND)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input"
                  placeholder="0"
                  value={numInputDisplay(payrollForm.penalty)}
                  onChange={(e) => setPayrollForm((f) => ({ ...f, penalty: parseNumericText(e.target.value, { min: 0 }) }))}
                />
              </div>
            </div>

            <div>
              <label className="label">Ghi chú bảng lương</label>
              <input
                className="input"
                placeholder="VD: Thưởng chuyên cần, ứng giữa tháng..."
                value={payrollForm.note}
                onChange={(e) => setPayrollForm((f) => ({ ...f, note: e.target.value }))}
              />
            </div>

            {/* Live Net Salary Preview */}
            <div className="rounded-xl border border-brand-200 bg-brand-50/70 p-3.5 text-sm">
              <div className="flex justify-between text-xs text-slate-600">
                <span>
                  Lương cơ bản (
                  {payrollForm.salaryType === 'MONTHLY'
                    ? 'Cố định tháng'
                    : `${fmt(payrollForm.workUnits)} × ${money(payrollForm.baseRate)}`}
                  ):
                </span>
                <b>
                  {money(
                    payrollForm.salaryType === 'MONTHLY'
                      ? payrollForm.baseRate
                      : Math.round(payrollForm.baseRate * payrollForm.workUnits),
                  )}
                </b>
              </div>
              <div className="mt-1 flex justify-between text-xs text-emerald-700">
                <span>+ Thưởng &amp; Phụ cấp:</span>
                <b>+{money(Number(payrollForm.bonus || 0) + Number(payrollForm.allowance || 0))}</b>
              </div>
              <div className="mt-1 flex justify-between text-xs text-rose-600">
                <span>− Tạm ứng &amp; Phạt:</span>
                <b>−{money(Number(payrollForm.advance || 0) + Number(payrollForm.penalty || 0))}</b>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-brand-200 pt-2">
                <span className="font-bold text-slate-800">THỰC LĨNH DỰ KIẾN:</span>
                <span className="text-xl font-extrabold text-brand-600">
                  {money(liveEditNetSalary)}
                </span>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* ==================== MODAL: CHI TRẢ LƯƠNG ==================== */}
      <Modal
        open={!!paySalaryTarget}
        onClose={() => !payPayrollMut.isPending && setPaySalaryTarget(null)}
        title={paySalaryTarget ? `💸 Xác nhận chi trả lương — ${paySalaryTarget.staffName}` : ''}
        width="max-w-md"
        footer={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={payPayrollMut.isPending}
              onClick={() => setPaySalaryTarget(null)}
            >
              Huỷ
            </button>
            <button
              type="button"
              className="btn bg-emerald-600 px-5 font-bold text-white hover:bg-emerald-700"
              disabled={payPayrollMut.isPending || !paySalaryTarget?.netSalary || (paySalaryMethod==='VIETQR' && (!checked||!preview.data?.revision||preview.isFetching||preview.isError))}
              onClick={() => payPayrollMut.mutate()}
            >
              {payPayrollMut.isPending ? 'Đang xử lý...' : '✅ Xác nhận đã trả lương'}
            </button>
          </>
        }
      >
        {paySalaryTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-brand-200 bg-brand-50 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  Nhân viên: <b className="text-slate-900">{paySalaryTarget.staffName}</b>
                </span>
                <span>Tháng {paySalaryTarget.month}</span>
              </div>
              {paySalaryTarget.staffPhone && (
                <div className="mt-0.5 font-mono text-xs text-slate-500">
                  SĐT: {paySalaryTarget.staffPhone}
                </div>
              )}
              <div className="mt-2 flex items-center justify-between border-t border-brand-200 pt-2">
                <span className="text-sm font-semibold text-slate-700">Số tiền chi trả</span>
                <span className="text-2xl font-extrabold text-brand-600">
                  {money(paySalaryTarget.netSalary)}
                </span>
              </div>
            </div>

            <div>
              <label className="label">Hình thức chi trả</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={payPayrollMut.isPending} onClick={() => {setChecked(false);setPaySalaryMethod('CASH');}}
                  className={`rounded-xl border-2 py-2.5 text-xs font-bold transition ${
                    paySalaryMethod === 'CASH'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  💵 Tiền mặt (CASH)
                </button>
                <button
                  type="button"
                  disabled={user?.role!=='OWNER'||payPayrollMut.isPending}
                  onClick={() => {setChecked(false);setPaySalaryMethod('VIETQR');}}
                  className={`rounded-xl border-2 py-2.5 text-xs font-bold transition ${
                    paySalaryMethod === 'VIETQR'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  📱 Chuyển khoản VietQR
                </button>
              </div>
            </div>

            {paySalaryMethod==='VIETQR' && <section className="rounded-2xl border border-stone-200 bg-stone-50 p-4 text-sm">
              {preview.isError ? <p className="text-red-800">{errMsg(preview.error)}</p> : !preview.data ? 'Đang tạo VietQR…' : <>
                <h3 className="font-bold text-brand-800">Tài khoản nhận lương</h3>
                <p className="mt-2 break-words font-semibold">{preview.data.accountName}</p>
                <p className="break-all tabular-nums">{preview.data.bankName} · {preview.data.accountNo}</p>
                <img src={preview.data.qrDataUrl} alt="VietQR trả lương" className="mx-auto my-3 w-56 max-w-full rounded-xl"/>
                <p className="text-center font-bold">{money(preview.data.amount)} · {preview.data.content}</p>
                <p className="my-3">Đối chiếu tên người nhận và số tiền trong ứng dụng ngân hàng trước khi chuyển.</p>
                <label className="flex items-start gap-2 font-semibold"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)} className="mt-1 h-4 w-4 shrink-0"/>Ngân hàng đã báo chuyển thành công</label>
              </>}
            </section>}
            <div>
              <label className="label">Ghi chú chi trả (tùy chọn)</label>
              <input
                className="input"
                placeholder="VD: Đã chuyển khoản đủ lương tháng..."
                value={paySalaryNote}
                onChange={(e) => setPaySalaryNote(e.target.value)}
              />
            </div>

            <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              📒 Sau khi xác nhận, hệ thống sẽ tự động đánh dấu <b>Đã trả</b> và ghi nhận 1 phiếu chi{' '}
              <b>&ldquo;Trả lương nhân viên&rdquo;</b> vào <b>Sổ Thu Chi</b>.
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
