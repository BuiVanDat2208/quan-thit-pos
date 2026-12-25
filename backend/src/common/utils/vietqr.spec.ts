import {
  buildVietQrImageUrl,
  buildVietQrString,
  crc16Ccitt,
  generateVietQr,
  sanitizeTransferContent,
} from './vietqr';

describe('VietQR EMVCo NAPAS 247 & CRC16-CCITT', () => {
  it('computes standard CRC16-CCITT (0x1021, init 0xFFFF)', () => {
    // Standard test vector: "123456789" -> 0x29B1
    expect(crc16Ccitt('123456789')).toBe('29B1');
  });

  it('builds valid dynamic EMVCo NAPAS 247 QR string with CRC checksum', () => {
    const qr = buildVietQrString({
      bankBin: '970422',
      accountNo: '0901234567',
      amount: 150000,
      content: 'MSDH250101AB',
    });

    // Payload format indicator & dynamic mode
    expect(qr.startsWith('000201010212')).toBe(true);
    // NAPAS 247 GUID and transfer-to-account service code
    expect(qr).toContain('A000000727');
    expect(qr).toContain('QRIBFTTA');
    expect(qr).toContain('970422');
    expect(qr).toContain('0901234567');
    // Currency 704 (VND), amount 150000, country VN, transfer content
    expect(qr).toContain('5303704');
    expect(qr).toContain('5406150000');
    expect(qr).toContain('5802VN');
    expect(qr).toContain('MSDH250101AB');

    // Verify trailing CRC16-CCITT matches recomputed CRC
    const bodyWithoutCrc = qr.slice(0, -4);
    const embeddedCrc = qr.slice(-4);
    expect(bodyWithoutCrc.endsWith('6304')).toBe(true);
    expect(embeddedCrc).toBe(crc16Ccitt(bodyWithoutCrc));
  });

  it('builds static mode (010211) when amount is omitted or 0', () => {
    const qr = buildVietQrString({
      bankBin: '970422',
      accountNo: '0901234567',
    });
    expect(qr.startsWith('000201010211')).toBe(true);
    // Tag 58 (country) immediately follows Tag 53 (currency), meaning no Tag 54 (amount)
    expect(qr).toContain('53037045802VN');
  });

  it('sanitizes Vietnamese accents in transfer content', () => {
    expect(sanitizeTransferContent('Thanh toán đơn MSDH01!')).toBe('Thanh toan don MSDH01');
  });

  it('generates DataURL PNG and img.vietqr.io URL', async () => {
    const res = await generateVietQr({
      bankBin: '970422',
      accountNo: '0901234567',
      accountName: 'NGUYEN MINH ANH',
      amount: 250000,
      content: 'MSDH001',
    });

    expect(res.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(res.amount).toBe(250000);
    expect(res.content).toBe('MSDH001');
    expect(res.vietQrImageUrl).toBe(
      buildVietQrImageUrl({
        bankBin: '970422',
        accountNo: '0901234567',
        accountName: 'NGUYEN MINH ANH',
        amount: 250000,
        content: 'MSDH001',
      }),
    );
    expect(res.vietQrImageUrl).toContain('https://img.vietqr.io/image/970422-0901234567-compact2.png');
  });
});
