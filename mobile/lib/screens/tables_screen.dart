import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../core/vietqr_local.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';
import '../providers/notification_provider.dart';
import '../providers/pos_provider.dart';
import '../providers/tables_provider.dart';
import '../widgets/vietqr_payment_dialog.dart';

/// Sơ đồ Bàn / Phòng chuẩn F&B của Quan Thit:
/// - Lọc khu vực: Tất cả, Tầng 1, Tầng 2, Sân vườn, Phòng VIP
/// - Lưới 16 bàn hiển thị trống / đang phục vụ, số món, tạm tính, thời gian thực phòng VIP
/// - Đầy đủ thao tác: Gọi thêm món, Gửi bếp / In phiếu bếp, In tạm tính,
///   Chuyển bàn, Gộp bàn, Tách bàn / Chia bill, Thanh toán ngay (100% offline SQLite + sync online).
class TablesScreen extends ConsumerStatefulWidget {
  const TablesScreen({super.key});

  @override
  ConsumerState<TablesScreen> createState() => _TablesScreenState();
}

class _TablesScreenState extends ConsumerState<TablesScreen> {
  Timer? _liveTimer;

  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(tablesProvider.notifier).load());
    _liveTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) {
        ref.read(tablesProvider.notifier).refreshTick();
      }
    });
  }

  @override
  void dispose() {
    _liveTimer?.cancel();
    super.dispose();
  }

  void _openTableSheet(DiningTable table) {
    if (!table.isOccupied) {
      _showEmptyTableOptions(table);
      return;
    }
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (_) => _OccupiedTableSheet(tableId: table.id),
    );
  }

  void _showEmptyTableOptions(DiningTable table) {
    showModalBottomSheet<void>(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(
                    table.isTimedRoom
                        ? Icons.meeting_room_outlined
                        : Icons.table_restaurant_outlined,
                    color: Theme.of(context).colorScheme.primary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '${table.name} • ${table.area}',
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                  const Chip(
                    label: Text('Bàn trống', style: TextStyle(fontSize: 11)),
                    visualDensity: VisualDensity.compact,
                  ),
                ],
              ),
              if (table.isTimedRoom) ...[
                const SizedBox(height: 6),
                Text(
                  'Phòng tính giờ: ${fmtMoney(table.hourlyRate)}/giờ (làm tròn ${table.roundingMinutes} phút)',
                  style: TextStyle(
                    fontSize: 13,
                    color: Colors.deepOrange.shade800,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: () {
                  Navigator.of(ctx).pop();
                  ref.read(posCartProvider.notifier).loadFromTable(table);
                  ref.read(homeTabIndexProvider.notifier).state = 2; // POS
                  SystemNotificationService.instance.showTableAlert(
                    tableName: table.name,
                    areaName: table.area,
                    action: 'Mở bàn',
                    staffName: ref.read(authProvider).user?.name,
                  );
                },
                icon: const Icon(Icons.restaurant_menu),
                label: const Text('Mở bàn & Gọi món ngay'),
              ),
              if (table.isTimedRoom) ...[
                const SizedBox(height: 8),
                FilledButton.tonalIcon(
                  onPressed: () async {
                    Navigator.of(ctx).pop();
                    await ref
                        .read(tablesProvider.notifier)
                        .openTimedRoom(table.id);
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            'Đã bắt đầu tính giờ ${table.name}',
                          ),
                        ),
                      );
                    }
                  },
                  icon: const Icon(Icons.timer_outlined),
                  label: const Text('Bắt đầu tính giờ phòng ngay'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _showCreateTableDialog() async {
    final nameCtrl = TextEditingController();
    final rateCtrl = TextEditingController(text: '150000');
    final areas = tableAreas.where((a) => a != 'Tất cả').toList();
    String selectedArea = areas.first;
    bool isTimedRoom = false;
    int rounding = 15;
    String? errText;

    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Row(
            children: [
              Icon(Icons.add_business_outlined),
              SizedBox(width: 8),
              Text(
                'Tạo bàn / phòng mới',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: nameCtrl,
                  autofocus: true,
                  decoration: const InputDecoration(
                    labelText: 'Tên bàn / phòng (VD: Bàn 17, VIP 04)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  value: selectedArea,
                  decoration: const InputDecoration(
                    labelText: 'Khu vực',
                    border: OutlineInputBorder(),
                  ),
                  items: areas
                      .map(
                        (a) => DropdownMenuItem<String>(
                          value: a,
                          child: Text(a),
                        ),
                      )
                      .toList(),
                  onChanged: (v) {
                    if (v == null) return;
                    setDlg(() {
                      selectedArea = v;
                      if (v == 'Phòng VIP') isTimedRoom = true;
                    });
                  },
                ),
                const SizedBox(height: 8),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Phòng tính giờ (VIP / Karaoke / Bi-a)'),
                  value: isTimedRoom,
                  onChanged: (v) => setDlg(() => isTimedRoom = v),
                ),
                if (isTimedRoom) ...[
                  TextField(
                    controller: rateCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Đơn giá theo giờ (VND)',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    children: [15, 30, 60].map((m) {
                      return ChoiceChip(
                        label: Text('Làm tròn ${m}p'),
                        selected: rounding == m,
                        onSelected: (_) => setDlg(() => rounding = m),
                      );
                    }).toList(),
                  ),
                ],
                if (errText != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    errText!,
                    style: TextStyle(
                      color: Theme.of(ctx).colorScheme.error,
                      fontSize: 12,
                    ),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: () async {
                final name = nameCtrl.text.trim();
                if (name.isEmpty) {
                  setDlg(() => errText = 'Vui lòng nhập tên bàn hoặc phòng');
                  return;
                }
                await ref.read(tablesProvider.notifier).createTable(
                      name: name,
                      area: selectedArea,
                      isTimedRoom: isTimedRoom,
                      hourlyRate: parseMoneyInput(rateCtrl.text),
                      roundingMinutes: rounding,
                    );
                if (ctx.mounted) Navigator.of(ctx).pop(true);
              },
              child: const Text('Tạo bàn'),
            ),
          ],
        ),
      ),
    );
    nameCtrl.dispose();
    rateCtrl.dispose();

    if (created == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: Colors.green,
          content: Text('Đã tạo bàn mới thành công!'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(tablesProvider);
    final cs = Theme.of(context).colorScheme;
    final filtered = state.filteredTables;

    return Column(
      children: [
        // Thanh tóm tắt trạng thái bàn + Tạo bàn mới
        Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
          child: Row(
            children: [
              _statusPill(
                color: cs.primary,
                text: 'Đang ngồi: ${state.occupiedCount}',
              ),
              const SizedBox(width: 6),
              _statusPill(
                color: Colors.grey.shade600,
                text:
                    'Trống: ${state.tables.length - state.occupiedCount}',
              ),
              const Spacer(),
              Text(
                fmtMoney(state.totalProvisionalRevenue),
                style: TextStyle(
                  fontWeight: FontWeight.bold,
                  color: cs.primary,
                  fontSize: 13,
                ),
              ),
              const SizedBox(width: 6),
              IconButton.filledTonal(
                tooltip: 'Tạo bàn mới',
                visualDensity: VisualDensity.compact,
                onPressed: _showCreateTableDialog,
                icon: const Icon(Icons.add, size: 18),
              ),
            ],
          ),
        ),

        // Lọc khu vực
        SizedBox(
          height: 44,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            itemCount: tableAreas.length,
            separatorBuilder: (_, __) => const SizedBox(width: 8),
            itemBuilder: (_, i) {
              final area = tableAreas[i];
              final selected = state.selectedArea == area;
              final occInArea = area == 'Tất cả'
                  ? state.occupiedCount
                  : state.tables
                      .where((t) => t.area == area && t.isOccupied)
                      .length;
              return FilterChip(
                selected: selected,
                label: Text(
                  occInArea > 0 ? '$area ($occInArea)' : area,
                  style: TextStyle(
                    fontWeight:
                        selected ? FontWeight.bold : FontWeight.normal,
                  ),
                ),
                onSelected: (_) =>
                    ref.read(tablesProvider.notifier).selectArea(area),
              );
            },
          ),
        ),

        // Lưới 16 bàn / phòng
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => ref.read(tablesProvider.notifier).load(),
            child: state.loading && filtered.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : GridView.builder(
                    padding: const EdgeInsets.all(12),
                    gridDelegate:
                        const SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: 2,
                      mainAxisSpacing: 10,
                      crossAxisSpacing: 10,
                      childAspectRatio: 1.15,
                    ),
                    itemCount: filtered.length,
                    itemBuilder: (_, i) {
                      final table = filtered[i];
                      return _TableCard(
                        table: table,
                        onTap: () => _openTableSheet(table),
                      );
                    },
                  ),
          ),
        ),
      ],
    );
  }

  Widget _statusPill({required Color color, required String text}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withOpacity(0.12),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          ),
          const SizedBox(width: 6),
          Text(
            text,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: color,
            ),
          ),
        ],
      ),
    );
  }
}

