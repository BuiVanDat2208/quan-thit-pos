import '../models/order.dart';
import 'utils.dart';

/// Default real MB Bank VietQR account constants for Quan Thit (works 100% offline).
const String defaultBankBin = '970422'; // MB Bank
const String defaultBankName = 'MB Bank';
const String defaultAccountNo = '6522082003';
const String defaultAccountName = 'BUI VAN DAT';

/// Format EMVCo TLV (Tag-Length-Value).
String formatTlv(String tag, String value) {
  final len = value.length.toString().padLeft(2, '0');
  return '$tag$len$value';
}

/// Compute CRC16-CCITT (False): polynomial 0x1021, initial value 0xFFFF,
/// no reflection, no final XOR. Standard required by EMVCo & NAPAS 247 VietQR.
String crc16Ccitt(String input) {
  int crc = 0xffff;
  for (int i = 0; i < input.length; i++) {
    crc ^= input.codeUnitAt(i) << 8;
    for (int bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) != 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toRadixString(16).toUpperCase().padLeft(4, '0');
}

/// Sanitize transfer content to ASCII alphanumeric/space (max 50 chars) per NAPAS 247.
String sanitizeTransferContent(String content) {
  final cleaned = removeDiacritics(content)
      .replaceAll(RegExp(r'[^A-Za-z0-9 ]'), '')
      .trim();
  return cleaned.length > 50 ? cleaned.substring(0, 50) : cleaned;
}

/// Build raw EMVCo NAPAS 247 VietQR payload string.
/// - When `amount > 0`: Point of Initiation = `12` (Dynamic QR).
/// - When `amount == 0`: Point of Initiation = `11` (Static QR).
String buildVietQrString({
  required String bankBin,
  required String accountNo,
  int amount = 0,
  String? content,
}) {
  final bin = bankBin.trim();
  final acc = accountNo.trim();
  final amt = amount > 0 ? amount : 0;
  final sanitized =
      (content != null && content.isNotEmpty) ? sanitizeTransferContent(content) : '';

  // Tag 38: Merchant Account Information (NAPAS 247)
  final beneficiary = formatTlv('00', bin) + formatTlv('01', acc);
  final merchantAccountInfo = formatTlv('00', 'A000000727') +
      formatTlv('01', beneficiary) +
      formatTlv('02', 'QRIBFTTA');

  final buffer = StringBuffer();
  buffer.write(formatTlv('00', '01')); // Payload Format Indicator
  buffer.write(formatTlv('01', amt > 0 ? '12' : '11')); // 12 = Dynamic, 11 = Static
  buffer.write(formatTlv('38', merchantAccountInfo));
  buffer.write(formatTlv('53', '704')); // VND currency code
  if (amt > 0) {
    buffer.write(formatTlv('54', '$amt'));
  }
  buffer.write(formatTlv('58', 'VN')); // Country code

  if (sanitized.isNotEmpty) {
    final additionalData = formatTlv('08', sanitized);
    buffer.write(formatTlv('62', additionalData));
  }

  // Append CRC tag + length before computing CRC16-CCITT
  final payloadForCrc = '${buffer.toString()}6304';
  final crc = crc16Ccitt(payloadForCrc);
  return '$payloadForCrc$crc';
}

/// Generate a 100% offline scannable **Dynamic VietQR** (`QT<code>` + exact amount).
VietQrResult buildLocalVietQr({
  required String orderCode,
  required int amount,
  String? bankBin,
  String? bankName,
  String? accountNo,
  String? accountName,
}) {
  final bin = (bankBin != null && bankBin.trim().isNotEmpty)
      ? bankBin.trim()
      : defaultBankBin;
  final bName = (bankName != null && bankName.trim().isNotEmpty)
      ? bankName.trim()
      : defaultBankName;
  final accNo = (accountNo != null && accountNo.trim().isNotEmpty)
      ? accountNo.trim()
      : defaultAccountNo;
  final accName = (accountName != null && accountName.trim().isNotEmpty)
      ? accountName.trim()
      : defaultAccountName;

  final safeAmount = amount > 0 ? amount : 0;
  final normalizedCode = orderCode.toUpperCase().startsWith('QT')
      ? orderCode
      : 'QT$orderCode';
  final content = sanitizeTransferContent(normalizedCode);
  final qrString = buildVietQrString(
    bankBin: bin,
    accountNo: accNo,
    amount: safeAmount,
    content: content,
  );

  return VietQrResult(
    qrString: qrString,
    amount: safeAmount,
    content: content,
    bankBin: bin,
    bankName: bName,
    accountNo: accNo,
    accountName: accName,
    isStatic: false,
  );
}

/// Generate a 100% offline scannable **Static VietQR** (EMVCo tag 01=11,
/// no fixed amount — defaults to MB Bank `970422` / `6522082003` / `BUI VAN DAT`).
VietQrResult buildStaticVietQr({
  int displayAmount = 0,
  String? bankBin,
  String? bankName,
  String? accountNo,
  String? accountName,
  String? contentHint,
}) {
  final bin = (bankBin != null && bankBin.trim().isNotEmpty)
      ? bankBin.trim()
      : defaultBankBin;
  final bName = (bankName != null && bankName.trim().isNotEmpty)
      ? bankName.trim()
      : defaultBankName;
  final accNo = (accountNo != null && accountNo.trim().isNotEmpty)
      ? accountNo.trim()
      : defaultAccountNo;
  final accName = (accountName != null && accountName.trim().isNotEmpty)
      ? accountName.trim()
      : defaultAccountName;

  final qrString = buildVietQrString(
    bankBin: bin,
    accountNo: accNo,
    amount: 0,
    content: null,
  );

  return VietQrResult(
    qrString: qrString,
    amount: displayAmount > 0 ? displayAmount : 0,
    content: sanitizeTransferContent(contentHint ?? 'QUAN THIT'),
    bankBin: bin,
    bankName: bName,
    accountNo: accNo,
    accountName: accName,
    isStatic: true,
  );
}
