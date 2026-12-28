import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';
import '../providers/live_money_provider.dart';
import '../providers/pos_provider.dart';
import '../providers/tables_provider.dart';
import '../widgets/barcode_scanner_dialog.dart';
import 'einvoice_screen.dart';
import 'finance_payroll_screen.dart';
import 'reports_screen.dart';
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
    await Future.wait([
      ref.read(tablesProvider.notifier).load(),
      ref.read(takeawayOrdersProvider.notifier).load(),
      ref.read(liveMoneyProvider.notifier).refresh(),
    ]);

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
      if (o.status != 'PAID') return false;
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

  bool _shiftBusy = false;
  Future<void> _shift() async {
    if (_shiftBusy) return;
    _shiftBusy = true;
    try {
      final api = ref.read(apiClientProvider);
      final current = asMap((await api.get('/shifts/current')).data);
      if (!mounted) return;
      final close = current['id'] != null;
      final expected = asInt(current['expectedCash']);
      int? amount;
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (d) => StatefulBuilder(builder: (context, update) => AlertDialog(
          scrollable: true,
          title: Text(close ? 'Đối chiếu cuối ca' : 'Mở ca'),
          content: Column(mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (close) ...[
                Text('Đầu ca  ${fmtMoney(current["openingCash"])}'),
                Text('Tiền mặt bán hàng  ${fmtMoney(current["cashSales"])}'),
                Text('Thu khác  ${fmtMoney(current["income"])}'),
                Text('Chi tiền mặt  ${fmtMoney(current["expenses"])}'),
                Text('Dự kiến  ${fmtMoney(expected)}',style:const TextStyle(fontWeight:FontWeight.bold)),
              ],
              const SizedBox(height:14),
              TextField(keyboardType:TextInputType.number,
                decoration:InputDecoration(labelText:close?'Tiền mặt thực đếm':'Tiền mặt đầu ca',suffixText:'đ'),
                onChanged:(v)=>update(()=>amount=RegExp(r'^[0-9]{1,13}$').hasMatch(v.trim()) ? int.tryParse(v.trim()) : null)),
              if (amount!=null) Text(close?'Chênh lệch  ${fmtMoney(amount!-expected)}':fmtMoney(amount)),
            ]),
          actions: [
            TextButton(onPressed:()=>Navigator.pop(d),child:const Text('Hủy')),
            FilledButton(onPressed:amount==null?null:()=>Navigator.pop(d,true),child:Text(close?'Chốt ca':'Mở ca')),
          ],
        )),
      );
      if (confirmed!=true || !mounted) return;
      if (close) {
        await api.post('/shifts/${current["id"]}/close',{'closingCash':amount,'expectedCash':expected});
      } else {
        await api.post('/shifts/open',{'openingCash':amount});
      }
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(close?'Đã chốt ca':'Đã mở ca')));
    } catch(e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(apiErrorMessage(e))));
    } finally {
      _shiftBusy=false;
    }
  }

  Future<void> _operations() async {
    final api = ref.read(apiClientProvider);
    try {
      final data = asMap((await api.get('/operations')).data);
      if (!mounted) return;
      final sessions = unwrapList(data['devices']).map(asMap).toList();
      final audit = unwrapList(data['audit']).map(asMap);
      final id = await showDialog<String>(
        context: context,
        builder: (dialog) => AlertDialog(
          title: const Text('Quản lý quán'),
          scrollable: true,
          content: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Đã thu hôm nay  ${fmtMoney(data["sales"])}',
                  style: const TextStyle(fontWeight: FontWeight.bold)),
              Text('Hôm qua  ${fmtMoney(data["previous"])}'),
              Text('Giảm giá  ${fmtMoney(data["discount"])}'),
              for (final section in const {'staff':'Theo người thu', 'items':'Món bán chạy', 'hours':'Số đơn theo giờ'}.entries)
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  title: Text(section.value),
                  children: [
                    for (final row in unwrapList(data[section.key]))
                      ListTile(contentPadding: EdgeInsets.zero,
                        title: Text('${row[0]}'),
                        subtitle: Text(section.key == 'staff' ? fmtMoney(row[1]) : fmtNum(row[1]))),
                  ],
                ),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: Text('Thiết bị (${sessions.length})'),
                children: [
                  for (final s in sessions)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('${s["name"]} · ${s["device"]}'),
                      subtitle: Text('${s["online"] == true ? "Đang kết nối" : "Ngoại tuyến"}\n${dateTimeFmt.format(DateTime.fromMillisecondsSinceEpoch(s["issuedAt"]))}'),
                      trailing: s['current'] == true ? const Icon(Icons.check_circle_outline)
                        : IconButton(icon: const Icon(Icons.logout), tooltip: 'Đăng xuất máy này',
                            onPressed: () => Navigator.pop(dialog, s['id'])),
                    ),
                ],
              ),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text('Nhật ký gần đây'),
                children: [
                  for (final a in audit.take(30))
                    ListTile(contentPadding: EdgeInsets.zero,
                      title: Text('${a["actor"]} · ${a["ref"] ?? a["resource"]}'),
                      subtitle: Text('${a["action"]} · ${dateTimeFmt.format(DateTime.parse(a["at"]).toLocal())}\n${a["items"] ?? ""} ${a["total"] == null ? "" : fmtMoney(a["total"])}')),
                ],
              ),
            ],
          ),
          actions: [TextButton(onPressed: () => Navigator.pop(dialog), child: const Text('Đóng'))],
        ),
      );
      if (id == null || !mounted) return;
      final selected = sessions.firstWhere((s) => s['id'] == id);
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (d) => AlertDialog(
          title: const Text('Đăng xuất từ xa?'),
          content: Text('${selected["name"]} · ${selected["device"]} sẽ cần đăng nhập lại.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d), child: const Text('Hủy')),
            FilledButton(onPressed: () => Navigator.pop(d,true), child: const Text('Đăng xuất')),
          ],
        ),
      );
      if (confirmed != true || !mounted) return;
      await api.post('/operations/revoke', {'id':id});
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Đã thu hồi phiên đăng nhập.')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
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
    final liveMoney = ref.watch(liveMoneyProvider);
    final takeaways = ref.watch(takeawayOrdersProvider);
    final isManagerOrOwner = auth.user?.isManagerOrOwner ?? false;

    final fallbackRevenue =
        _todayOrders.fold<int>(0, (sum, o) => sum + o.paid);
    final fallbackCash = _todayOrders
        .where((o) => o.effectivePaymentMethod == 'CASH')
        .fold<int>(0, (sum, o) => sum + o.paid);
    final fallbackQr = _todayOrders
        .where((o) => o.effectivePaymentMethod == 'VIETQR')
        .fold<int>(0, (sum, o) => sum + o.paid);

    final useLive = liveMoney.isLiveSynced || liveMoney.todayRevenue > 0;
    final todayRevenue = useLive ? liveMoney.todayRevenue : fallbackRevenue;
    final cashRevenue = useLive ? liveMoney.cashTotal : fallbackCash;
    final qrRevenue = useLive ? liveMoney.vietqrTotal : fallbackQr;
    final otherRevenue = useLive
        ? liveMoney.cardTotal
        : (fallbackRevenue - fallbackCash - fallbackQr);
    final ordersCount =
        useLive ? liveMoney.ordersCount : _todayOrders.length;
    final activeTakeawayCount = takeaways.orders.isNotEmpty
        ? takeaways.orders.length
        : liveMoney.activeTakeawayCount;

    final cashRatio = todayRevenue > 0
        ? (cashRevenue / todayRevenue).clamp(0.0, 1.0).toDouble()
        : 0.5;
    final qrRatio = todayRevenue > 0
        ? (qrRevenue / todayRevenue).clamp(0.0, 1.0).toDouble()
        : 0.5;

    final activeTables = tables.tables.where((t) => t.isOccupied).toList();
    final updatedTime = liveMoney.updatedAt != null
        ? '${liveMoney.updatedAt!.hour.toString().padLeft(2, '0')}:${liveMoney.updatedAt!.minute.toString().padLeft(2, '0')}'
        : null;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
        children: [
          // Header banner QUÁN THỊT — SINCE 2020 với Logo chính thức & Live Sync
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  cs.primary,
                  const Color(0xFF8E1418),
                ],
              ),
              borderRadius: BorderRadius.circular(18),
              boxShadow: [
                BoxShadow(
                  color: cs.primary.withOpacity(0.28),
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
                    Container(
                      width: 46,
                      height: 46,
                      padding: const EdgeInsets.all(4),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(12),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withOpacity(0.16),
                            blurRadius: 6,
                            offset: const Offset(0, 2),
                          ),
                        ],
                      ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: Image.asset(
                          'assets/images/logo.jpg',
                          fit: BoxFit.contain,
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            store?.name ?? 'QUÁN THỊT — SINCE 2020',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 16,
                              fontWeight: FontWeight.bold,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 2),
                          Row(
                            children: [
                              _PulsingLiveDot(
                                active: liveMoney.isLiveSynced ||
                                    !settings.standaloneMode,
                              ),
                              const SizedBox(width: 6),
                              Flexible(
                                child: Text(
                                  liveMoney.isLiveSynced
                                      ? 'Đồng bộ trực tiếp${updatedTime != null ? ' • $updatedTime' : ''}'
                                      : (settings.standaloneMode
                                          ? 'Offline SQLite${updatedTime != null ? ' • $updatedTime' : ''}'
                                          : 'Trực tuyến${updatedTime != null ? ' • $updatedTime' : ''}'),
                                  style: const TextStyle(
                                    color: Colors.white70,
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w500,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                        ],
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
                  'Đã thu hôm nay',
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
                    if (_loading || liveMoney.loading)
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
                Wrap(
                  spacing: 14,
                  runSpacing: 6,
                  children: [
                    _bannerStat(
                      Icons.receipt_long,
                      '$ordersCount đơn',
                    ),
                    _bannerStat(
                      Icons.table_restaurant,
                      '${tables.occupiedCount}/${tables.tables.length} bàn',
                    ),
                    _bannerStat(
                      Icons.takeout_dining,
                      '$activeTakeawayCount mang về',
                    ),
                    if (isManagerOrOwner)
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

          if (isManagerOrOwner && !settings.standaloneMode)
            OutlinedButton.icon(onPressed: _shift,icon: const Icon(Icons.point_of_sale),label: const Text('Mở ca và đối chiếu tiền mặt')),
          if (auth.user?.isOwner == true && !settings.standaloneMode)
            Padding(
              padding: const EdgeInsets.only(bottom:12),
              child: OutlinedButton.icon(
                icon: const Icon(Icons.admin_panel_settings_outlined),
                onPressed: _operations,
                label: const Text('Báo cáo, thiết bị và nhật ký'),
              ),
            ),
          // 4 chỉ số dòng tiền trực tiếp đồng bộ (hiển thị cho cả Chủ quán, Quản lý & Nhân viên)
          Row(
            children: [
              const _PulsingLiveDot(active: true),
              const SizedBox(width: 6),
              const Expanded(
                child: Text(
                  'Dòng tiền trực tiếp hôm nay',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
                ),
              ),
              TextButton.icon(
                onPressed: () =>
                    ref.read(liveMoneyProvider.notifier).refresh(),
                icon: const Icon(Icons.sync, size: 16),
                label: const Text('Cập nhật', style: TextStyle(fontSize: 12)),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            childAspectRatio: 1.85,
            children: [
              _kpiCard(
                context,
                title: 'Tổng thu hôm nay',
                value: fmtMoney(todayRevenue),
                icon: Icons.payments_outlined,
                color: cs.primary,
              ),
              _kpiCard(
                context,
                title: 'Tiền mặt',
                value: fmtMoney(cashRevenue),
                icon: Icons.account_balance_wallet_outlined,
                color: Colors.green.shade700,
              ),
              _kpiCard(
                context,
                title: 'VietQR / Chuyển khoản',
                value: fmtMoney(qrRevenue),
                icon: Icons.qr_code_2_rounded,
                color: Colors.indigo.shade700,
              ),
              _kpiCard(
                context,
                title: 'Đơn mang về',
                value: '$activeTakeawayCount đơn chờ',
                icon: Icons.takeout_dining_outlined,
                color: Colors.deepOrange.shade700,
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
                      const Expanded(
                        child: Text(
                          'Phân bổ Tiền mặt vs VietQR',
                          style: TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 15,
                          ),
                        ),
                      ),
                      Text(
                        settings.speakerEnabled
                            ? 'Loa: Bật'
                            : 'Loa: Tắt',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: settings.speakerEnabled
                              ? Colors.amber.shade900
                              : Colors.grey.shade600,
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

          // Lối tắt nghiệp vụ (gồm nút + Đặt Mang về nổi bật)
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Thao tác nhanh',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                ),
              ),
              FilledButton.icon(
                onPressed: () {
                  ref.read(posCartProvider.notifier).startNewTakeaway();
                  ref.read(homeTabIndexProvider.notifier).state = 2;
                },
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                icon: const Icon(Icons.takeout_dining_rounded, size: 18),
                label: const Text('+ Đặt Mang về'),
              ),
            ],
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
                icon: Icons.takeout_dining_rounded,
                label: '+ Đặt Mang về',
                color: cs.primary,
                badge: activeTakeawayCount > 0 ? '$activeTakeawayCount' : null,
                onTap: () {
                  ref.read(posCartProvider.notifier).startNewTakeaway();
                  ref.read(homeTabIndexProvider.notifier).state = 2;
                },
              ),
              _quickTile(
                context,
                icon: Icons.table_restaurant_rounded,
                label: 'Sơ đồ bàn',
                color: Colors.orange.shade800,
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
              if (isManagerOrOwner)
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
              if (isManagerOrOwner)
                _quickTile(
                  context,
                  icon: Icons.bar_chart_rounded,
                  label: 'Báo cáo',
                  color: Colors.purple.shade700,
                  onTap: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => const _ReportsStandaloneWrapper(),
                      ),
                    );
                  },
                ),
              if (isManagerOrOwner)
                _quickTile(
                  context,
                  icon: Icons.account_balance_wallet_rounded,
                  label: 'Thu chi & Lương',
                  color: Colors.green.shade700,
                  onTap: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => const FinancePayrollScreen(),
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

          // Đơn Mang về đang chờ
          if (takeaways.orders.isNotEmpty) ...[
            const SizedBox(height: 18),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  '🛍️ Đơn Mang về đang chờ (${takeaways.orders.length})',
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                TextButton(
                  onPressed: () {
                    ref.read(tablesProvider.notifier).selectArea('🛍️ Mang về');
                    ref.read(homeTabIndexProvider.notifier).state = 1;
                  },
                  child: const Text('Quản lý'),
                ),
              ],
            ),
            ...takeaways.orders.take(3).map(
                  (o) => Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: Colors.deepOrange.withOpacity(0.14),
                        child: Icon(
                          Icons.takeout_dining_rounded,
                          color: cs.primary,
                        ),
                      ),
                      title: Text(
                        '${o.takeawayCode ?? o.code}'
                        '${(o.recipientName ?? '').isNotEmpty ? ' • ${o.recipientName}' : ''}',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      subtitle: Text(
                        '${o.totalItemCount} món'
                        '${(o.recipientPhone ?? '').isNotEmpty ? ' • ${o.recipientPhone}' : ''}'
                        '${(o.packagingNote ?? '').isNotEmpty ? ' • ${o.packagingNote}' : ''}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: Text(
                        fmtMoney(o.total),
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: cs.primary,
                          fontSize: 14,
                        ),
                      ),
                      onTap: () {
                        ref
                            .read(tablesProvider.notifier)
                            .selectArea('🛍️ Mang về');
                        ref.read(homeTabIndexProvider.notifier).state = 1;
                      },
                    ),
                  ),
                ),
          ],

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
                          Icons.table_restaurant_rounded,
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
                              color: Colors.green.shade50,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              '🌿 ${t.area}',
                              style: TextStyle(
                                fontSize: 10,
                                color: Colors.green.shade900,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                      subtitle: Text(
                        '${t.totalItemCount} món • ${t.elapsedMinutes} phút',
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

class _PulsingLiveDot extends StatefulWidget {
  const _PulsingLiveDot({required this.active});
  final bool active;

  @override
  State<_PulsingLiveDot> createState() => _PulsingLiveDotState();
}

class _PulsingLiveDotState extends State<_PulsingLiveDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1100),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final baseColor =
        widget.active ? const Color(0xFF22C55E) : Colors.amber.shade400;
    return AnimatedBuilder(
      animation: _ctrl,
      builder: (_, __) {
        final glow = (0.25 + (_ctrl.value * 0.55)).clamp(0.0, 1.0).toDouble();
        return Container(
          width: 10,
          height: 10,
          decoration: BoxDecoration(
            color: baseColor,
            shape: BoxShape.circle,
            boxShadow: [
              BoxShadow(
                color: baseColor.withOpacity(glow),
                blurRadius: 6,
                spreadRadius: 2 * _ctrl.value,
              ),
            ],
          ),
        );
      },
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
