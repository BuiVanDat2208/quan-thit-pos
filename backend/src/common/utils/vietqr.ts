import * as QRCode from 'qrcode';

export interface VietQrParams {
  bankBin: string;
  accountNo: string;
  accountName?: string;
  amount?: number;
  content?: string;
}

export interface VietQrResult {
  qrString: string;
  qrDataUrl: string;
  vietQrImageUrl: string;
  amount: number;
  content: string;
}

/**
 * Format EMVCo TLV (Tag-Length-Value)
 */
export function formatTlv(tag: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Compute CRC16-CCITT (False): polynomial 0x1021, initial value 0xFFFF, no reflection, no final XOR.
 * Standard required by EMVCo & NAPAS 247 VietQR.
 */
export function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Sanitize transfer content to ASCII alphanumeric/space (max 50 chars) per NAPAS 247.
 */
export function sanitizeTransferContent(content: string): string {
  return content
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 50);
}

/**
 * Build raw EMVCo NAPAS 247 VietQR payload string.
 */
export function buildVietQrString(params: VietQrParams): string {
  const bankBin = params.bankBin.trim();
  const accountNo = params.accountNo.trim();
  const amount = params.amount && params.amount > 0 ? Math.round(params.amount) : 0;
  const content = params.content ? sanitizeTransferContent(params.content) : '';

  // Tag 38: Merchant Account Information (NAPAS 247)
  const beneficiary = formatTlv('00', bankBin) + formatTlv('01', accountNo);
  const merchantAccountInfo =
    formatTlv('00', 'A000000727') +
    formatTlv('01', beneficiary) +
    formatTlv('02', 'QRIBFTTA');

  let payload = '';
  payload += formatTlv('00', '01'); // Payload Format Indicator
  payload += formatTlv('01', amount > 0 ? '12' : '11'); // 12 = Dynamic, 11 = Static
  payload += formatTlv('38', merchantAccountInfo);
  payload += formatTlv('53', '704'); // VND currency code
  if (amount > 0) {
    payload += formatTlv('54', String(amount));
  }
  payload += formatTlv('58', 'VN'); // Country code

  if (content) {
    const additionalData = formatTlv('08', content);
    payload += formatTlv('62', additionalData);
  }

  // Append CRC tag + length before computing CRC16-CCITT
  const payloadForCrc = `${payload}6304`;
  const crc = crc16Ccitt(payloadForCrc);
  return `${payloadForCrc}${crc}`;
}

/**
 * Build optional img.vietqr.io URL
 */
export function buildVietQrImageUrl(params: VietQrParams): string {
  const bankBin = encodeURIComponent(params.bankBin.trim());
  const accountNo = encodeURIComponent(params.accountNo.trim());
  const query = new URLSearchParams();
  if (params.amount && params.amount > 0) {
    query.set('amount', String(Math.round(params.amount)));
  }
  if (params.content) {
    query.set('addInfo', sanitizeTransferContent(params.content));
  }
  if (params.accountName) {
    query.set('accountName', params.accountName);
  }
  const qs = query.toString();
  return `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png${qs ? `?${qs}` : ''}`;
}

/**
 * Generate full VietQR response including EMVCo string, DataURL PNG, and img.vietqr.io URL.
 */
export async function generateVietQr(params: VietQrParams): Promise<VietQrResult> {
  const amount = params.amount && params.amount > 0 ? Math.round(params.amount) : 0;
  const content = params.content ? sanitizeTransferContent(params.content) : '';
  const qrString = buildVietQrString({ ...params, amount, content });
  const qrDataUrl = await QRCode.toDataURL(qrString, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 320,
  });
  const vietQrImageUrl = buildVietQrImageUrl({ ...params, amount, content });

  return {
    qrString,
    qrDataUrl,
    vietQrImageUrl,
    amount,
    content,
  };
}
