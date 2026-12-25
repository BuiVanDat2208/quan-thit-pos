import CrudPage from '../components/CrudPage';
import { getApiBase } from '../lib/api';
import { toast } from '../components/Toast';

interface BankAccount {
  id: string;
  bankBin: string;
  bankName?: string;
  accountNo: string;
  accountName: string;
  provider: 'SEPAY' | 'CASSO' | 'PAYOS';
  webhookSecret?: string;
  isDefault?: boolean;
}

const BANKS = [
  { value: '970436', label: 'Vietcombank (970436)' },
  { value: '970422', label: 'MB Bank (970422)' },
  { value: '970407', label: 'Techcombank (970407)' },
  { value: '970415', label: 'VietinBank (970415)' },
  { value: '970418', label: 'BIDV (970418)' },
  { value: '970416', label: 'ACB (970416)' },
  { value: '970432', label: 'VPBank (970432)' },
  { value: '970423', label: 'TPBank (970423)' },
  { value: '970405', label: 'Agribank (970405)' },
  { value: '970403', label: 'Sacombank (970403)' },
  { value: '970441', label: 'VIB (970441)' },
  { value: '970437', label: 'HDBank (970437)' },
];

const BANK_MAP = new Map(BANKS.map((b) => [b.value, b.label]));

function webhookBaseUrl() {
  const apiBase = getApiBase();
  const origin = apiBase.startsWith('http') ? apiBase : `${window.location.origin}${apiBase}`;
  return origin.replace(/\/$/, '');
}

export default function BankAccounts() {
  const base = webhookBaseUrl();
  const webhooks = [
    { name: 'SePay', url: `${base}/webhooks/sepay`, note: 'Header Authorization: Apikey <SEPAY_API_KEY>' },
    { name: 'Casso', url: `${base}/webhooks/casso`, note: 'Header secure-token: <CASSO_SECURE_TOKEN>' },
    { name: 'PayOS', url: `${base}/webhooks/payos`, note: 'Xác thực chữ ký HMAC-SHA256 bằng PAYOS_CHECKSUM_KEY' },
  ];

  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast.success('Đã sao chép URL webhook'),
      () => toast.error('Không thể sao chép'),
    );
  };

  return (
    <div className="space-y-4">
      <div className="card">
        <h2 className="mb-2 text-base font-semibold">Webhook tự động xác nhận VietQR & Loa báo tiền</h2>
        <p className="mb-3 text-sm text-slate-600">
          Dán URL tương ứng vào trang quản trị SePay / Casso / PayOS. Khi có giao dịch chuyển khoản chứa nội dung <code className="rounded bg-slate-100 px-1 font-mono text-xs">QT&lt;mã đơn&gt;</code>, hệ thống Quan Thit tự động gạch nợ đơn hàng và phát Loa Heo Vàng báo tiền realtime.
        </p>
        <div className="grid gap-2 md:grid-cols-3">
          {webhooks.map((w) => (
            <div key={w.name} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-semibold text-slate-800">{w.name}</span>
                <button className="btn-outline px-2 py-1 text-xs" onClick={() => copy(w.url)}>
                  Sao chép
                </button>
              </div>
              <div className="break-all rounded bg-white px-2 py-1 font-mono text-xs text-brand-700">{w.url}</div>
              <div className="mt-1 text-xs text-slate-500">{w.note}</div>
            </div>
          ))}
        </div>
      </div>

      <CrudPage<BankAccount>
        title="Tài khoản ngân hàng"
        endpoint="/bank-accounts"
        queryKey="bank-accounts"
        columns={[
          { key: 'bankBin', label: 'Ngân hàng', render: (r) => BANK_MAP.get(r.bankBin) || r.bankName || r.bankBin },
          { key: 'accountNo', label: 'Số tài khoản', render: (r) => <span className="font-mono font-medium">{r.accountNo}</span> },
          { key: 'accountName', label: 'Chủ tài khoản' },
          {
            key: 'provider',
            label: 'Cổng đối soát',
            render: (r) => <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">{r.provider}</span>,
          },
          {
            key: 'isDefault',
            label: 'Mặc định',
            render: (r) => (r.isDefault ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700">Mặc định</span> : '—'),
          },
        ]}
        fields={[
          { name: 'bankBin', label: 'Ngân hàng (BIN NAPAS)', type: 'select', required: true, options: BANKS },
          { name: 'accountNo', label: 'Số tài khoản', required: true },
          { name: 'accountName', label: 'Tên chủ tài khoản (không dấu)', required: true, placeholder: 'NGUYEN VAN A' },
          {
            name: 'provider',
            label: 'Nhà cung cấp Webhook',
            type: 'select',
            required: true,
            options: [
              { value: 'SEPAY', label: 'SePay' },
              { value: 'CASSO', label: 'Casso' },
              { value: 'PAYOS', label: 'PayOS' },
            ],
          },
          { name: 'webhookSecret', label: 'Webhook Secret / API Key (tuỳ chọn)' },
          { name: 'isDefault', label: 'Đặt làm tài khoản mặc định', type: 'checkbox' },
        ]}
        defaults={{ bankBin: '970422', provider: 'SEPAY', isDefault: true }}
        toPayload={(v) => ({
          bankBin: v.bankBin,
          accountNo: String(v.accountNo || '').trim(),
          accountName: String(v.accountName || '').trim().toUpperCase(),
          provider: v.provider,
          webhookSecret: v.webhookSecret || undefined,
          isDefault: Boolean(v.isDefault),
        })}
      />
    </div>
  );
}
