import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';
import '../providers/pos_provider.dart';
import '../providers/tables_provider.dart';
import '../widgets/barcode_scanner_dialog.dart';
import 'einvoice_screen.dart';
import 'reports_screen.dart';
import 'shifts_screen.dart';
import 'staff_screen.dart';

/// Trang chủ Tổng quan Quan Thit POS:
/// Doanh thu hôm nay, số đơn, bàn đang phục vụ, Tiền mặt vs VietQR,
/// lối tắt thao tác nhanh và hoạt động gần đây.
class DashboardScreen extends ConsumerStatefulWidget {
  const DashboardScreen({super.key});

  @override
  ConsumerState<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends ConsumerState<DashboardScreen> {
  bool _loading = true;
  List<Order> _todayOrders = [];

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    await ref.read(tablesProvider.notifier).load();

    final localRaw = await ref.read(localDbProvider).getAllLocalOrders();
    final localOrders =
        localRaw.map((e) => Order.fromJson(e, offlinePending: true)).toList();

    List<Order> onlineOrders = [];
    if (!ref.read(settingsProvider).standaloneMode) {
      try {
        final res = await ref.read(apiClientProvider).get('/orders', query: {
          'page': 1,
          'limit': 100,
        });
        onlineOrders = unwrapList(res.data)
            .map((e) => Order.fromJson(asMap(e)))
            .toList();
      } catch (_) {}
    }

    final now = DateTime.now();
    final all = [...localOrders, ...onlineOrders];
    final today = all.where((o) {
      if (o.status == 'CANCELLED' || o.status == 'REFUNDED') return false;
      final dt = DateTime.tryParse(o.createdAt ?? '')?.toLocal();
      if (dt == null) return true;
      return dt.year == now.year && dt.month == now.month && dt.day == now.day;
    }).toList();

    if (mounted) {
      setState(() {
        _todayOrders = today;
        _loading = false;
      });
    }
  }

  Future<void> _quickScanBarcode() async {
    final code = await BarcodeScannerDialog.scan(
      context,
      title: 'Quét mã vạch bán nhanh',
    );
    if (code == null || !mounted) return;
    final product =
        await ref.read(productsProvider.notifier).findByBarcode(code);
    if (!mounted) return;
    if (product != null) {
      ref.read(posCartProvider.notifier).addProduct(product);
      ref.read(homeTabIndexProvider.notifier).state = 2; // Chuyển sang POS
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Đã thêm ${product.name} (${fmtMoney(product.price)})'),
        ),
      );
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Không tìm thấy sản phẩm mã: $code')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final settings = ref.watch(settingsProvider);
    final tables = ref.watch(tablesProvider);
    final einv = ref.watch(einvoiceProvider);
    final auth = ref.watch(authProvider);
    final store = ref.watch(currentStoreProvider);
    final isManagerOrOwner = auth.user?.isManagerOrOwner ?? false;

    final todayRevenue =
        _todayOrders.fold<int>(0, (sum, o) => sum + o.total);
    final cashRevenue = _todayOrders
        .where((o) => o.effectivePaymentMethod == 'CASH')
        .fold<int>(0, (sum, o) => sum + o.total);
    final qrRevenue = _todayOrders
        .where((o) => o.effectivePaymentMethod == 'VIETQR')
        .fold<int>(0, (sum, o) => sum + o.total);
    final otherRevenue = todayRevenue - cashRevenue - qrRevenue;

    final cashRatio = todayRevenue > 0
        ? (cashRevenue / todayRevenue).clamp(0.0, 1.0).toDouble()
        : 0.5;
    final qrRatio = todayRevenue > 0
        ? (qrRevenue / todayRevenue).clamp(0.0, 1.0).toDouble()
        : 0.5;