class _TableCard extends StatelessWidget {
  const _TableCard({required this.table, required this.onTap});
  final DiningTable table;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final occ = table.isOccupied;
    final accent = table.isTimedRoom ? Colors.deepPurple.shade600 : cs.primary;

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        decoration: BoxDecoration(
          color: occ ? accent.withOpacity(0.08) : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: occ ? accent : Colors.grey.shade300,
            width: occ ? 1.8 : 1,
          ),
        ),
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  table.isTimedRoom
                      ? Icons.meeting_room_rounded
                      : Icons.table_restaurant_rounded,
                  size: 20,
                  color: occ ? accent : Colors.grey.shade500,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    table.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 15,
                      color: occ ? accent : Colors.grey.shade800,
                    ),
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: occ ? accent : Colors.grey.shade200,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    occ ? 'Đang ngồi' : 'Trống',
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w700,
                      color: occ ? Colors.white : Colors.grey.shade700,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              table.area,
              style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
            ),
            const Spacer(),
            if (occ) ...[
              Row(
                children: [
                  Icon(Icons.restaurant, size: 13, color: cs.onSurfaceVariant),
                  const SizedBox(width: 4),
                  Text(
                    '${table.totalItemCount} món',
                    style: const TextStyle(fontSize: 12),
                  ),
                  const Spacer(),
                  Icon(
                    Icons.timer_outlined,
                    size: 13,
                    color: table.isTimedRoom
                        ? Colors.deepPurple
                        : cs.onSurfaceVariant,
                  ),
                  const SizedBox(width: 3),
                  Text(
                    '${table.elapsedMinutes}p',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: table.isTimedRoom
                          ? Colors.deepPurple
                          : cs.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      fmtMoney(table.provisionalTotal),
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                        color: accent,
                      ),
                    ),
                  ),
                  if (table.unsentKitchenCount > 0)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 5,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.amber.shade100,
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        'Bếp +${table.unsentKitchenCount}',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.bold,
                          color: Colors.amber.shade900,
                        ),
                      ),
                    ),
                ],
              ),
            ] else ...[
              Text(
                table.isTimedRoom
                    ? '${fmtNum(table.hourlyRate)}đ/giờ • ${table.roundingMinutes}p'
                    : 'Chạm để mở bàn gọi món',
                style: TextStyle(
                  fontSize: 12,
                  color: table.isTimedRoom
                      ? Colors.deepPurple.shade600
                      : Colors.grey.shade500,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Bottom Sheet chi tiết & đầy đủ nghiệp vụ cho bàn đang phục vụ.
class _OccupiedTableSheet extends ConsumerStatefulWidget {
  const _OccupiedTableSheet({required this.tableId});
  final String tableId;

  @override
  ConsumerState<_OccupiedTableSheet> createState() =>
      _OccupiedTableSheetState();
}

class _OccupiedTableSheetState extends ConsumerState<_OccupiedTableSheet> {
  bool _busy = false;

  Future<void> _sendToKitchen(DiningTable table) async {
    setState(() => _busy = true);
    final sentItems =
        await ref.read(tablesProvider.notifier).sendToKitchen(table.id);
    if (sentItems.isNotEmpty) {
      await SystemNotificationService.instance.showOrderAlert(
        orderCode: table.name,
        total: table.provisionalTotal,
        tableName: table.name,
        staffName: ref.read(authProvider).user?.name,
      );
    }
    final settings = ref.read(settingsProvider);
    bool printed = false;
    if (settings.printerMac != null && sentItems.isNotEmpty) {
      printed = await ref.read(printerServiceProvider).printKitchenTicket(
            table: table,
            items: sentItems,
            paper80: settings.paper80,
            macAddress: settings.printerMac,
          );
    }
    if (!mounted) return;
    setState(() => _busy = false);
    if (printed) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Đã in phiếu bếp cho ${table.name}')),
      );
    } else {
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Phiếu bếp • ${table.name}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Khu vực: ${table.area} • ${fmtDate(DateTime.now())}',
                  style: const TextStyle(fontSize: 12),
                ),
                const Divider(),
                ...sentItems.map(
                  (it) => Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                it.product.name,
                                style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),
                            Text(
                              'x${it.qty}',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 15,
                              ),
                            ),
                          ],
                        ),
                        if (it.modifiers.isNotEmpty)
                          Text(
                            '  + ${it.modifiers.map((m) => m.name).join(', ')}',
                            style: const TextStyle(fontSize: 12),
                          ),
                        if (it.note.isNotEmpty)
                          Text(
                            '  * Ghi chú: ${it.note}',
                            style: const TextStyle(
                              fontSize: 12,
                              fontStyle: FontStyle.italic,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Đã gửi bếp'),
            ),
          ],
        ),
      );
    }
  }

  Future<void> _printProvisional(DiningTable table) async {
    final settings = ref.read(settingsProvider);
    bool printed = false;
    if (settings.printerMac != null) {
      printed = await ref.read(printerServiceProvider).printProvisionalBill(
            table: table,
            store: ref.read(currentStoreProvider),
            paper80: settings.paper80,
            macAddress: settings.printerMac,
          );
    }
    if (!mounted) return;
    if (printed) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Đã in phiếu tạm tính ${table.name}')),
      );
      return;
    }

    final now = DateTime.now();
    final allItems = table.buildAllOrderItems(now);
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Phiếu tạm tính • ${table.name}'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '${ref.read(currentStoreProvider)?.name ?? 'Quan Thit'} • ${table.area}',
                style: const TextStyle(fontSize: 12),
              ),
              Text(
                'Giờ in: ${fmtDate(now)}',
                style: const TextStyle(fontSize: 12),
              ),
              const Divider(),
              ...allItems.map(
                (it) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${it.productName} x${it.qty}',
                          style: const TextStyle(fontSize: 13),
                        ),
                      ),
                      Text(
                        fmtMoney(it.total),
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
              ),
              const Divider(),
              if (table.discount > 0)
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Giảm giá:'),
                    Text('-${fmtMoney(table.discount)}'),
                  ],
                ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'TẠM TÍNH:',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
                  ),
                  Text(
                    fmtMoney(table.provisionalTotalAt(now)),
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                      color: Theme.of(context).colorScheme.primary,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Đóng'),
          ),
        ],
      ),
    );
  }

  Future<void> _transferTable(DiningTable table) async {
    final emptyTables = ref
        .read(tablesProvider)
        .tables
        .where((t) => !t.isOccupied && t.id != table.id)
        .toList();
    if (emptyTables.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Không còn bàn trống để chuyển')),
      );
      return;
    }

    final target = await showDialog<DiningTable>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: Text('Chuyển ${table.name} sang bàn nào?'),
        children: emptyTables
            .map(
              (t) => SimpleDialogOption(
                onPressed: () => Navigator.of(ctx).pop(t),
                child: ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.swap_horiz),
                  title: Text(t.name),
                  subtitle: Text(t.area),
                ),
              ),
            )
            .toList(),
      ),
    );
    if (target == null) return;
    final ok = await ref
        .read(tablesProvider.notifier)
        .transferTable(table.id, target.id);
    if (ok && mounted) {
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Đã chuyển ${table.name} → ${target.name}')),
      );
    }
  }

  Future<void> _mergeTable(DiningTable table) async {
    final occupiedOthers = ref
        .read(tablesProvider)
        .tables
        .where((t) => t.isOccupied && t.id != table.id)
        .toList();
    if (occupiedOthers.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Cần ít nhất 2 bàn đang phục vụ để gộp')),
      );
      return;
    }

    final target = await showDialog<DiningTable>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: Text('Gộp ${table.name} vào bàn nào?'),
        children: occupiedOthers
            .map(
              (t) => SimpleDialogOption(
                onPressed: () => Navigator.of(ctx).pop(t),
                child: ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.merge_type),
                  title: Text('${t.name} (${t.area})'),
                  subtitle: Text(
                    '${t.totalItemCount} món • ${fmtMoney(t.provisionalTotal)}',
                  ),
                ),
              ),
            )
            .toList(),
      ),
    );
    if (target == null) return;
    final ok =
        await ref.read(tablesProvider.notifier).mergeTables(table.id, target.id);
    if (ok && mounted) {
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Đã gộp ${table.name} vào ${target.name}')),
      );
    }
  }

  Future<void> _splitTableOrBill(DiningTable table) async {
    if (table.items.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Chưa có món nào để tách')),
      );
      return;
    }

    final splitQty = <String, int>{
      for (final it in table.items) it.lineId: 0,
    };
    final otherTables = ref
        .read(tablesProvider)
        .tables
        .where((t) => t.id != table.id)
        .toList();
    String? targetId = otherTables.isNotEmpty ? otherTables.first.id : null;
    bool directCheckoutSplit = false;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final selectedCount =
              splitQty.values.fold<int>(0, (s, v) => s + v);
          return AlertDialog(
            title: Text('Tách bàn / Chia bill • ${table.name}'),
            content: SizedBox(
              width: double.maxFinite,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SegmentedButton<bool>(
                      segments: const [
                        ButtonSegment(
                          value: false,
                          label: Text('Tách sang bàn'),
                        ),
                        ButtonSegment(
                          value: true,
                          label: Text('Chia bill TT'),
                        ),
                      ],
                      selected: {directCheckoutSplit},
                      onSelectionChanged: (v) =>
                          setDlg(() => directCheckoutSplit = v.first),
                    ),
                    if (!directCheckoutSplit && otherTables.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      DropdownButtonFormField<String>(
                        value: targetId,
                        isDense: true,
                        decoration: const InputDecoration(
                          labelText: 'Bàn nhận món tách',
                          border: OutlineInputBorder(),
                        ),
                        items: otherTables
                            .map(
                              (t) => DropdownMenuItem(
                                value: t.id,
                                child: Text('${t.name} (${t.area})'),
                              ),
                            )
                            .toList(),
                        onChanged: (v) => setDlg(() => targetId = v),
                      ),
                    ],
                    const SizedBox(height: 10),
                    const Text(
                      'Chọn số lượng món cần tách:',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 6),
                    ...table.items.map((it) {
                      final cur = splitQty[it.lineId] ?? 0;
                      return Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${it.product.name} (có ${it.qty})',
                              style: const TextStyle(fontSize: 13),
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.remove_circle_outline),
                            onPressed: cur > 0
                                ? () => setDlg(() => splitQty[it.lineId] = cur - 1)
                                : null,
                          ),
                          Text(
                            '$cur',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          IconButton(
                            icon: const Icon(Icons.add_circle_outline),
                            onPressed: cur < it.qty
                                ? () => setDlg(() => splitQty[it.lineId] = cur + 1)
                                : null,
                          ),
                        ],
                      );
                    }),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(false),
                child: const Text('Hủy'),
              ),
              FilledButton(
                onPressed: selectedCount > 0
                    ? () => Navigator.of(ctx).pop(true)
                    : null,
                child: Text(
                  directCheckoutSplit
                      ? 'Thanh toán phần tách ($selectedCount)'
                      : 'Tách món ($selectedCount)',
                ),
              ),
            ],
          );
        },
      ),
    );

    if (confirmed != true) return;
    final moved = await ref.read(tablesProvider.notifier).splitTable(
          sourceTableId: table.id,
          targetTableId: directCheckoutSplit ? null : targetId,
          splitQuantities: splitQty,
        );
    if (!mounted || moved.isEmpty) return;

    if (directCheckoutSplit) {
      final now = DateTime.now();
      final splitItems = moved.map((e) => e.toOrderItem(now)).toList();
      final splitTotal = splitItems.fold<int>(0, (s, e) => s + e.total);
      await _runPaymentFlow(
        table: table,
        items: splitItems,
        subtotal: splitTotal,
        discount: 0,
        total: splitTotal,
        clearTableAfterPay: false,
        titleOverride: 'Thanh toán chia bill • ${table.name}',
      );
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Đã tách bàn thành công')),
      );
    }
  }

  Future<void> _checkoutTableNow(DiningTable table) async {
    final now = DateTime.now();
    final items = table.buildAllOrderItems(now);
    final subtotal = items.fold<int>(0, (s, e) => s + e.total);
    final total = table.provisionalTotalAt(now);
    await _runPaymentFlow(
      table: table,
      items: items,
      subtotal: subtotal,
      discount: table.discount,
      total: total,
      clearTableAfterPay: true,
    );
  }

  Future<void> _runPaymentFlow({
    required DiningTable table,
    required List<OrderItem> items,
    required int subtotal,
    required int discount,
    required int total,
    required bool clearTableAfterPay,
    String? titleOverride,
  }) async {
    String method = 'CASH';
    final paidCtrl = TextEditingController(text: '$total');

    final proceed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final paid = parseMoneyInput(paidCtrl.text);
          final change = paid - total;
          return AlertDialog(
            title: Text(titleOverride ?? 'Thanh toán • ${table.name}'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Tổng thanh toán: ${fmtMoney(total)}',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                      color: Theme.of(context).colorScheme.primary,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      ChoiceChip(
                        label: const Text('Tiền mặt'),
                        selected: method == 'CASH',
                        onSelected: (_) => setDlg(() => method = 'CASH'),
                      ),
                      ChoiceChip(
                        label: const Text('VietQR'),
                        selected: method == 'VIETQR',
                        onSelected: (_) => setDlg(() => method = 'VIETQR'),
                      ),
                      ChoiceChip(
                        label: const Text('Thẻ'),
                        selected: method == 'CARD',
                        onSelected: (_) => setDlg(() => method = 'CARD'),
                      ),
                    ],
                  ),
                  if (method == 'CASH') ...[
                    const SizedBox(height: 12),
                    TextField(
                      controller: paidCtrl,
                      keyboardType: TextInputType.number,
                      onChanged: (_) => setDlg(() {}),
                      decoration: const InputDecoration(
                        labelText: 'Tiền khách đưa (VND)',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                    ),
                    if (change > 0) ...[
                      const SizedBox(height: 6),
                      Text(
                        'Tiền thừa: ${fmtMoney(change)}',
                        style: TextStyle(
                          color: Colors.green.shade700,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ],
                  ],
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
                child: Text(
                  method == 'VIETQR'
                      ? 'Mở mã VietQR'
                      : 'Xác nhận thanh toán',
                ),
              ),
            ],
          );
        },
      ),
    );
    paidCtrl.dispose();
    if (proceed != true || !mounted) return;

    setState(() => _busy = true);
    final clientId = const Uuid().v4();
    final storeId = ref.read(selectedStoreIdProvider);
    final settings = ref.read(settingsProvider);
    final suffix = DateTime.now().millisecondsSinceEpoch.toString();
    final orderCode = 'QT${suffix.substring(suffix.length - 6)}';
    final nowIso = DateTime.now().toIso8601String();

    final orderPayload = {
      'clientId': clientId,
      if (storeId != null) 'storeId': storeId,
      if (table.customer != null) 'customerId': table.customer!.id,
      if (table.customer != null) 'customerName': table.customer!.name,
      'code': orderCode,
      'tableName': table.name,
      'subtotal': subtotal,
      'discount': discount,
      'total': total,
      'paid': method == 'VIETQR' ? 0 : total,
      'debt': method == 'VIETQR' ? total : 0,
      'status': method == 'VIETQR' ? 'PENDING_PAYMENT' : 'PAID',
      'paymentMethod': method,
      'note': table.note,
      'createdAt': nowIso,
      'items': items.map((e) => e.toJson()).toList(),
    };

    Order createdOrder = Order.fromJson(orderPayload, offlinePending: true);
    bool isLocalOrder = true;

    if (!settings.standaloneMode) {
      try {
        final api = ref.read(apiClientProvider);
        final res = await api.post('/orders', orderPayload);
        createdOrder = Order.fromJson(asMap(res.data));
        isLocalOrder = false;
        if (method != 'VIETQR') {
          await api.post('/orders/${createdOrder.id}/pay', {
            'method': method,
            'amount': total,
          });
        }
      } catch (_) {
        await ref.read(localDbProvider).savePendingOrder(
              clientId: clientId,
              storeId: storeId,
              payload: orderPayload,
            );
        await ref.read(syncProvider.notifier).refreshPendingCount();
      }
    } else {
      await ref.read(localDbProvider).savePendingOrder(
            clientId: clientId,
            storeId: storeId,
            payload: orderPayload,
          );
      await ref.read(syncProvider.notifier).refreshPendingCount();
    }

    if (method == 'VIETQR') {
      final dynamicQr = buildLocalVietQr(
        orderCode: createdOrder.code,
        amount: total,
        bankBin: settings.bankBin,
        bankName: settings.bankName,
        accountNo: settings.accountNo,
        accountName: settings.accountName,
      );
      if (!mounted) return;
      setState(() => _busy = false);
      final paidOk = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) => VietQrPaymentDialog(
          order: createdOrder,
          dynamicQr: dynamicQr,
          isLocalOrder: isLocalOrder,
        ),
      );
      if (paidOk != true) return;
    } else {
      final methodLabel = method == 'CARD' ? 'Thẻ' : 'Tiền mặt';
      await ref.read(notificationProvider.notifier).notify(
            'Thanh toán thành công #${createdOrder.code}',
            '${table.name} • ${fmtMoney(total)} • $methodLabel',
            type: 'payment',
          );
      await SystemNotificationService.instance.showPaymentAlert(
        amount: total,
        orderCode: createdOrder.code,
        tableName: table.name,
        method: methodLabel,
      );
      if (settings.autoPrint && settings.printerMac != null) {
        await ref.read(printerServiceProvider).printReceipt(
              order: createdOrder,
              store: ref.read(currentStoreProvider),
              paper80: settings.paper80,
              macAddress: settings.printerMac,
            );
      }
    }

    // Tự động xuất HĐĐT nếu đã bật autoIssue trong NĐ70
    if (ref.read(einvoiceProvider).config.autoIssue) {
      await ref.read(einvoiceProvider.notifier).issueForOrder(createdOrder);
    }

    if (clearTableAfterPay) {
      await ref.read(tablesProvider.notifier).clearTable(table.id);
    }

    if (mounted) {
      setState(() => _busy = false);
      if (clearTableAfterPay) {
        Navigator.of(context).pop();
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          content: Text(
            'Đã thanh toán ${table.name} (${fmtMoney(total)})',
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final table = ref.watch(tablesProvider).findById(widget.tableId);
    if (table == null) {
      return const SizedBox(
        height: 200,
        child: Center(child: Text('Không tìm thấy bàn')),
      );
    }

    final cs = Theme.of(context).colorScheme;
    final now = DateTime.now();
    final elapsed = table.elapsedMinutesAt(now);
    final roomFee = table.roomFeeAt(now);
    final total = table.provisionalTotalAt(now);

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      maxChildSize: 0.95,
      builder: (_, scrollCtrl) => Column(
        children: [
          const SizedBox(height: 8),
          Container(
            width: 38,
            height: 4,
            decoration: BoxDecoration(
              color: cs.outlineVariant,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: Row(
              children: [
                CircleAvatar(
                  backgroundColor: cs.primary.withOpacity(0.14),
                  child: Icon(
                    table.isTimedRoom
                        ? Icons.meeting_room_rounded
                        : Icons.table_restaurant_rounded,
                    color: cs.primary,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${table.name} • ${table.area}',
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      Text(
                        '${table.totalItemCount} món • Đã ngồi $elapsed phút'
                        '${table.customer != null ? ' • ${table.customer!.name}' : ''}',
                        style: TextStyle(
                          fontSize: 12,
                          color: cs.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
                Text(
                  fmtMoney(total),
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                    color: cs.primary,
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: ListView(
              controller: scrollCtrl,
              padding: const EdgeInsets.all(14),
              children: [
                // Khối tính giờ cho Phòng VIP
                if (table.isTimedRoom) ...[
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Colors.deepPurple.shade50,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: Colors.deepPurple.shade200),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const Icon(
                              Icons.timer_rounded,
                              color: Colors.deepPurple,
                              size: 18,
                            ),
                            const SizedBox(width: 6),
                            Text(
                              'Phòng VIP tính giờ: $elapsed phút (làm tròn ${computeRoundedMinutes(elapsed, table.roundingMinutes)}p)',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                color: Colors.deepPurple,
                                fontSize: 13,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'Đơn giá: ${fmtMoney(table.hourlyRate)}/giờ',
                              style: const TextStyle(fontSize: 12),
                            ),
                            Text(
                              'Tiền giờ: ${fmtMoney(roomFee)}',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                color: Colors.deepPurple,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 6,
                          children: [15, 30, 60].map((m) {
                            final sel = table.roundingMinutes == m;
                            return ChoiceChip(
                              label: Text('Làm tròn ${m}p'),
                              selected: sel,
                              visualDensity: VisualDensity.compact,
                              onSelected: (_) => ref
                                  .read(tablesProvider.notifier)
                                  .updateTimedRounding(table.id, m),
                            );
                          }).toList(),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                ],

                // Danh sách món đã gọi
                const Text(
                  'Danh sách món tại bàn',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                ),
                const SizedBox(height: 6),
                if (table.items.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 16),
                    child: Center(
                      child: Text('Chưa gọi món ăn / đồ uống'),
                    ),
                  )
                else
                  ...table.items.map(
                    (it) => Card(
                      margin: const EdgeInsets.only(bottom: 8),
                      child: ListTile(
                        dense: true,
                        title: Row(
                          children: [
                            Expanded(
                              child: Text(
                                '${it.product.name} x${it.qty}',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            Icon(
                              it.sentToKitchen
                                  ? Icons.check_circle
                                  : Icons.schedule,
                              size: 15,
                              color: it.sentToKitchen
                                  ? Colors.green
                                  : Colors.orange,
                            ),
                          ],
                        ),
                        subtitle: (it.modifiers.isNotEmpty || it.note.isNotEmpty)
                            ? Text(
                                [
                                  ...it.modifiers.map((m) => m.displayLabel),
                                  if (it.note.isNotEmpty) 'Ghi chú: ${it.note}',
                                ].join(' • '),
                                style: const TextStyle(fontSize: 12),
                              )
                            : Text(
                                it.sentToKitchen
                                    ? 'Đã gửi bếp'
                                    : 'Chưa gửi bếp',
                                style: const TextStyle(fontSize: 11),
                              ),
                        trailing: Text(
                          fmtMoney(it.lineTotalAt(now)),
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                    ),
                  ),

                const SizedBox(height: 12),
                // Nhóm thao tác bàn F&B
                const Text(
                  'Nghiệp vụ bàn',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    FilledButton.tonalIcon(
                      onPressed: _busy
                          ? null
                          : () {
                              Navigator.of(context).pop();
                              ref
                                  .read(posCartProvider.notifier)
                                  .loadFromTable(table);
                              ref.read(homeTabIndexProvider.notifier).state = 2;
                            },
                      icon: const Icon(Icons.add_shopping_cart, size: 18),
                      label: const Text('Gọi thêm món'),
                    ),
                    FilledButton.tonalIcon(
                      onPressed: _busy ? null : () => _sendToKitchen(table),
                      icon: const Icon(Icons.soup_kitchen_outlined, size: 18),
                      label: const Text('Gửi bếp / In phiếu bếp'),
                    ),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _printProvisional(table),
                      icon: const Icon(Icons.receipt_outlined, size: 18),
                      label: const Text('In tạm tính'),
                    ),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _transferTable(table),
                      icon: const Icon(Icons.swap_horiz, size: 18),
                      label: const Text('Chuyển bàn'),
                    ),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _mergeTable(table),
                      icon: const Icon(Icons.merge_type, size: 18),
                      label: const Text('Gộp bàn'),
                    ),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _splitTableOrBill(table),
                      icon: const Icon(Icons.call_split, size: 18),
                      label: const Text('Tách bàn / Chia bill'),
                    ),
                  ],
                ),
              ],
            ),
          ),

          // Nút Thanh toán ngay
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: cs.outlineVariant)),
            ),
            child: SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: _busy ? null : () => _checkoutTableNow(table),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
                icon: _busy
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.payments_rounded),
                label: Text(
                  'Thanh toán ngay (${fmtMoney(total)})',
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
