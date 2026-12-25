import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';

/// Hóa đơn điện tử & Chữ ký số (Nghị định 70) của Quan Thit:
/// - Kết nối MobiFone / Cyber Lotus / XCyber / VNPT / Viettel
/// - Cấu hình MST, Ký hiệu, Mẫu số, Chữ ký số HSM, Tự động phát hành
/// - Danh sách đơn chưa xuất HĐĐT (xuất 1 chạm) & danh sách HĐĐT đã phát hành.
class EInvoiceScreen extends ConsumerStatefulWidget {
  const EInvoiceScreen({super.key});

  @override
  ConsumerState<EInvoiceScreen> createState() => _EInvoiceScreenState();
}

class _EInvoiceScreenState extends ConsumerState<EInvoiceScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabCtrl;
  List<Order> _recentOrders = [];
  bool _loadingOrders = true;

  late TextEditingController _taxCtrl;
  late TextEditingController _companyCtrl;
  late TextEditingController _serialCtrl;
  late TextEditingController _templateCtrl;
  late TextEditingController _userCtrl;
  String _provider = 'MOBIFONE';
  int _vatRate = 8;
  bool _autoIssue = false;
  bool _digitalSig = true;

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 2, vsync: this);
    final cfg = ref.read(einvoiceProvider).config;
    _provider = cfg.provider;
    _vatRate = cfg.vatRate;
    _autoIssue = cfg.autoIssue;
    _digitalSig = cfg.digitalSignatureEnabled;
    _taxCtrl = TextEditingController(text: cfg.taxCode);
    _companyCtrl = TextEditingController(text: cfg.companyName);
    _serialCtrl = TextEditingController(text: cfg.serial);
    _templateCtrl = TextEditingController(text: cfg.templateCode);
    _userCtrl = TextEditingController(text: cfg.apiUsername);

    Future.microtask(_loadOrders);
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    _taxCtrl.dispose();
    _companyCtrl.dispose();
    _serialCtrl.dispose();
    _templateCtrl.dispose();
    _userCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadOrders() async {
    setState(() => _loadingOrders = true);
    await ref.read(einvoiceProvider.notifier).loadRecords();
    final localRaw = await ref.read(localDbProvider).getAllLocalOrders();
    final localOrders = localRaw
        .map((e) => Order.fromJson(e, offlinePending: true))
        .where((o) => o.status == 'PAID')
        .toList();
    if (mounted) {
      setState(() {
        _recentOrders = localOrders;
        _loadingOrders = false;
      });
    }
  }

  Future<void> _saveConfig() async {
    final cfg = EInvoiceConfig(
      provider: _provider,
      taxCode: _taxCtrl.text.trim(),
      companyName: _companyCtrl.text.trim(),
      serial: _serialCtrl.text.trim().toUpperCase(),
      templateCode: _templateCtrl.text.trim(),
      apiUsername: _userCtrl.text.trim(),
      vatRate: _vatRate,
      autoIssue: _autoIssue,
      digitalSignatureEnabled: _digitalSig,
      connected: true,
    );
    final ok = await ref.read(einvoiceProvider.notifier).testAndConnect(cfg);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        backgroundColor: ok ? Colors.green.shade700 : Colors.red.shade700,
        content: Text(
          ok
              ? 'Đã kết nối ${eInvoiceProviderLabel(cfg.provider)} (MST ${cfg.taxCode})'
              : 'Vui lòng nhập MST hợp lệ (>= 10 ký tự) và Ký hiệu hóa đơn',
        ),
      ),
    );
  }

  Future<void> _quickIssueForOrder(Order order, {bool askBuyer = false}) async {
    String? buyerName = order.customerName;
    String? buyerTax;
    String? buyerEmail;

    if (askBuyer) {
      final nameCtrl =
          TextEditingController(text: order.customerName ?? 'Khách lẻ');
      final mstCtrl = TextEditingController();
      final emailCtrl = TextEditingController();

      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Xuất HĐĐT đơn ${order.code}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Tên người mua / Đơn vị',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: mstCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Mã số thuế người mua (nếu có)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'Email nhận hóa đơn PDF/XML',
                    border: OutlineInputBorder(),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Phát hành ngay'),
            ),
          ],
        ),
      );
      buyerName = nameCtrl.text.trim();
      buyerTax = mstCtrl.text.trim();
      buyerEmail = emailCtrl.text.trim();
      nameCtrl.dispose();
      mstCtrl.dispose();
      emailCtrl.dispose();
      if (ok != true) return;
    }

    final issued = await ref.read(einvoiceProvider.notifier).issueForOrder(
          order,
          buyerName: buyerName,
          buyerTaxCode: buyerTax,
          buyerEmail: buyerEmail,
        );
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        backgroundColor: Colors.green.shade700,
        content: Text(
          'Đã phát hành HĐĐT số ${issued.invoiceNo} (${issued.serial}) • Mã CQT: ${issued.lookupCode}',
        ),
      ),
    );
  }

  void _showInvoiceDetail(EInvoiceRecord r) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(18),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Icon(Icons.verified_outlined, color: Colors.green),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'HĐĐT #${r.invoiceNo} • ${r.serial}',
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                  Chip(
                    label: Text(
                      r.statusLabel,
                      style: const TextStyle(fontSize: 11),
                    ),
                    backgroundColor: r.status == 'CANCELLED'
                        ? Colors.red.shade100
                        : Colors.green.shade100,
                  ),
                ],
              ),
              const SizedBox(height: 8),
              _detailRow('Nhà cung cấp:', eInvoiceProviderLabel(r.provider)),
              _detailRow('Mẫu số / Ký hiệu:', '${r.templateCode} • ${r.serial}'),
              _detailRow('Mã đơn hàng:', r.orderCode),
              _detailRow('Khách hàng:', r.customerName),
              if (r.customerTaxCode != null)
                _detailRow('MST người mua:', r.customerTaxCode!),
              if (r.customerEmail != null)
                _detailRow('Email:', r.customerEmail!),
              _detailRow('Ngày phát hành:', fmtDate(r.issuedAt)),
              const Divider(height: 20),
              _detailRow('Tiền trước thuế:', fmtMoney(r.subtotal)),
              _detailRow('Thuế GTGT (${r.vatRate}%):', fmtMoney(r.vatAmount)),
              _detailRow(
                'Tổng tiền thanh toán:',
                fmtMoney(r.total),
                bold: true,
              ),
              const SizedBox(height: 12),
              Center(
                child: Column(
                  children: [
                    QrImageView(
                      data:
                          'https://hoadondientu.gdt.gov.vn/lookup?code=${r.lookupCode}&no=${r.invoiceNo}',
                      size: 130,
                      backgroundColor: Colors.white,
                    ),
                    const SizedBox(height: 4),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(
                          'Mã tra cứu CQT: ${r.lookupCode}',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        IconButton(
                          icon: const Icon(Icons.copy, size: 16),
                          onPressed: () {
                            Clipboard.setData(
                              ClipboardData(text: r.lookupCode),
                            );
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(
                                content: Text('Đã sao chép mã tra cứu CQT'),
                              ),
                            );
                          },
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (r.status != 'CANCELLED') ...[
                const SizedBox(height: 10),
                OutlinedButton.icon(
                  onPressed: () async {
                    await ref
                        .read(einvoiceProvider.notifier)
                        .cancelInvoice(r.id);
                    if (ctx.mounted) Navigator.of(ctx).pop();
                  },
                  icon: const Icon(Icons.cancel_outlined, color: Colors.red),
                  label: const Text(
                    'Hủy hóa đơn điện tử',
                    style: TextStyle(color: Colors.red),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _detailRow(String label, String value, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(color: Colors.black54)),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: TextStyle(
                fontWeight: bold ? FontWeight.bold : FontWeight.w500,
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final einv = ref.watch(einvoiceProvider);
    final cs = Theme.of(context).colorScheme;
    final unissuedOrders = _recentOrders
        .where((o) => !einv.hasInvoiceForOrder(o.code))
        .toList();

    return Scaffold(
      appBar: AppBar(
        title: const Text('Hóa đơn điện tử (NĐ70)'),
        bottom: TabBar(
          controller: _tabCtrl,
          tabs: [
            Tab(text: 'Phát hành (${einv.records.length})'),
            const Tab(text: 'Cấu hình & Chữ ký số'),
          ],
        ),
      ),
      body: TabBarView(
        controller: _tabCtrl,
        children: [
          // Tab 1: Phát hành 1 chạm & Danh sách HĐĐT
          RefreshIndicator(
            onRefresh: _loadOrders,
            child: ListView(
              padding: const EdgeInsets.all(14),
              children: [
                // Trạng thái kết nối NĐ70
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: einv.config.connected
                        ? Colors.green.shade50
                        : Colors.orange.shade50,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: einv.config.connected
                          ? Colors.green.shade300
                          : Colors.orange.shade300,
                    ),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        einv.config.connected
                            ? Icons.verified_user
                            : Icons.warning_amber,
                        color: einv.config.connected
                            ? Colors.green.shade700
                            : Colors.orange.shade800,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${eInvoiceProviderLabel(einv.config.provider)} • ${einv.config.serial}',
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            Text(
                              'MST: ${einv.config.taxCode} • VAT ${einv.config.vatRate}% • '
                              '${einv.config.autoIssue ? 'Tự động phát hành: BẬT' : 'Phát hành thủ công'}',
                              style: const TextStyle(fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),

                // Đơn hàng chưa xuất hóa đơn
                const SizedBox(height: 16),
                const Text(
                  'Đơn hàng chờ xuất HĐĐT (1 chạm)',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                if (_loadingOrders)
                  const Center(
                    child: Padding(
                      padding: EdgeInsets.all(16),
                      child: CircularProgressIndicator(),
                    ),
                  )
                else if (unissuedOrders.isEmpty)
                  const Card(
                    child: Padding(
                      padding: EdgeInsets.all(14),
                      child: Text(
                        'Tất cả đơn đã thanh toán gần đây đều đã có hóa đơn điện tử hoặc chưa có đơn mới.',
                        style: TextStyle(fontSize: 13),
                      ),
                    ),
                  )
                else
                  ...unissuedOrders.take(10).map(
                        (o) => Card(
                          margin: const EdgeInsets.only(bottom: 8),
                          child: ListTile(
                            title: Text(
                              '${o.code}${o.tableName != null ? ' • ${o.tableName}' : ''}',
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            subtitle: Text(
                              '${o.customerName ?? 'Khách lẻ'} • ${fmtMoney(o.total)}',
                            ),
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                IconButton(
                                  tooltip: 'Nhập MST người mua',
                                  icon: const Icon(Icons.edit_note),
                                  onPressed: () =>
                                      _quickIssueForOrder(o, askBuyer: true),
                                ),
                                FilledButton.tonal(
                                  onPressed: () => _quickIssueForOrder(o),
                                  child: const Text('Xuất HĐ'),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),

                // Danh sách HĐĐT đã phát hành
                const SizedBox(height: 16),
                const Text(
                  'Hóa đơn điện tử đã phát hành',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                if (einv.records.isEmpty)
                  const Card(
                    child: Padding(
                      padding: EdgeInsets.all(16),
                      child: Text('Chưa có hóa đơn điện tử nào được phát hành'),
                    ),
                  )
                else
                  ...einv.records.map(
                    (r) => Card(
                      margin: const EdgeInsets.only(bottom: 8),
                      child: ListTile(
                        leading: CircleAvatar(
                          backgroundColor: r.status == 'CANCELLED'
                              ? Colors.red.shade100
                              : cs.primary.withOpacity(0.12),
                          child: Icon(
                            r.status == 'CANCELLED'
                                ? Icons.block
                                : Icons.description_outlined,
                            color: r.status == 'CANCELLED'
                                ? Colors.red
                                : cs.primary,
                          ),
                        ),
                        title: Text(
                          'Số ${r.invoiceNo} • ${r.serial}',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        subtitle: Text(
                          'Đơn ${r.orderCode} • ${r.customerName}\n'
                          '${eInvoiceProviderLabel(r.provider)} • ${fmtDate(r.issuedAt)}',
                        ),
                        isThreeLine: true,
                        trailing: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              fmtMoney(r.total),
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            Text(
                              r.statusLabel,
                              style: TextStyle(
                                fontSize: 11,
                                color: r.status == 'CANCELLED'
                                    ? Colors.red
                                    : Colors.green.shade700,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                        onTap: () => _showInvoiceDetail(r),
                      ),
                    ),
                  ),
              ],
            ),
          ),

          // Tab 2: Cấu hình Nhà cung cấp & Chữ ký số
          ListView(
            padding: const EdgeInsets.all(14),
            children: [
              const Text(
                'Nhà cung cấp Hóa đơn điện tử (Nghị định 70)',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              ...eInvoiceProviders.map(
                (p) => RadioListTile<String>(
                  value: p.code,
                  groupValue: _provider,
                  onChanged: (v) {
                    if (v != null) setState(() => _provider = v);
                  },
                  title: Text(
                    p.name,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  subtitle: Text(p.subtitle, style: const TextStyle(fontSize: 12)),
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                ),
              ),
              const Divider(height: 20),
              TextField(
                controller: _companyCtrl,
                decoration: const InputDecoration(
                  labelText: 'Tên đơn vị / Hộ kinh doanh',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _taxCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Mã số thuế (MST) *',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextField(
                      controller: _serialCtrl,
                      textCapitalization: TextCapitalization.characters,
                      decoration: const InputDecoration(
                        labelText: 'Ký hiệu (VD: 1C26TQT)',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _templateCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Mẫu số (VD: 1/001)',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: DropdownButtonFormField<int>(
                      value: _vatRate,
                      decoration: const InputDecoration(
                        labelText: 'Thuế GTGT',
                        border: OutlineInputBorder(),
                      ),
                      items: const [0, 5, 8, 10]
                          .map(
                            (r) => DropdownMenuItem(
                              value: r,
                              child: Text('$r%'),
                            ),
                          )
                          .toList(),
                      onChanged: (v) {
                        if (v != null) setState(() => _vatRate = v);
                      },
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _userCtrl,
                decoration: const InputDecoration(
                  labelText: 'Tài khoản API / Remote Signing',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Chữ ký số HSM / Remote Signing'),
                subtitle: const Text(
                  'Tự động ký số và gửi mã xác thực lên Cơ quan Thuế (CQT)',
                ),
                value: _digitalSig,
                onChanged: (v) => setState(() => _digitalSig = v),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Tự động phát hành HĐĐT khi thanh toán'),
                subtitle: const Text(
                  'Khởi tạo hóa đơn từ máy tính tiền ngay khi hoàn tất đơn POS/Bàn',
                ),
                value: _autoIssue,
                onChanged: (v) => setState(() => _autoIssue = v),
              ),
              const SizedBox(height: 14),
              FilledButton.icon(
                onPressed: _saveConfig,
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
                icon: const Icon(Icons.cloud_done_outlined),
                label: const Text('Kiểm tra kết nối & Lưu cấu hình'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
