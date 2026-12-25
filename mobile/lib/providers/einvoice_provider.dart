import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import 'app_providers.dart';
import 'notification_provider.dart';

class EInvoiceState {
  final EInvoiceConfig config;
  final List<EInvoiceRecord> records;
  final bool loading;

  const EInvoiceState({
    this.config = const EInvoiceConfig(),
    this.records = const [],
    this.loading = false,
  });

  bool hasInvoiceForOrder(String orderCode) =>
      records.any((r) => r.orderCode == orderCode && r.status != 'CANCELLED');

  EInvoiceState copyWith({
    EInvoiceConfig? config,
    List<EInvoiceRecord>? records,
    bool? loading,
  }) =>
      EInvoiceState(
        config: config ?? this.config,
        records: records ?? this.records,
        loading: loading ?? this.loading,
      );
}

class EInvoiceNotifier extends StateNotifier<EInvoiceState> {
  EInvoiceNotifier(this._ref, this._prefs)
      : super(EInvoiceState(config: _loadConfig(_prefs))) {
    loadRecords();
  }

  final Ref _ref;
  final SharedPreferences _prefs;
  static const _uuid = Uuid();

  static EInvoiceConfig _loadConfig(SharedPreferences p) => EInvoiceConfig(
        provider: p.getString('einv_provider') ?? 'MOBIFONE',
        taxCode: p.getString('einv_taxCode') ?? '0109876543',
        companyName:
            p.getString('einv_companyName') ?? 'Hộ kinh doanh Quan Thit',
        serial: p.getString('einv_serial') ?? '1C26TQT',
        templateCode: p.getString('einv_templateCode') ?? '1/001',
        apiUsername: p.getString('einv_apiUsername') ?? 'quanthit_pos',
        vatRate: p.getInt('einv_vatRate') ?? 8,
        autoIssue: p.getBool('einv_autoIssue') ?? false,
        digitalSignatureEnabled: p.getBool('einv_digitalSig') ?? true,
        connected: p.getBool('einv_connected') ?? true,
      );

  Future<void> _saveConfig(EInvoiceConfig c) async {
    await _prefs.setString('einv_provider', c.provider);
    await _prefs.setString('einv_taxCode', c.taxCode);
    await _prefs.setString('einv_companyName', c.companyName);
    await _prefs.setString('einv_serial', c.serial);
    await _prefs.setString('einv_templateCode', c.templateCode);
    await _prefs.setString('einv_apiUsername', c.apiUsername);
    await _prefs.setInt('einv_vatRate', c.vatRate);
    await _prefs.setBool('einv_autoIssue', c.autoIssue);
    await _prefs.setBool('einv_digitalSig', c.digitalSignatureEnabled);
    await _prefs.setBool('einv_connected', c.connected);
  }

  Future<void> loadRecords() async {
    state = state.copyWith(loading: true);
    final list = await _ref.read(localDbProvider).getEInvoices();
    state = state.copyWith(records: list, loading: false);
  }

  Future<void> updateConfig(EInvoiceConfig config) async {
    state = state.copyWith(config: config);
    await _saveConfig(config);
  }

  Future<bool> testAndConnect(EInvoiceConfig config) async {
    final valid =
        config.taxCode.trim().length >= 10 && config.serial.trim().isNotEmpty;
    final updated = config.copyWith(connected: valid);
    await updateConfig(updated);
    if (valid) {
      await _ref.read(notificationProvider.notifier).notify(
            'Kết nối HĐĐT thành công',
            '${eInvoiceProviderLabel(updated.provider)} • MST ${updated.taxCode} • Ký hiệu ${updated.serial}',
            type: 'info',
          );
    }
    return valid;
  }

  /// Phát hành Hóa đơn điện tử Nghị định 70 (1 chạm) cho 1 đơn hàng.
  Future<EInvoiceRecord> issueForOrder(
    Order order, {
    String? buyerName,
    String? buyerTaxCode,
    String? buyerEmail,
    int? vatRate,
  }) async {
    final cfg = state.config;
    final rate = vatRate ?? cfg.vatRate;
    final total = order.total;
    // Tính ngược tiền hàng trước thuế & VAT từ tổng thanh toán
    final subtotal =
        rate > 0 ? (total * 100 / (100 + rate)).round() : total;
    final vatAmount = total - subtotal;

    final nextSeq = (_prefs.getInt('einv_seq') ?? 101) + 1;
    await _prefs.setInt('einv_seq', nextSeq);
    final invoiceNo = nextSeq.toString().padLeft(8, '0');
    final randomHex = _uuid.v4().replaceAll('-', '').substring(0, 6).toUpperCase();
    final lookupCode = 'QT-CQT-$randomHex';

    final record = EInvoiceRecord(
      id: _uuid.v4(),
      invoiceNo: invoiceNo,
      serial: cfg.serial,
      templateCode: cfg.templateCode,
      orderId: order.id,
      orderCode: order.code,
      customerName: (buyerName != null && buyerName.trim().isNotEmpty)
          ? buyerName.trim()
          : (order.customerName ?? 'Khách lẻ không lấy hóa đơn'),
      customerTaxCode:
          (buyerTaxCode != null && buyerTaxCode.trim().isNotEmpty)
              ? buyerTaxCode.trim()
              : null,
      customerEmail: (buyerEmail != null && buyerEmail.trim().isNotEmpty)
          ? buyerEmail.trim()
          : null,
      subtotal: subtotal,
      vatRate: rate,
      vatAmount: vatAmount,
      total: total,
      provider: cfg.provider,
      status: cfg.digitalSignatureEnabled ? 'SENT_TAX' : 'ISSUED',
      lookupCode: lookupCode,
      issuedAt: DateTime.now(),
    );

    await _ref.read(localDbProvider).upsertEInvoice(record);
    state = state.copyWith(records: [record, ...state.records]);

    await _ref.read(notificationProvider.notifier).notify(
          'Phát hành HĐĐT #$invoiceNo',
          'Đơn ${order.code} • ${fmtMoney(total)} • ${eInvoiceProviderLabel(cfg.provider)} (NĐ70)',
          type: 'order',
        );
    return record;
  }

  Future<void> cancelInvoice(String id) async {
    final updatedList = <EInvoiceRecord>[];
    for (final r in state.records) {
      if (r.id == id) {
        final cancelled = EInvoiceRecord(
          id: r.id,
          invoiceNo: r.invoiceNo,
          serial: r.serial,
          templateCode: r.templateCode,
          orderId: r.orderId,
          orderCode: r.orderCode,
          customerName: r.customerName,
          customerTaxCode: r.customerTaxCode,
          customerEmail: r.customerEmail,
          subtotal: r.subtotal,
          vatRate: r.vatRate,
          vatAmount: r.vatAmount,
          total: r.total,
          provider: r.provider,
          status: 'CANCELLED',
          lookupCode: r.lookupCode,
          issuedAt: r.issuedAt,
        );
        await _ref.read(localDbProvider).upsertEInvoice(cancelled);
        updatedList.add(cancelled);
      } else {
        updatedList.add(r);
      }
    }
    state = state.copyWith(records: updatedList);
  }
}

final einvoiceProvider = StateNotifierProvider<EInvoiceNotifier, EInvoiceState>(
  (ref) => EInvoiceNotifier(ref, ref.watch(sharedPrefsProvider)),
);
