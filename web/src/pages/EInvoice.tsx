import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { dt, money } from '../lib/format';
import { EInvoiceProvider, LocalEInvoice, LocalEInvoiceConfig, LocalOrder } from '../lib/localDb';
import { useAuth } from '../store/auth';
import Modal from '../components/Modal';
import { printEInvoice } from '../components/Receipt';
import { toast } from '../components/Toast';

const PROVIDERS: { id: EInvoiceProvider; name: string; desc: string; badge: string }[] = [
  { id: 'MOBIFONE', name: 'MobiFone Invoice', desc: 'HĐĐT Khởi tạo từ Máy tính tiền (NĐ 70)', badge: 'Khuyên dùng' },
  { id: 'CYBERLOTUS', name: 'Cyber Lotus', desc: 'CyberBill — Cấp mã CQT tức thì', badge: 'Phổ biến' },
  { id: 'XCYBER', name: 'XCyber', desc: 'Tích hợp chữ ký số HSM siêu tốc', badge: 'Cloud HSM' },
  { id: 'VNPT', name: 'VNPT Invoice', desc: 'Hệ sinh thái VNPT SmartCA', badge: 'Doanh nghiệp' },
  { id: 'VIETTEL', name: 'Viettel S-Invoice', desc: 'Đồng bộ Tổng cục Thuế 24/7', badge: 'Ổn định' },
];

