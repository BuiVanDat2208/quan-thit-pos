import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { money, dt } from '../lib/format';
import { useAuth, useSettings } from '../store/auth';

export interface ReceiptItem {
  name: string;
  qty: number;
  price: number;
  discount?: number;
  modifiers?: { name: string; price: number }[];
  note?: string;
}

export interface ReceiptData {
  code: string;
  createdAt?: string;
  cashier?: string;
  tableName?: string;
  customerName?: string;
  items: ReceiptItem[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  change?: number;
  debt?: number;
  method?: string;
  offline?: boolean;
  isProvisional?: boolean;
}

export interface KitchenTicketData {
  code: string;
  tableName: string;
  createdAt?: string;
  cashier?: string;
  note?: string;
  items: {
    name: string;
    qty: number;
    modifiers?: { name: string; price: number }[];
    note?: string;
  }[];
}

export interface EInvoicePrintData {
  companyName: string;
  taxCode: string;
  companyAddress: string;
  templateNo: string;
  symbol: string;
  invoiceNo: string;
  cqtCode: string;
  orderCode: string;
  buyerName: string;
  buyerTaxCode?: string;
  buyerAddress?: string;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  total: number;
  issuedAt: string;
  items: { name: string; qty: number; price: number; amount: number }[];
}

const METHOD: Record<string, string> = {
  CASH: 'Tiền mặt',
  VIETQR: 'Chuyển khoản VietQR',
  CARD: 'Thẻ',
  DEBT: 'Ghi nợ',
};

export function Receipt({ d, size }: { d: ReceiptData; size: '80' | '58' }) {
  const { stores, storeId } = useAuth.getState();
  const store = stores.find((s) => s.id === storeId);
  return (
    <div className={`receipt w${size}`}>
      <div className="center">
        <b style={{ fontSize: '1.25em' }}>{store?.name || 'Quan Thit'}</b>
      </div>
      <div className="center" style={{ fontSize: '0.85em' }}>
        Bán nhanh – Thu chuẩn – Quản gọn
      </div>
      {store?.address && <div className="center">{store.address}</div>}
      {store?.phone && <div className="center">ĐT: {store.phone}</div>}
      <hr />
      <div className="center">
        <b>{d.isProvisional ? 'PHIẾU TẠM TÍNH' : 'HOÁ ĐƠN BÁN HÀNG'}</b>
      </div>
      <div>
        Số: {d.code}
        {d.offline ? ' (offline)' : ''}
      </div>
      <div>Ngày: {dt(d.createdAt || new Date())}</div>
      {d.tableName && (
        <div>
          Bàn / Phòng: <b>{d.tableName}</b>
        </div>
      )}
      {d.cashier && <div>Thu ngân: {d.cashier}</div>}
      {d.customerName && <div>Khách: {d.customerName}</div>}
      <hr />
      <table>
        <tbody>
          {d.items.map((i, idx) => {
            const modSum = (i.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
            const unit = Number(i.price || 0) + modSum;
            return (
              <tr key={idx}>
                <td colSpan={3} style={{ paddingBottom: 3 }}>
                  <div>
                    <b>{i.name}</b>
                  </div>
                  {!!i.modifiers?.length && (
                    <div style={{ fontSize: '0.85em' }}>
                      + {i.modifiers.map((m) => (m.price > 0 ? `${m.name} (+${money(m.price)})` : m.name)).join(', ')}
                    </div>
                  )}
                  {i.note && <div style={{ fontSize: '0.85em', fontStyle: 'italic' }}>Ghi chú: {i.note}</div>}
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>
                      {i.qty} x {money(unit)}
                    </span>
                    <span>{money(Math.round(i.qty * unit) - (i.discount || 0))}</span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <hr />
      <Row l="Tạm tính" r={money(d.subtotal)} />
      {d.discount > 0 && <Row l="Giảm giá" r={`-${money(d.discount)}`} />}
      <Row l={<b>TỔNG CỘNG</b>} r={<b>{money(d.total)}</b>} />
      {!d.isProvisional && (
        <>
          <Row l={`Khách trả${d.method ? ` (${METHOD[d.method] || d.method})` : ''}`} r={money(d.paid)} />
          {!!d.change && d.change > 0 && <Row l="Tiền thừa" r={money(d.change)} />}
          {!!d.debt && d.debt > 0 && <Row l="Còn nợ" r={money(d.debt)} />}
        </>
      )}
      <hr />
      <div className="center">
        {d.isProvisional ? 'Quý khách vui lòng kiểm tra lại món!' : 'Cảm ơn quý khách — Hẹn gặp lại tại Quan Thit!'}
      </div>
    </div>
  );
}

function KitchenTicket({ d, size }: { d: KitchenTicketData; size: '80' | '58' }) {
  return (
    <div className={`receipt w${size}`}>
      <div className="center">
        <b style={{ fontSize: '1.3em' }}>PHIẾU BẾP — QUAN THIT</b>
      </div>
      <hr />
      <div style={{ fontSize: '1.15em' }}>
        Bàn / Phòng: <b>{d.tableName}</b>
      </div>
      <div>Đơn: #{d.code}</div>
      <div>Giờ gửi: {dt(d.createdAt || new Date())}</div>
      {d.cashier && <div>Nhân viên: {d.cashier}</div>}
      <hr />
      <table>
        <tbody>
          {d.items.map((it, idx) => (
            <tr key={idx}>
              <td style={{ paddingBottom: 6 }}>
                <div style={{ fontSize: '1.1em' }}>
                  <b>
                    {it.qty}x {it.name}
                  </b>
                </div>
                {!!it.modifiers?.length && (
                  <div style={{ paddingLeft: 8 }}>• {it.modifiers.map((m) => m.name).join(', ')}</div>
                )}
                {it.note && (
                  <div style={{ paddingLeft: 8, fontWeight: 'bold' }}>★ Ghi chú: {it.note}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.note && (
        <>
          <hr />
          <div>
            <b>Ghi chú bàn:</b> {d.note}
          </div>
        </>
      )}
      <hr />
      <div className="center">--- HẾT PHIẾU BẾP ---</div>
    </div>
  );
}

function EInvoiceReceipt({ d, size }: { d: EInvoicePrintData; size: '80' | '58' }) {
  return (
    <div className={`receipt w${size}`}>
      <div className="center">
        <b style={{ fontSize: '1.15em' }}>{d.companyName}</b>
      </div>
      <div className="center">MST: {d.taxCode}</div>
      <div className="center">{d.companyAddress}</div>
      <hr />
      <div className="center">
        <b>HÓA ĐƠN ĐIỆN TỬ (MÁY TÍNH TIỀN)</b>
      </div>
      <div>
        Mẫu số: {d.templateNo} • Ký hiệu: {d.symbol}
      </div>
      <div>Số HĐ: <b>{d.invoiceNo}</b></div>
      <div>Mã CQT: <b>{d.cqtCode}</b></div>
      <div>Ngày: {dt(d.issuedAt)}</div>
      <div>Đơn hàng: #{d.orderCode}</div>
      <div>Khách hàng: {d.buyerName}</div>
      {d.buyerTaxCode && <div>MST mua: {d.buyerTaxCode}</div>}
      <hr />
      <table>
        <tbody>
          {d.items.map((i, idx) => (
            <tr key={idx}>
              <td colSpan={3}>
                <div>{i.name}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{i.qty} x {money(i.price)}</span>
                  <span>{money(i.amount)}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <Row l="Tiền hàng chưa thuế" r={money(d.subtotal)} />
      <Row l={`Thuế GTGT (${d.vatRate}%)`} r={money(d.vatAmount)} />
      <Row l={<b>TỔNG THANH TOÁN</b>} r={<b>{money(d.total)}</b>} />
      <hr />
      <div className="center">Tra cứu HĐĐT Nghị định 70 — Quan Thit</div>
    </div>
  );
}

function Row({ l, r }: { l: React.ReactNode; r: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
      <span>{l}</span>
      <span>{r}</span>
    </div>
  );
}

function mountAndPrint(node: React.ReactElement) {
  const el = document.getElementById('print-root');
  if (!el) return;
  const size = useSettings.getState().paperSize;
  const style = document.createElement('style');
  style.id = 'page-size';
  style.textContent = `@page { size: ${size}mm auto; margin: 2mm; }`;
  document.getElementById('page-size')?.remove();
  document.head.appendChild(style);
  const root = createRoot(el);
  flushSync(() => root.render(node));
  setTimeout(() => {
    window.print();
    setTimeout(() => root.unmount(), 500);
  }, 50);
}

export function printReceipt(d: ReceiptData) {
  const size = useSettings.getState().paperSize;
  mountAndPrint(<Receipt d={d} size={size} />);
}

export function printKitchenTicket(d: KitchenTicketData) {
  const size = useSettings.getState().paperSize;
  mountAndPrint(<KitchenTicket d={d} size={size} />);
}

export function printEInvoice(d: EInvoicePrintData) {
  const size = useSettings.getState().paperSize;
  mountAndPrint(<EInvoiceReceipt d={d} size={size} />);
}
