export const fmt = (n: number | string | null | undefined) =>
  new Intl.NumberFormat('vi-VN').format(Math.round(Number(n || 0)));
export const money = (n: number | string | null | undefined) => `${fmt(n)} đ`;
export const dt = (s?: string | Date | null) => (s ? new Date(s).toLocaleString('vi-VN') : '');
export const dOnly = (s?: string | Date | null) => (s ? new Date(s).toLocaleDateString('vi-VN') : '');
export const isoDate = (d: Date) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readTriple(n: number, full: boolean): string {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const parts: string[] = [];
  if (full || h > 0) parts.push(`${DIGITS[h]} trăm`);
  if (t === 0) {
    if (u > 0 && (full || h > 0)) parts.push('lẻ');
  } else if (t === 1) parts.push('mười');
  else parts.push(`${DIGITS[t]} mươi`);
  if (u > 0) {
    if (u === 1 && t > 1) parts.push('mốt');
    else if (u === 5 && t > 0) parts.push('lăm');
    else if (u === 4 && t > 1) parts.push('tư');
    else parts.push(DIGITS[u]);
  }
  return parts.join(' ');
}

/** Đọc số thành chữ tiếng Việt (đồng bộ với util backend) */
export function numberToVietnameseWords(input: number): string {
  let n = Math.floor(Math.abs(input));
  if (n === 0) return 'không';
  const units = ['', 'nghìn', 'triệu', 'tỷ'];
  const groups: number[] = [];
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) {
      if (i % 3 === 0 && i > 0 && words.length) words.push('tỷ');
      continue;
    }
    const full = i < groups.length - 1;
    words.push(readTriple(g, full));
    const unit = i % 3 === 0 && i > 0 ? 'tỷ' : units[i % 3];
    if (unit) words.push(unit);
  }
  return words.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Làm sạch chuỗi nhập số để KHÔNG bao giờ giữ số 0 đứng trước (VD: "089000" -> "89000")
 * và cho phép xóa trắng ô nhập thay vì kẹt ở "0".
 */
export function sanitizeNumericText(raw: string, opts?: { allowDecimal?: boolean; allowNegative?: boolean }): string {
  const allowDecimal = Boolean(opts?.allowDecimal);
  const allowNegative = Boolean(opts?.allowNegative);
  let s = String(raw ?? '').replace(/,/g, '.');

  let neg = '';
  if (allowNegative && s.trim().startsWith('-')) {
    neg = '-';
  }

  if (allowDecimal) {
    s = s.replace(/[^0-9.]/g, '');
    const firstDot = s.indexOf('.');
    if (firstDot >= 0) {
      const intPart = s.slice(0, firstDot).replace(/^0+(?=\d)/, '') || '0';
      const decPart = s.slice(firstDot + 1).replace(/\./g, '');
      return `${neg}${intPart}.${decPart}`;
    }
  } else {
    s = s.replace(/[^0-9]/g, '');
  }

  if (!s) return neg;
  // Bỏ mọi số 0 đứng đầu trước chữ số khác; nếu người dùng chỉ gõ "0" hoặc "00" ở ô rỗng thì trả về "" (trừ khi allowZero)
  const stripped = s.replace(/^0+(?=\d)/, '');
  if (/^0+$/.test(stripped)) return '';
  return `${neg}${stripped}`;
}

export function numInputDisplay(val: number | string | null | undefined): string {
  if (val === '' || val === null || val === undefined) return '';
  if (val === '-') return '-';
  const n = Number(val);
  if (!Number.isFinite(n) || n === 0) return '';
  return String(val).replace(/^(-?)0+(?=\d)/, '$1');
}

export function parseNumericText(raw: string, opts?: { allowDecimal?: boolean; allowNegative?: boolean; min?: number; max?: number }): number {
  const cleaned = sanitizeNumericText(raw, opts);
  if (!cleaned || cleaned === '-') return 0;
  let n = Number(cleaned);
  if (!Number.isFinite(n)) n = 0;
  if (opts?.min !== undefined) n = Math.max(opts.min, n);
  if (opts?.max !== undefined) n = Math.min(opts.max, n);
  return n;
}