export default function EInvoice() {
  const qc = useQueryClient();
  const storeId = useAuth((s) => s.storeId);

  const [form, setForm] = useState<LocalEInvoiceConfig>({
    provider: 'MOBIFONE',
    taxCode: '0109652208',
    companyName: 'HỘ KINH DOANH QUAN THIT BBQ',
    companyAddress: '128 Nguyễn Trãi, Thanh Xuân, Hà Nội',
    symbol: '1C26TQT',
    templateNo: '1',
    username: 'quanthit_mtt',
    password: '',
    signatureType: 'HSM_CLOUD',
    autoIssue: false,
    connected: true,
  });

  const [q, setQ] = useState('');
  const [previewInv, setPreviewInv] = useState<LocalEInvoice | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [buyerForm, setBuyerForm] = useState({ buyerName: '', buyerTaxCode: '', buyerAddress: '', buyerEmail: '' });

  const { data: configData } = useQuery({
    queryKey: ['einvoice-config'],
    queryFn: async () => (await api.get('/einvoices/config')).data as LocalEInvoiceConfig,
  });

  useEffect(() => {
    if (configData) setForm((prev) => ({ ...prev, ...configData }));
  }, [configData]);

  const { data: invoicesData, isLoading } = useQuery({
    queryKey: ['einvoices', storeId, q],
    queryFn: async () => listOf<LocalEInvoice>((await api.get('/einvoices', { params: { q: q || undefined, limit: 100 } })).data),
  });

  const { data: paidOrdersData } = useQuery({
    queryKey: ['orders', storeId, 'paid-for-einvoice'],
    queryFn: async () => listOf<LocalOrder>((await api.get('/orders', { params: { status: 'PAID', limit: 100 } })).data),
  });

  const invoices = invoicesData || [];
  const issuedOrderIds = useMemo(() => new Set(invoices.map((i) => i.orderId)), [invoices]);
  const unissuedOrders = useMemo(
    () => (paidOrdersData || []).filter((o) => !issuedOrderIds.has(o.id)),
    [paidOrdersData, issuedOrderIds],
  );

  const saveConfigMut = useMutation({
    mutationFn: async () => (await api.put('/einvoices/config', { ...form, connected: true })).data as LocalEInvoiceConfig,
    onSuccess: () => {
      toast.success(`✅ Đã lưu & kết nối HĐĐT (${PROVIDERS.find((p) => p.id === form.provider)?.name})`);
      qc.invalidateQueries({ queryKey: ['einvoice-config'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const issueMut = useMutation({
    mutationFn: async (payload: { orderId: string; buyerName?: string; buyerTaxCode?: string; buyerAddress?: string; buyerEmail?: string }) =>
      (await api.post('/einvoices/issue', payload)).data as LocalEInvoice,
    onSuccess: (inv) => {
      toast.success(`🧾 Đã phát hành HĐĐT số ${inv.invoiceNo} — Mã CQT: ${inv.cqtCode}`);
      setIssueOpen(false);
      setSelectedOrderId('');
      setBuyerForm({ buyerName: '', buyerTaxCode: '', buyerAddress: '', buyerEmail: '' });
      setPreviewInv(inv);
      qc.invalidateQueries({ queryKey: ['einvoices'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handleSaveConfig = (e: FormEvent) => {
    e.preventDefault();
    if (!form.taxCode.trim()) return toast.error('Vui lòng nhập Mã số thuế (MST)');
    saveConfigMut.mutate();
  };

  const openIssueModal = (order?: LocalOrder) => {
    const target = order || unissuedOrders[0];
    if (!target) return toast.info('Tất cả đơn hàng đã thanh toán đều đã xuất HĐĐT!');
    setSelectedOrderId(target.id);
    setBuyerForm({
      buyerName: target.customer?.name || 'Khách lẻ không lấy hóa đơn',
      buyerTaxCode: '',
      buyerAddress: '',
      buyerEmail: '',
    });
    setIssueOpen(true);
  };

  const handlePrintInv = (inv: LocalEInvoice) => {
    printEInvoice({
      companyName: form.companyName || 'HỘ KINH DOANH QUAN THIT BBQ',
      taxCode: form.taxCode || '0109652208',
      companyAddress: form.companyAddress || '128 Nguyễn Trãi, Thanh Xuân, Hà Nội',
      templateNo: inv.templateNo,
      symbol: inv.symbol,
      invoiceNo: inv.invoiceNo,
      cqtCode: inv.cqtCode,
      orderCode: inv.orderCode,
      buyerName: inv.buyerName,
      buyerTaxCode: inv.buyerTaxCode,
      buyerAddress: inv.buyerAddress,
      subtotal: inv.subtotal,
      vatRate: inv.vatRate,
      vatAmount: inv.vatAmount,
      total: inv.total,
      issuedAt: inv.issuedAt,
      items: inv.items,
    });
  };

  return (
    <div className="space-y-4 pb-16 md:pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">🧾 Hóa đơn điện tử &amp; Chữ ký số</h1>
          <p className="text-xs text-slate-500">
            Chuẩn Nghị định 70/2025/NĐ-CP — Hóa đơn điện tử khởi tạo từ Máy tính tiền kết nối Cơ quan Thuế (CQT)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              form.connected ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
            }`}
          >
            {form.connected ? '● Đã kết nối CQT' : '○ Chưa kết nối'}
          </span>
          <button type="button" className="btn-primary" onClick={() => openIssueModal()}>
            ⚡ Xuất HĐĐT cho đơn chưa xuất ({unissuedOrders.length})
          </button>
        </div>
      </div>

      {/* Provider Selection Cards */}
      <div className="card space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">
          1. Chọn nhà cung cấp Hóa đơn điện tử
        </h2>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {PROVIDERS.map((p) => {
            const active = form.provider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setForm({ ...form, provider: p.id })}
                className={`flex flex-col justify-between rounded-xl border-2 p-3 text-left transition ${
                  active
                    ? 'border-brand-500 bg-brand-50/70 shadow-sm'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-sm font-bold text-slate-900">{p.name}</span>
                    {active && <span className="text-brand-600">✓</span>}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">{p.desc}</p>
                </div>
                <span
                  className={`mt-2 inline-block self-start rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    active ? 'bg-brand-500 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {p.badge}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Connection Form */}
      <form onSubmit={handleSaveConfig} className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">
            2. Cấu hình kết nối &amp; Chữ ký số ({PROVIDERS.find((p) => p.id === form.provider)?.name})
          </h2>
          <label className="flex cursor-pointer items-center gap-2 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800 border border-brand-200">
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand-500"
              checked={form.autoIssue}
              onChange={(e) => setForm({ ...form, autoIssue: e.target.checked })}
            />
            Tự động xuất HĐĐT khi thanh toán
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label">Mã số thuế (MST) *</label>
            <input
              className="input font-mono"
              required
              value={form.taxCode}
              onChange={(e) => setForm({ ...form, taxCode: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Ký hiệu hóa đơn</label>
            <input
              className="input font-mono uppercase"
              value={form.symbol}
              onChange={(e) => setForm({ ...form, symbol: e.target.value.toUpperCase() })}
              placeholder="1C26TQT"
            />
          </div>
          <div>
            <label className="label">Mẫu số hóa đơn</label>
            <input
              className="input font-mono"
              value={form.templateNo}
              onChange={(e) => setForm({ ...form, templateNo: e.target.value })}
              placeholder="1"
            />
          </div>
          <div>
            <label className="label">Chữ ký số</label>
            <select
              className="input"
              value={form.signatureType}
              onChange={(e) => setForm({ ...form, signatureType: e.target.value as 'HSM_CLOUD' | 'USB_TOKEN' })}
            >
              <option value="HSM_CLOUD">☁️ HSM Cloud (Ký số từ xa)</option>
              <option value="USB_TOKEN">🔑 USB Token (Ký trực tiếp)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="label">Tên đơn vị / Hộ kinh doanh</label>
            <input
              className="input"
              value={form.companyName}
              onChange={(e) => setForm({ ...form, companyName: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Tên đăng nhập cổng HĐĐT</label>
            <input
              className="input"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Mật khẩu / API Token</label>
            <input
              type="password"
              className="input"
              placeholder="••••••••"
              value={form.password || ''}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button type="submit" className="btn-primary px-5" disabled={saveConfigMut.isPending}>
            {saveConfigMut.isPending ? 'Đang kết nối...' : '💾 Lưu & Kết nối CQT'}
          </button>
        </div>
      </form>

      {/* Issued Invoices Table */}
      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-800">Danh sách Hóa đơn điện tử đã phát hành ({invoices.length})</h2>
          <input
            className="input w-64"
            placeholder="Tìm Mã CQT, Số HĐ, Mã đơn..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Số hóa đơn</th>
                <th>Mã CQT (NĐ 70)</th>
                <th>Mã đơn hàng</th>
                <th>Khách hàng</th>
                <th>Thời gian</th>
                <th className="text-right">Tổng tiền</th>
                <th>Trạng thái</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr><td colSpan={8} className="text-center text-slate-400">Đang tải...</td></tr>
              )}
              {!isLoading && !invoices.length && (
                <tr><td colSpan={8} className="text-center text-slate-400">Chưa có hóa đơn điện tử nào được phát hành</td></tr>
              )}
              {invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td className="font-mono font-bold text-brand-700">
                    {inv.symbol} / {inv.invoiceNo}
                  </td>
                  <td className="font-mono text-xs text-slate-700">{inv.cqtCode}</td>
                  <td className="font-mono text-xs font-semibold">#{inv.orderCode}</td>
                  <td>
                    <div className="font-medium text-slate-800">{inv.buyerName}</div>
                    {inv.buyerTaxCode && <div className="text-[11px] text-slate-500">MST: {inv.buyerTaxCode}</div>}
                  </td>
                  <td className="text-xs text-slate-500">{dt(inv.issuedAt)}</td>
                  <td className="text-right font-bold">{money(inv.total)}</td>
                  <td>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                      ✓ Đã cấp mã CQT
                    </span>
                  </td>
                  <td className="whitespace-nowrap text-right">
                    <button
                      type="button"
                      className="text-brand-600 font-medium hover:underline"
                      onClick={() => setPreviewInv(inv)}
                    >
                      Xem / In HĐĐT
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Issue E-Invoice Modal */}
      <Modal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        title="⚡ Xuất Hóa đơn điện tử (Máy tính tiền)"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setIssueOpen(false)}>Huỷ</button>
            <button
              type="button"
              className="btn-primary"
              disabled={!selectedOrderId || issueMut.isPending}
              onClick={() =>
                issueMut.mutate({
                  orderId: selectedOrderId,
                  ...buyerForm,
                })
              }
            >
              {issueMut.isPending ? 'Đang cấp mã CQT...' : '🧾 Ký số & Phát hành HĐĐT'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">Chọn đơn hàng đã thanh toán chưa xuất HĐĐT</label>
            <select
              className="input"
              value={selectedOrderId}
              onChange={(e) => {
                const oid = e.target.value;
                setSelectedOrderId(oid);
                const ord = unissuedOrders.find((o) => o.id === oid);
                setBuyerForm((prev) => ({
                  ...prev,
                  buyerName: ord?.customer?.name || 'Khách lẻ không lấy hóa đơn',
                }));
              }}
            >
              {unissuedOrders.map((o) => (
                <option key={o.id} value={o.id}>
                  #{o.code} ({o.tableName || 'Mang về'}) — {money(o.total)} — {dt(o.createdAt)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Tên người mua / Đơn vị</label>
            <input
              className="input"
              value={buyerForm.buyerName}
              onChange={(e) => setBuyerForm({ ...buyerForm, buyerName: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">MST người mua (nếu có)</label>
              <input
                className="input font-mono"
                placeholder="0101234567"
                value={buyerForm.buyerTaxCode}
                onChange={(e) => setBuyerForm({ ...buyerForm, buyerTaxCode: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Email nhận HĐĐT</label>
              <input
                type="email"
                className="input"
                placeholder="ketoan@congty.vn"
                value={buyerForm.buyerEmail}
                onChange={(e) => setBuyerForm({ ...buyerForm, buyerEmail: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="label">Địa chỉ người mua</label>
            <input
              className="input"
              value={buyerForm.buyerAddress}
              onChange={(e) => setBuyerForm({ ...buyerForm, buyerAddress: e.target.value })}
            />
          </div>
        </div>
      </Modal>

      {/* E-Invoice Preview Modal */}
      <Modal
        open={!!previewInv}
        onClose={() => setPreviewInv(null)}
        title={`Hóa đơn điện tử ${previewInv?.symbol || ''} / ${previewInv?.invoiceNo || ''}`}
        width="max-w-2xl"
        footer={
          previewInv && (
            <>
              <button type="button" className="btn-outline" onClick={() => setPreviewInv(null)}>Đóng</button>
              <button type="button" className="btn-primary" onClick={() => handlePrintInv(previewInv)}>
                🖨️ In Hóa đơn điện tử
              </button>
            </>
          )
        }
      >
        {previewInv && (
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <div className="border-b pb-3 text-center">
              <div className="text-xs font-semibold uppercase text-brand-600">
                HÓA ĐƠN GIÁ TRỊ GIA TĂNG (KHỞI TẠO TỪ MÁY TÍNH TIỀN)
              </div>
              <div className="mt-1 text-lg font-extrabold text-slate-900">{form.companyName}</div>
              <div className="text-xs text-slate-500">MST: {form.taxCode} • {form.companyAddress}</div>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs">
              <div>Mẫu số: <b>{previewInv.templateNo}</b> • Ký hiệu: <b>{previewInv.symbol}</b></div>
              <div>Số hóa đơn: <b className="font-mono text-brand-700">{previewInv.invoiceNo}</b></div>
              <div>Mã CQT: <b className="font-mono text-emerald-700">{previewInv.cqtCode}</b></div>
              <div>Ngày phát hành: <b>{dt(previewInv.issuedAt)}</b></div>
              <div>Khách hàng: <b>{previewInv.buyerName}</b></div>
              <div>Đơn hàng: <b className="font-mono">#{previewInv.orderCode}</b></div>
            </div>

            <table className="table">
              <thead>
                <tr>
                  <th>Tên hàng hóa / dịch vụ</th>
                  <th className="text-right">SL</th>
                  <th className="text-right">Đơn giá</th>
                  <th className="text-right">Thành tiền</th>
                </tr>
              </thead>
              <tbody>
                {previewInv.items.map((it, idx) => (
                  <tr key={idx}>
                    <td>{it.name}</td>
                    <td className="text-right">{it.qty}</td>
                    <td className="text-right">{money(it.price)}</td>
                    <td className="text-right font-semibold">{money(it.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="ml-auto max-w-xs space-y-1 border-t pt-2 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Tiền hàng chưa thuế:</span>
                <span>{money(previewInv.subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Thuế GTGT ({previewInv.vatRate}%):</span>
                <span>{money(previewInv.vatAmount)}</span>
              </div>
              <div className="flex justify-between text-base font-extrabold text-brand-600">
                <span>Tổng tiền thanh toán:</span>
                <span>{money(previewInv.total)}</span>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
