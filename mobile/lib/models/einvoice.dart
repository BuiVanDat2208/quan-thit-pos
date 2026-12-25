import '../core/utils.dart';

/// Nhà cung cấp Hóa đơn điện tử (Nghị định 70 / Thông tư 78) hỗ trợ bởi Quan Thit.
class EInvoiceProviderInfo {
  final String code;
  final String name;
  final String subtitle;

  const EInvoiceProviderInfo({
    required this.code,
    required this.name,
    required this.subtitle,
  });
}

const List<EInvoiceProviderInfo> eInvoiceProviders = [
  EInvoiceProviderInfo(
    code: 'MOBIFONE',
    name: 'MobiFone Invoice',
    subtitle: 'Tích hợp API MobiFone + Chữ ký số HSM',
  ),
  EInvoiceProviderInfo(
    code: 'CYBER_LOTUS',
    name: 'Cyber Lotus (CyberBill)',
    subtitle: 'Hóa đơn điện tử từ máy tính tiền NĐ70',
  ),
  EInvoiceProviderInfo(
    code: 'XCYBER',
    name: 'XCyber Invoice',
    subtitle: 'Phát hành tức thì, ký số tập trung',
  ),
  EInvoiceProviderInfo(
    code: 'VNPT',
    name: 'VNPT Invoice',
    subtitle: 'Kết nối VNPT-CA & CQT trực tiếp',
  ),
  EInvoiceProviderInfo(
    code: 'VIETTEL',
    name: 'Viettel S-Invoice',
    subtitle: 'Viettel MySign & Hóa đơn máy tính tiền',
  ),
];

String eInvoiceProviderLabel(String code) {
  for (final p in eInvoiceProviders) {
    if (p.code == code) return p.name;
  }
  return code;
}

class EInvoiceConfig {
  final String provider; // MOBIFONE | CYBER_LOTUS | XCYBER | VNPT | VIETTEL
  final String taxCode; // MST
  final String companyName;
  final String serial; // Ký hiệu (VD: 1C26TQT)
  final String templateCode; // Mẫu số (VD: 1/001)
  final String apiUsername;
  final int vatRate; // 0 | 5 | 8 | 10
  final bool autoIssue;
  final bool digitalSignatureEnabled;
  final bool connected;

  const EInvoiceConfig({
    this.provider = 'MOBIFONE',
    this.taxCode = '0109876543',
    this.companyName = 'Hộ kinh doanh Quan Thit',
    this.serial = '1C26TQT',
    this.templateCode = '1/001',
    this.apiUsername = 'quanthit_pos',
    this.vatRate = 8,
    this.autoIssue = false,
    this.digitalSignatureEnabled = true,
    this.connected = true,
  });

  EInvoiceConfig copyWith({
    String? provider,
    String? taxCode,
    String? companyName,
    String? serial,
    String? templateCode,
    String? apiUsername,
    int? vatRate,
    bool? autoIssue,
    bool? digitalSignatureEnabled,
    bool? connected,
  }) =>
      EInvoiceConfig(
        provider: provider ?? this.provider,
        taxCode: taxCode ?? this.taxCode,
        companyName: companyName ?? this.companyName,
        serial: serial ?? this.serial,
        templateCode: templateCode ?? this.templateCode,
        apiUsername: apiUsername ?? this.apiUsername,
        vatRate: vatRate ?? this.vatRate,
        autoIssue: autoIssue ?? this.autoIssue,
        digitalSignatureEnabled:
            digitalSignatureEnabled ?? this.digitalSignatureEnabled,
        connected: connected ?? this.connected,
      );
}

class EInvoiceRecord {
  final String id;
  final String invoiceNo; // VD: 00000124
  final String serial; // VD: 1C26TQT
  final String templateCode; // VD: 1/001
  final String orderId;
  final String orderCode;
  final String customerName;
  final String? customerTaxCode;
  final String? customerEmail;
  final int subtotal;
  final int vatRate;
  final int vatAmount;
  final int total;
  final String provider;
  final String status; // ISSUED | SENT_TAX | CANCELLED
  final String lookupCode;
  final DateTime issuedAt;

  const EInvoiceRecord({
    required this.id,
    required this.invoiceNo,
    required this.serial,
    required this.templateCode,
    required this.orderId,
    required this.orderCode,
    required this.customerName,
    this.customerTaxCode,
    this.customerEmail,
    required this.subtotal,
    required this.vatRate,
    required this.vatAmount,
    required this.total,
    required this.provider,
    this.status = 'SENT_TAX',
    required this.lookupCode,
    required this.issuedAt,
  });

  String get statusLabel {
    switch (status) {
      case 'SENT_TAX':
        return 'Đã cấp mã CQT';
      case 'CANCELLED':
        return 'Đã hủy';
      default:
        return 'Đã phát hành';
    }
  }

  Map<String, dynamic> toDbMap() => {
        'id': id,
        'invoiceNo': invoiceNo,
        'serial': serial,
        'templateCode': templateCode,
        'orderId': orderId,
        'orderCode': orderCode,
        'customerName': customerName,
        'customerTaxCode': customerTaxCode,
        'customerEmail': customerEmail,
        'subtotal': subtotal,
        'vatRate': vatRate,
        'vatAmount': vatAmount,
        'total': total,
        'provider': provider,
        'status': status,
        'lookupCode': lookupCode,
        'issuedAt': issuedAt.toIso8601String(),
      };

  factory EInvoiceRecord.fromDbMap(Map<String, dynamic> m) => EInvoiceRecord(
        id: asStr(m['id']) ?? '',
        invoiceNo: asStr(m['invoiceNo']) ?? '00000001',
        serial: asStr(m['serial']) ?? '1C26TQT',
        templateCode: asStr(m['templateCode']) ?? '1/001',
        orderId: asStr(m['orderId']) ?? '',
        orderCode: asStr(m['orderCode']) ?? '',
        customerName: asStr(m['customerName']) ?? 'Khách lẻ không lấy hóa đơn',
        customerTaxCode: asStr(m['customerTaxCode']),
        customerEmail: asStr(m['customerEmail']),
        subtotal: asInt(m['subtotal']),
        vatRate: asInt(m['vatRate']),
        vatAmount: asInt(m['vatAmount']),
        total: asInt(m['total']),
        provider: asStr(m['provider']) ?? 'MOBIFONE',
        status: asStr(m['status']) ?? 'SENT_TAX',
        lookupCode: asStr(m['lookupCode']) ?? '',
        issuedAt:
            DateTime.tryParse(asStr(m['issuedAt']) ?? '') ?? DateTime.now(),
      );
}