    final activeTables = tables.tables.where((t) => t.isOccupied).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
        children: [
          // Header banner Quan Thit
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  cs.primary,
                  Colors.deepOrange.shade500,
                ],
              ),
              borderRadius: BorderRadius.circular(18),
              boxShadow: [
                BoxShadow(
                  color: cs.primary.withOpacity(0.25),
                  blurRadius: 12,
                  offset: const Offset(0, 4),
                ),
              ],
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(
                      Icons.local_fire_department_rounded,
                      color: Colors.amberAccent,
                      size: 26,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        store?.name ?? 'Quan Thit POS',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 17,
                          fontWeight: FontWeight.bold,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white.withOpacity(0.2),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        dateFmt.format(DateTime.now()),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                const Text(
                  'Doanh thu hôm nay',
                  style: TextStyle(color: Colors.white70, fontSize: 12),
                ),
                const SizedBox(height: 2),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Expanded(
                      child: Text(
                        fmtMoney(todayRevenue),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 28,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    if (_loading)
                      const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    _bannerStat(
                      Icons.receipt_long,
                      '${_todayOrders.length} đơn',
                    ),
                    const SizedBox(width: 14),
                    _bannerStat(
                      Icons.table_restaurant,
                      '${tables.occupiedCount}/${tables.tables.length} bàn đang ngồi',
                    ),
                    const SizedBox(width: 14),
                    _bannerStat(
                      Icons.description_outlined,
                      '${einv.records.length} HĐĐT',
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // 4 chỉ số tổng quan nhanh
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            childAspectRatio: 1.9,
            children: [
              _kpiCard(
                context,
                title: 'Đơn hôm nay',
                value: '${_todayOrders.length} đơn',
                icon: Icons.shopping_bag_outlined,
                color: Colors.blue.shade700,
              ),
              _kpiCard(
                context,
                title: 'Bàn đang phục vụ',
                value: '${tables.occupiedCount} / ${tables.tables.length}',
                icon: Icons.table_restaurant_outlined,
                color: cs.primary,
              ),
              _kpiCard(
                context,
                title: 'Tạm tính tại bàn',
                value: fmtMoney(tables.totalProvisionalRevenue),
                icon: Icons.hourglass_bottom_rounded,
                color: Colors.orange.shade800,
              ),
              _kpiCard(
                context,
                title: 'Loa Heo Vàng',
                value: settings.speakerEnabled ? 'Đang bật' : 'Đang tắt',
                icon: settings.speakerEnabled
                    ? Icons.volume_up_rounded
                    : Icons.volume_off_rounded,
                color: settings.speakerEnabled
                    ? Colors.amber.shade800
                    : Colors.grey.shade600,
              ),
            ],
          ),
          const SizedBox(height: 14),

          // Phân bổ Tiền mặt vs VietQR
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(Icons.pie_chart_outline, size: 18, color: cs.primary),
                      const SizedBox(width: 6),
                      const Text(
                        'Phân bổ Tiền mặt vs VietQR',
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 15,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      height: 12,
                      child: Row(
                        children: [
                          Expanded(
                            flex: (cashRatio * 100).round().clamp(1, 99).toInt(),
                            child: Container(color: Colors.green.shade600),
                          ),
                          Expanded(
                            flex: (qrRatio * 100).round().clamp(1, 99).toInt(),
                            child: Container(color: Colors.indigo.shade600),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: _paymentLegend(
                          color: Colors.green.shade600,
                          label: 'Tiền mặt',
                          amount: cashRevenue,
                        ),
                      ),
                      Expanded(
                        child: _paymentLegend(
                          color: Colors.indigo.shade600,
                          label: 'VietQR / CK',
                          amount: qrRevenue,
                        ),
                      ),
                      if (otherRevenue > 0)
                        Expanded(
                          child: _paymentLegend(
                            color: Colors.orange.shade700,
                            label: 'Thẻ / Nợ',
                            amount: otherRevenue,
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Lối tắt nghiệp vụ
          const Text(
            'Thao tác nhanh',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 10),
          GridView.count(
            crossAxisCount: 3,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            childAspectRatio: 1.02,
            children: [
              _quickTile(
                context,
                icon: Icons.table_restaurant_rounded,
                label: 'Sơ đồ bàn',
                color: cs.primary,
                badge: tables.occupiedCount > 0 ? '${tables.occupiedCount}' : null,
                onTap: () => ref.read(homeTabIndexProvider.notifier).state = 1,
              ),
              _quickTile(
                context,
                icon: Icons.point_of_sale_rounded,
                label: 'Bán nhanh POS',
                color: Colors.deepOrange.shade600,
                onTap: () => ref.read(homeTabIndexProvider.notifier).state = 2,
              ),
              _quickTile(
                context,
                icon: Icons.qr_code_scanner_rounded,
                label: 'Quét mã vạch',
                color: Colors.teal.shade700,
                onTap: _quickScanBarcode,
              ),
              _quickTile(
                context,
                icon: Icons.description_rounded,
                label: 'Hóa đơn ĐT',
                color: Colors.indigo.shade600,
                onTap: () {
                  Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const EInvoiceScreen()),
                  );
                },
              ),
              _quickTile(
                context,
                icon: Icons.campaign_rounded,
                label: 'Loa báo tiền',
                color: Colors.amber.shade800,
                onTap: () async {
                  await ref.read(ttsServiceProvider).speakAmount(150000);
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text(
                          'Loa Heo Vàng: "Ting! Nhận thành công một trăm năm mươi nghìn đồng"',
                        ),
                      ),
                    );
                  }
                },
              ),
              _quickTile(
                context,
                icon: isManagerOrOwner
                    ? Icons.bar_chart_rounded
                    : Icons.schedule_rounded,
                label: isManagerOrOwner ? 'Báo cáo' : 'Ca làm việc',
                color: Colors.purple.shade700,
                onTap: () {
                  Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => isManagerOrOwner
                          ? const _ReportsStandaloneWrapper()
                          : const ShiftsScreen(),
                    ),
                  );
                },
              ),
              if (auth.user?.isOwner == true || isManagerOrOwner)
                _quickTile(
                  context,
                  icon: Icons.manage_accounts_rounded,
                  label: 'Nhân viên',
                  color: Colors.brown.shade700,
                  onTap: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const StaffScreen()),
                    );
                  },
                ),
            ],
          ),

          // Bàn đang phục vụ
          if (activeTables.isNotEmpty) ...[
            const SizedBox(height: 18),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Bàn đang phục vụ',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                ),
                TextButton(
                  onPressed: () =>
                      ref.read(homeTabIndexProvider.notifier).state = 1,
                  child: const Text('Xem tất cả'),
                ),
              ],
            ),
            ...activeTables.take(4).map(
                  (t) => Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: cs.primary.withOpacity(0.14),
                        child: Icon(
                          t.isTimedRoom
                              ? Icons.meeting_room_rounded
                              : Icons.table_restaurant_rounded,
                          color: cs.primary,
                        ),
                      ),
                      title: Row(
                        children: [
                          Text(
                            t.name,
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          const SizedBox(width: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.orange.shade50,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              t.area,
                              style: TextStyle(
                                fontSize: 10,
                                color: Colors.orange.shade900,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                      subtitle: Text(
                        '${t.totalItemCount} món • ${t.elapsedMinutes} phút'
                        '${t.isTimedRoom ? ' (Tính giờ ${t.roundingMinutes}p)' : ''}',
                      ),
                      trailing: Text(
                        fmtMoney(t.provisionalTotal),
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: cs.primary,
                          fontSize: 14,
                        ),
                      ),
                      onTap: () =>
                          ref.read(homeTabIndexProvider.notifier).state = 1,
                    ),
                  ),
                ),
          ],
        ],
      ),
    );
  }

  Widget _bannerStat(IconData icon, String text) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, color: Colors.white70, size: 14),
        const SizedBox(width: 4),
        Text(
          text,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 12,
            fontWeight: FontWeight.w500,
          ),
        ),
      ],
    );
  }

  Widget _kpiCard(
    BuildContext context, {
    required String title,
    required String value,
    required IconData icon,
    required Color color,
  }) {
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              children: [
                Icon(icon, size: 18, color: color),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    title,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
            Text(
              value,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.bold,
                color: color,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }

  Widget _paymentLegend({
    required Color color,
    required String label,
    required int amount,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 10,
              height: 10,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 6),
            Text(label, style: const TextStyle(fontSize: 12)),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          fmtMoney(amount),
          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
        ),
      ],
    );
  }

  Widget _quickTile(
    BuildContext context, {
    required IconData icon,
    required String label,
    required Color color,
    String? badge,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Card(
        margin: EdgeInsets.zero,
        child: Stack(
          children: [
            Center(
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: color.withOpacity(0.12),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(icon, color: color, size: 26),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      label,
                      textAlign: TextAlign.center,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            if (badge != null)
              Positioned(
                top: 6,
                right: 6,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: color,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    badge,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 10,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _ReportsStandaloneWrapper extends StatelessWidget {
  const _ReportsStandaloneWrapper();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Báo cáo doanh thu')),
      body: const ReportsScreen(),
    );
  }
}
