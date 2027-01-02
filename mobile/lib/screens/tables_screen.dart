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
import '../providers/live_money_provider.dart';
import '../providers/notification_provider.dart';
import '../providers/pos_provider.dart';
import '../providers/tables_provider.dart';
import '../widgets/paid_bill_dialog.dart';
import '../widgets/vietqr_payment_dialog.dart';

/// Sơ đồ Bàn Ngoài sân & Đơn Mang về của Quan Thit:
/// - Chỉ 2 khu vực tinh gọn: 🌿 Ngoài sân (Bàn 01 → Bàn 15) & 🛍️ Mang về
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
    Future.microtask(() {
      ref.read(tablesProvider.notifier).load();
      ref.read(takeawayOrdersProvider.notifier).load();
    });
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
      _addDishes(table);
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

  Future<void> _addDishes(DiningTable table) async {
    final cart = ref.read(posCartProvider);
    if (cart.items.isNotEmpty && cart.activeTableId != table.id) {
      final replace = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Đang có món trong giỏ'),
          content: Text('Bỏ giỏ hiện tại để gọi món cho ${table.name}?'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Giữ giỏ')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Đổi bàn')),
          ],
        ),
      );
      if (replace != true || !mounted) return;
    }
    final current = ref.read(tablesProvider).findById(table.id);
    if (current == null) return;
    if (cart.activeTableId != table.id || cart.items.isEmpty) {
      ref.read(posCartProvider.notifier).loadFromTable(current);
    }
    ref.read(homeTabIndexProvider.notifier).state = 2;
  }


  Future<void> _showCreateTableDialog() async {
    final nextNum = ref.read(tablesProvider).tables.length + 1;
    final nameCtrl = TextEditingController(
      text: 'Bàn ${nextNum.toString().padLeft(2, '0')}',
    );
    String? errText;

    await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Row(
            children: [
              Icon(Icons.add_business_outlined),
              SizedBox(width: 8),
              Text(
                'Tạo bàn Ngoài sân mới',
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
                    labelText: 'Tên bàn (VD: Bàn 16, Bàn 17...)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.green.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.green.shade200),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.park_outlined,
                        size: 18,
                        color: Colors.green.shade800,
                      ),
                      const SizedBox(width: 8),
                      Text(
                        'Khu vực mặc định: 🌿 $outdoorAreaName',
                        style: TextStyle(
                          fontWeight: FontWeight.w600,
                          color: Colors.green.shade900,
                          fontSize: 13,
                        ),
                      ),
                    ],
                  ),
                ),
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
                  setDlg(() => errText = 'Vui lòng nhập tên bàn');
                  return;
                }
                setDlg(() => errText = null);
                try {
                  await ref.read(tablesProvider.notifier).createTable(
                        name: name,
                        area: outdoorAreaName,
                      );
                  if (ctx.mounted) Navigator.of(ctx).pop(true);
                } catch (e) {
                  setDlg(
                    () => errText = apiErrorMessage(e)
                        .replaceFirst(RegExp(r'^Exception:\s*'), ''),
                  );
                }
              },
              child: const Text('Tạo bàn'),
            ),
          ],
        ),
      ),
    );
    nameCtrl.dispose();

  }

  Future<void> _printTakeawayKitchen(Order order) async {
    final settings = ref.read(settingsProvider);
    bool printed = false;
    if (settings.printerMac != null) {
      printed = await ref.read(printerServiceProvider).printTakeawayKitchenTicket(
            order: order,
            paper80: settings.paper80,
            macAddress: settings.printerMac,
          );
    }
    if (!mounted) return;
    if (printed) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Đã in phiếu bếp ĐƠN MANG VỀ ${order.takeawayCode ?? order.code}',
          ),
        ),
      );
      return;
    }

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          '🛍️ Phiếu bếp • DON MANG VE (${order.takeawayCode ?? order.code})',
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if ((order.recipientName ?? '').isNotEmpty ||
                  (order.recipientPhone ?? '').isNotEmpty)
                Text(
                  'Người nhận: ${order.recipientName ?? 'Khách lẻ'}'
                  '${(order.recipientPhone ?? '').isNotEmpty ? ' • ${order.recipientPhone}' : ''}',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              if ((order.packagingNote ?? '').isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Đóng gói: ${order.packagingNote}',
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      color: Theme.of(ctx).colorScheme.primary,
                    ),
                  ),
                ),
              const Divider(),
              ...order.items.map(
                (it) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              it.productName,
                              style: const TextStyle(fontWeight: FontWeight.bold),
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
                      if ((it.itemNote ?? '').isNotEmpty)
                        Text(
                          '  * Ghi chú: ${it.itemNote}',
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

  Future<void> _checkoutTakeawayOrder(Order order) async {
    final due = order.total - order.paid;
    if (due < 0 || (due == 0 && order.paid > 0)) {
      await ref.read(takeawayOrdersProvider.notifier).load();
      return;
    }
    String method = 'CASH';
    int surchargeVal = order.surcharge;
    final surchargeCtrl = TextEditingController(text: initNumText(surchargeVal));
    final surchargeNoteCtrl = TextEditingController(text: order.surchargeNote ?? '');
    int calcFinalDue() {
      final base = due - order.surcharge;
      final t = base + surchargeVal;
      return t < 0 ? 0 : t;
    }

    final paidCtrl = TextEditingController(text: initNumText(calcFinalDue()));

    final proceed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final finalDue = calcFinalDue();
          final paid = parseMoneyInput(paidCtrl.text);
          final change = paid - finalDue;
          return AlertDialog(
            insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            title: Text(
              'Thanh toán Mang về • ${order.takeawayCode ?? order.code}',
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
            ),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (order.dailyPercent > 0)
                    Text('Khuyến mại ${order.dailyPercent}% · −${fmtMoney(order.discount)}'),
                  Row(
                    children: [
                      const Text(
                        '➕ Phụ thu:',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: TextField(
                          controller: surchargeCtrl,
                          keyboardType: TextInputType.number,
                          inputFormatters: const [
                            NoLeadingZeroNumberFormatter(),
                          ],
                          textAlign: TextAlign.right,
                          decoration: const InputDecoration(
                            hintText: '0',
                            suffixText: 'đ',
                            border: OutlineInputBorder(),
                            isDense: true,
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 8,
                            ),
                          ),
                          onChanged: (v) {
                            setDlg(() {
                              surchargeVal = parseMoneyInput(v);
                              paidCtrl.text = initNumText(calcFinalDue());
                            });
                          },
                        ),
                      ),
                      if (surchargeVal > 0)
                        IconButton(
                          icon: const Icon(Icons.close, size: 18),
                          visualDensity: VisualDensity.compact,
                          onPressed: () {
                            setDlg(() {
                              surchargeVal = 0;
                              surchargeCtrl.clear();
                              surchargeNoteCtrl.clear();
                              paidCtrl.text = initNumText(calcFinalDue());
                            });
                          },
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [5000, 10000, 20000, 50000]
                        .map(
                          (amt) => ActionChip(
                            label: Text('+${amt ~/ 1000}k'),
                            visualDensity: VisualDensity.compact,
                            onPressed: () {
                              setDlg(() {
                                surchargeVal += amt;
                                surchargeCtrl.text = '$surchargeVal';
                                paidCtrl.text = initNumText(calcFinalDue());
                              });
                            },
                          ),
                        )
                        .toList(),
                  ),
                  if (surchargeVal > 0) ...[
                    const SizedBox(height: 6),
                    TextField(
                      controller: surchargeNoteCtrl,
                      decoration: const InputDecoration(
                        hintText: 'Lý do phụ thu (VD: Mua thêm đồ, Đóng hộp, Ship...)',
                        border: OutlineInputBorder(),
                        isDense: true,
                        contentPadding: EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 8,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  Text(
                    'Tổng thanh toán: ${fmtMoney(finalDue)}',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                      color: Theme.of(context).colorScheme.primary,
                    ),
                  ),
                  if ((order.recipientName ?? '').isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text(
                      'Người nhận: ${order.recipientName}'
                      '${(order.recipientPhone ?? '').isNotEmpty ? ' • ${order.recipientPhone}' : ''}',
                      style: const TextStyle(fontSize: 12.5),
                    ),
                  ],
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
                      inputFormatters: const [NoLeadingZeroNumberFormatter()],
                      onChanged: (_) => setDlg(() {}),
                      decoration: const InputDecoration(
                        labelText: 'Tiền khách đưa (VND)',
                        hintText: '0',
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
                onPressed: (method == 'CASH' && change < 0) ||
                        (method == 'VIETQR' && finalDue <= 0)
                    ? null
                    : () => Navigator.of(ctx).pop(true),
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
    final surchargeNoteText = surchargeNoteCtrl.text.trim();
    surchargeCtrl.dispose();
    surchargeNoteCtrl.dispose();
    paidCtrl.dispose();
    if (proceed != true || !mounted) return;
    final finalDue = calcFinalDue();
    final finalOrderTotal = (order.subtotal - order.discount + surchargeVal)
        .clamp(0, 999999999)
        .toInt();

    final clientId = const Uuid().v4();
    final storeId = ref.read(selectedStoreIdProvider);
    final settings = ref.read(settingsProvider);
    final nowIso = DateTime.now().toIso8601String();
    final takeawayLabel = 'Mang về (${order.takeawayCode ?? order.code})';

    final orderPayload = {
      'clientId': clientId,
      if (storeId != null) 'storeId': storeId,
      if (order.customerId != null) 'customerId': order.customerId,
      if (order.customerName != null) 'customerName': order.customerName,
      'code': order.code,
      'orderType': 'TAKEAWAY',
      if (order.takeawayCode != null) 'takeawayCode': order.takeawayCode,
      if (order.recipientName != null) 'recipientName': order.recipientName,
      if (order.recipientPhone != null) 'recipientPhone': order.recipientPhone,
      if (order.packagingNote != null) 'packagingNote': order.packagingNote,
      'tableName': takeawayLabel,
      'subtotal': order.subtotal,
      'discount': order.discount,
      if (surchargeVal > 0) 'surcharge': surchargeVal,
      if (surchargeNoteText.isNotEmpty) 'surchargeNote': surchargeNoteText,
      'total': finalOrderTotal,
      'paid': method == 'VIETQR' ? 0 : finalOrderTotal,
      'debt': method == 'VIETQR' ? finalOrderTotal : 0,
      'status': method == 'VIETQR' ? 'PENDING_PAYMENT' : 'PAID',
      'paymentMethod': method,
      if (order.note != null) 'note': order.note,
      'createdAt': nowIso,
      'items': order.items.map((e) => e.toJson()).toList(),
    };

    Order paidOrder = Order.fromJson(orderPayload, offlinePending: true);
    bool isLocalOrder = true;
    VietQrResult? serverQr;

    if (!settings.standaloneMode) {
      try {
        final api = ref.read(apiClientProvider);
        paidOrder = order;
        if (order.id.startsWith('ta-')) {
          final payload = Map<String, dynamic>.from(orderPayload)
            ..remove('paymentMethod')
            ..['status'] = 'PENDING_PAYMENT'
            ..['paid'] = 0;
          final res = await api.post('/orders', payload);
          paidOrder = Order.fromJson(asMap(res.data));
          if (paidOrder.id.isEmpty) throw StateError('Thiếu mã đơn hàng');
          await ref.read(localDbProvider).upsertTakeawayOrder(paidOrder);
          await ref.read(takeawayOrdersProvider.notifier).removeTakeawayOrder(order.id);
          await ref.read(takeawayOrdersProvider.notifier).load();
        }
        isLocalOrder = false;
        final surchargePatch = {
          if (surchargeVal != order.surcharge || surchargeVal > 0)
            'settle': true,
          if (surchargeVal != order.surcharge || surchargeVal > 0)
            'surcharge': surchargeVal,
          if (surchargeNoteText.isNotEmpty) 'surchargeNote': surchargeNoteText,
        };
        if (method == 'VIETQR') {
          final qrRes = await api.post('/orders/${paidOrder.id}/vietqr', {
            'amount': finalDue,
            ...surchargePatch,
          });
          final parsedQr = VietQrResult.fromJson(asMap(qrRes.data));
          if (parsedQr.qrString.isNotEmpty) serverQr = parsedQr;
        } else {
          final result = await api.post('/orders/${paidOrder.id}/pay', {
            'expectedTotal': paidOrder.total,
            'method': method,
            'amount': finalDue,
            ...surchargePatch,
          });
          paidOrder = Order.fromJson(asMap(result.data));
          if (paidOrder.status != 'PAID') throw StateError('Đơn chưa thanh toán hết');
        }
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: Colors.red.shade700,
              content: Text('Không gửi được đơn lên máy chủ: ${apiErrorMessage(e)}'),
            ),
          );
        }
        return;
      }
    } else {
      await ref.read(localDbProvider).savePendingOrder(
            clientId: clientId,
            storeId: storeId,
            payload: orderPayload,
          );
      await ref.read(syncProvider.notifier).refreshPendingCount();
    }

    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final printer = ref.read(printerServiceProvider);
    final store = ref.read(currentStoreProvider);
    final takeawayTag =
        (order.takeawayCode != null && order.takeawayCode!.trim().isNotEmpty)
            ? order.takeawayCode!.trim()
            : order.code;
    final itemCount =
        order.totalItemCount > 0 ? order.totalItemCount : order.items.length;

    void onPrintReceipt() {
      unawaited(() async {
        final ok = await printer.printReceipt(
          order: paidOrder,
          store: store,
          paper80: settings.paper80,
          macAddress: settings.printerMac,
        );
        messenger.showSnackBar(
          SnackBar(
            content: Text(
              ok
                  ? '🖨️ Đã gửi lệnh in hóa đơn ${formatPaidBillCode(paidOrder.code)}'
                  : 'Chưa kết nối máy in Bluetooth trong Cài đặt',
            ),
          ),
        );
      }());
    }

    if (method == 'VIETQR') {
      final dynamicQr = serverQr ??
          buildLocalVietQr(
            orderCode: paidOrder.code,
            amount: finalDue,
            bankBin: settings.bankBin,
            bankName: settings.bankName,
            accountNo: settings.accountNo,
            accountName: settings.accountName,
          );
      if (!mounted) return;
      await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) => VietQrPaymentDialog(
          order: paidOrder,
          dynamicQr: dynamicQr,
          isLocalOrder: isLocalOrder,
          takeawayCode: takeawayTag,
          itemCount: itemCount,
          onConfirmPayment: () async {
            if (ref.read(einvoiceProvider).config.autoIssue) {
              await ref
                  .read(einvoiceProvider.notifier)
                  .issueForOrder(paidOrder);
            }
            await ref
                .read(takeawayOrdersProvider.notifier)
                .removeTakeawayOrder(isLocalOrder ? order.id : paidOrder.id);
            await ref.read(liveMoneyProvider.notifier).refresh();
          },
          onPrint: onPrintReceipt,
        ),
      );
      return;
    } else {
      final methodLabel = method == 'CARD' ? 'Thẻ' : 'Tiền mặt';
      await ref.read(notificationProvider.notifier).notify(
            'Thanh toán Mang về #${paidOrder.code}',
            '$takeawayLabel • ${fmtMoney(finalDue)} • $methodLabel',
            type: 'payment',
          );
      await SystemNotificationService.instance.showPaymentAlert(
        amount: finalDue,
        orderCode: paidOrder.code,
        tableName: takeawayLabel,
        method: methodLabel,
      );
      if (settings.autoPrint && settings.printerMac != null) {
        await printer.printReceipt(
          order: paidOrder,
          store: store,
          paper80: settings.paper80,
          macAddress: settings.printerMac,
        );
      }
    }

    if (ref.read(einvoiceProvider).config.autoIssue) {
      await ref.read(einvoiceProvider.notifier).issueForOrder(paidOrder);
    }

    await ref
        .read(takeawayOrdersProvider.notifier)
        .removeTakeawayOrder(isLocalOrder ? order.id : paidOrder.id);
    await ref.read(liveMoneyProvider.notifier).refresh();

    if (mounted) {
      await showPaidBillDialog(
        context,
        orderCode: paidOrder.code,
        amount: finalDue,
        method: method,
        takeawayCode: takeawayTag,
        itemCount: itemCount,
        onPrint: onPrintReceipt,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(tablesProvider);
    final takeaways = ref.watch(takeawayOrdersProvider);
    final cs = Theme.of(context).colorScheme;
    final filtered = state.filteredTables;
    final isTakeawayTab = state.selectedArea == takeawayAreaChip;
    const allAreaChips = <String>[
      outdoorAreaChip,
      takeawayAreaChip,
    ];

    return Column(
      children: [
        // Thanh tóm tắt trạng thái bàn + Nút + Đặt Mang về + Tạo bàn mới
        Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 6, runSpacing: 4,
            children: [
              _statusPill(
                color: cs.primary,
                text: 'Ngồi: ${state.occupiedCount}',
              ),

              _statusPill(
                color: Colors.deepOrange.shade700,
                text: 'Mang về: ${takeaways.orders.length}',
              ),

              FilledButton.tonalIcon(
                onPressed: () {
                  ref.read(posCartProvider.notifier).startNewTakeaway();
                  ref.read(homeTabIndexProvider.notifier).state = 2;
                },
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.standard,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                ),
                icon: const Icon(Icons.takeout_dining_rounded, size: 16),
                label: const Text(
                  'Đơn mang về',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                ),
              ),

              IconButton.filledTonal(
                tooltip: 'Tạo bàn mới',
                visualDensity: VisualDensity.standard,
                onPressed: _showCreateTableDialog,
                icon: const Icon(Icons.add, size: 18),
              ),
            ],
          ),
        ),

        // Lọc khu vực tinh gọn: 🌿 Ngoài sân & 🛍️ Mang về
        SizedBox(
          height: 44,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            itemCount: allAreaChips.length,
            separatorBuilder: (_, __) => const SizedBox(width: 8),
            itemBuilder: (_, i) {
              final area = allAreaChips[i];
              final selected = area == takeawayAreaChip
                  ? isTakeawayTab
                  : !isTakeawayTab;
              final count = area == takeawayAreaChip
                  ? takeaways.orders.length
                  : state.occupiedCount;
              return FilterChip(
                selected: selected,
                label: Text(
                  count > 0 ? '$area ($count)' : area,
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

        // Danh sách đơn Mang về HOẶC Lưới 16 bàn / phòng
        Expanded(
          child: isTakeawayTab
              ? RefreshIndicator(
                  onRefresh: () =>
                      ref.read(takeawayOrdersProvider.notifier).load(),
                  child: takeaways.orders.isEmpty
                      ? ListView(
                          padding: const EdgeInsets.all(24),
                          children: [
                            const SizedBox(height: 48),
                            Icon(
                              Icons.takeout_dining_outlined,
                              size: 64,
                              color: Colors.grey.shade400,
                            ),
                            const SizedBox(height: 12),
                            const Text(
                              'Chưa có đơn Mang về nào đang chờ',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              'Nhấn "+ Đặt Mang về" để lên món nhanh, ghi chú đóng gói và in phiếu bếp.',
                              textAlign: TextAlign.center,
                              style: TextStyle(color: Colors.grey.shade600),
                            ),
                            const SizedBox(height: 18),
                            Center(
                              child: FilledButton.icon(
                                onPressed: () {
                                  ref
                                      .read(posCartProvider.notifier)
                                      .startNewTakeaway();
                                  ref.read(homeTabIndexProvider.notifier).state =
                                      2;
                                },
                                icon: const Icon(Icons.takeout_dining_rounded),
                                label: const Text('+ Đặt Mang về ngay'),
                              ),
                            ),
                          ],
                        )
                      : ListView.separated(
                          padding: const EdgeInsets.all(12),
                          itemCount: takeaways.orders.length,
                          separatorBuilder: (_, __) =>
                              const SizedBox(height: 10),
                          itemBuilder: (_, i) {
                            final order = takeaways.orders[i];
                            return _TakeawayOrderCard(
                              order: order,
                              onAddMore: () {
                                ref
                                    .read(posCartProvider.notifier)
                                    .loadFromTakeawayOrder(order);
                                ref.read(homeTabIndexProvider.notifier).state =
                                    2;
                              },
                              onPrintKitchen: () =>
                                  _printTakeawayKitchen(order),
                              onCheckout: () => _checkoutTakeawayOrder(order),
                            );
                          },
                        ),
                )
              : RefreshIndicator(
                  onRefresh: () => ref.read(tablesProvider.notifier).load(),
                  child: state.loading && filtered.isEmpty
                      ? const Center(child: CircularProgressIndicator())
                      : GridView.builder(
                          padding: const EdgeInsets.all(12),
                          gridDelegate:
                              SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: MediaQuery.sizeOf(context).width < 350 ||
                                MediaQuery.textScalerOf(context).scale(14) > 18 ? 1 : 2,
                            mainAxisSpacing: 10,
                            crossAxisSpacing: 10,
                            mainAxisExtent: 132 + MediaQuery.textScalerOf(context).scale(48),
                          ),
                          itemCount: filtered.length,
                          itemBuilder: (_, i) {
                            final table = filtered[i];
                            return _TableCard(
                              table: table,
                              onTap: () => _openTableSheet(table),
                              onAdd: () => _addDishes(table),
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
  const _TableCard({required this.table, required this.onTap, required this.onAdd});
  final VoidCallback onAdd;
  final DiningTable table;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final occ = table.isOccupied;
    final accent = cs.primary;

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
                  Icons.table_restaurant_rounded,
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
            if (occ)
              SizedBox(
                height: 40,
                width: double.infinity,
                child: FilledButton.tonalIcon(
                  onPressed: onAdd,
                  icon: const Icon(Icons.add, size: 17),
                  label: const Text('Thêm món'),
                  style: FilledButton.styleFrom(padding: EdgeInsets.zero),
                ),
              )
            else
              Text('🌿 ${table.area}', style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant)),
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
                    color: cs.onSurfaceVariant,
                  ),
                  const SizedBox(width: 3),
                  Text(
                    '${table.elapsedMinutes}p',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: cs.onSurfaceVariant,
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
                'Chạm để gọi món',
                style: TextStyle(
                  fontSize: 12,
                  color: Colors.grey.shade500,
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
    late final List<TableOrderItem> sentItems;
    try {
      sentItems =
          await ref.read(tablesProvider.notifier).sendToKitchen(table.id);
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.red.shade700,
            content: Text(
              apiErrorMessage(e).replaceFirst(RegExp(r'^Exception:\s*'), ''),
            ),
          ),
        );
      }
      return;
    }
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
    try {
      final ok = await ref
          .read(tablesProvider.notifier)
          .transferTable(table.id, target.id);
      if (ok && mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Đã chuyển ${table.name} → ${target.name}')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.red.shade700,
            content: Text(
              apiErrorMessage(e).replaceFirst(RegExp(r'^Exception:\s*'), ''),
            ),
          ),
        );
      }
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
    try {
      final ok = await ref
          .read(tablesProvider.notifier)
          .mergeTables(table.id, target.id);
      if (ok && mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Đã gộp ${table.name} vào ${target.name}')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.red.shade700,
            content: Text(
              apiErrorMessage(e).replaceFirst(RegExp(r'^Exception:\s*'), ''),
            ),
          ),
        );
      }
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
    late final List<TableOrderItem> moved;
    try {
      moved = await ref.read(tablesProvider.notifier).splitTable(
            sourceTableId: table.id,
            targetTableId: directCheckoutSplit ? null : targetId,
            splitQuantities: splitQty,
          );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.red.shade700,
            content: Text(
              apiErrorMessage(e).replaceFirst(RegExp(r'^Exception:\s*'), ''),
            ),
          ),
        );
      }
      return;
    }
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
    if (table.dailyPercent > 0 && !clearTableAfterPay) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        content: Text('Hãy tách bàn trước khi thanh toán để giữ đúng mức giảm.')));
      return;
    }
    String method = 'CASH';
    String discountType = 'AMOUNT';
    int discountVal = discount;
    int calcDiscountAmt() {
      if (discountType == 'PERCENT') {
        final pct = discountVal.clamp(0, 100).toInt();
        return ((subtotal * pct) / 100).round().clamp(0, subtotal).toInt();
      }
      return discountVal.clamp(0, subtotal).toInt();
    }

    int surchargeVal = 0;
    int calcFinalTotal() {
      final t = subtotal - calcDiscountAmt() + surchargeVal;
      return t < 0 ? 0 : t;
    }

    final discountCtrl = TextEditingController(text: initNumText(discountVal));
    final surchargeCtrl = TextEditingController();
    final surchargeNoteCtrl = TextEditingController();
    final paidCtrl = TextEditingController(text: initNumText(calcFinalTotal()));

    final proceed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final currentDiscount = calcDiscountAmt();
          final finalTotal = calcFinalTotal();
          final paid = parseMoneyInput(paidCtrl.text);
          final change = paid - finalTotal;
          return AlertDialog(
            title: Text(titleOverride ?? 'Thanh toán • ${table.name}'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (table.dailyPercent > 0)
                    Text('Khuyến mại ${table.dailyPercent}% đã được lưu trên bill')
                  else ...[
                  Row(
                    children: [
                      const Text(
                        'Giảm giá:',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(width: 6),
                      ToggleButtons(
                        isSelected: [
                          discountType == 'PERCENT',
                          discountType == 'AMOUNT',
                        ],
                        onPressed: (idx) {
                          setDlg(() {
                            discountType = idx == 0 ? 'PERCENT' : 'AMOUNT';
                            discountVal = discountType == 'PERCENT'
                                ? discountVal.clamp(0, 100).toInt()
                                : 0;
                            discountCtrl.text = initNumText(discountVal);
                            paidCtrl.text = initNumText(calcFinalTotal());
                          });
                        },
                        constraints: const BoxConstraints(
                          minWidth: 34,
                          minHeight: 30,
                        ),
                        borderRadius: BorderRadius.circular(8),
                        children: const [
                          Text('%', style: TextStyle(fontWeight: FontWeight.bold)),
                          Text('đ', style: TextStyle(fontWeight: FontWeight.bold)),
                        ],
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: TextField(
                          controller: discountCtrl,
                          keyboardType: TextInputType.number,
                          inputFormatters: const [
                            NoLeadingZeroNumberFormatter(),
                          ],
                          textAlign: TextAlign.right,
                          decoration: InputDecoration(
                            hintText: '0',
                            suffixText: discountType == 'PERCENT' ? '%' : 'đ',
                            border: const OutlineInputBorder(),
                            isDense: true,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 8,
                            ),
                          ),
                          onChanged: (v) {
                            setDlg(() {
                              final raw = parseMoneyInput(v);
                              discountVal = discountType == 'PERCENT'
                                  ? raw.clamp(0, 100).toInt()
                                  : raw;
                              paidCtrl.text = initNumText(calcFinalTotal());
                            });
                          },
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      ...(discountType == 'PERCENT'
                          ? [5, 10, 15, 20].map(
                              (pct) => ChoiceChip(
                                label: Text('$pct%'),
                                selected: discountVal == pct,
                                visualDensity: VisualDensity.compact,
                                onSelected: (_) {
                                  setDlg(() {
                                    discountVal = pct;
                                    discountCtrl.text = '$pct';
                                    paidCtrl.text = initNumText(calcFinalTotal());
                                  });
                                },
                              ),
                            )
                          : [10000, 20000, 50000].map(
                              (amt) => ChoiceChip(
                                label: Text('${amt ~/ 1000}k'),
                                selected: discountVal == amt,
                                visualDensity: VisualDensity.compact,
                                onSelected: (_) {
                                  setDlg(() {
                                    discountVal = amt;
                                    discountCtrl.text = '$amt';
                                    paidCtrl.text = initNumText(calcFinalTotal());
                                  });
                                },
                              ),
                            )),
                    ],
                  ),
                  ],
                  if (currentDiscount > 0) ...[
                    const SizedBox(height: 4),
                    Text(
                      'Đã giảm: −${fmtMoney(currentDiscount)}',
                      style: TextStyle(
                        color: Colors.green.shade700,
                        fontWeight: FontWeight.w600,
                        fontSize: 12.5,
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  // Phụ thu (Mua thêm đồ / Đá / Khăn...) khi thanh toán bàn
                  Row(
                    children: [
                      Text(
                        '➕ Phụ thu:',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          color: Colors.amber.shade900,
                        ),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: TextField(
                          controller: surchargeCtrl,
                          keyboardType: TextInputType.number,
                          inputFormatters: const [
                            NoLeadingZeroNumberFormatter(),
                          ],
                          textAlign: TextAlign.right,
                          decoration: const InputDecoration(
                            hintText: '0',
                            suffixText: 'đ',
                            border: OutlineInputBorder(),
                            isDense: true,
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 8,
                            ),
                          ),
                          onChanged: (v) {
                            setDlg(() {
                              surchargeVal = parseMoneyInput(v);
                              paidCtrl.text = initNumText(calcFinalTotal());
                            });
                          },
                        ),
                      ),
                      if (surchargeVal > 0)
                        IconButton(
                          icon: const Icon(Icons.close, size: 18),
                          visualDensity: VisualDensity.compact,
                          onPressed: () {
                            setDlg(() {
                              surchargeVal = 0;
                              surchargeCtrl.clear();
                              surchargeNoteCtrl.clear();
                              paidCtrl.text = initNumText(calcFinalTotal());
                            });
                          },
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [5000, 10000, 20000, 50000]
                        .map(
                          (amt) => ActionChip(
                            label: Text('+${amt ~/ 1000}k'),
                            visualDensity: VisualDensity.compact,
                            onPressed: () {
                              setDlg(() {
                                surchargeVal += amt;
                                surchargeCtrl.text = '$surchargeVal';
                                paidCtrl.text = initNumText(calcFinalTotal());
                              });
                            },
                          ),
                        )
                        .toList(),
                  ),
                  if (surchargeVal > 0) ...[
                    const SizedBox(height: 6),
                    TextField(
                      controller: surchargeNoteCtrl,
                      decoration: const InputDecoration(
                        hintText: 'Lý do phụ thu (VD: Mua thêm đồ, Đá/Khăn...)',
                        border: OutlineInputBorder(),
                        isDense: true,
                        contentPadding: EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 8,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  Text(
                    'Tổng thanh toán: ${fmtMoney(finalTotal)}',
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
                      inputFormatters: const [NoLeadingZeroNumberFormatter()],
                      onChanged: (_) => setDlg(() {}),
                      decoration: const InputDecoration(
                        labelText: 'Tiền khách đưa (VND)',
                        hintText: '0',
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
                onPressed: (method == 'CASH' && change < 0) ||
                        (method == 'VIETQR' && finalTotal <= 0)
                    ? null
                    : () => Navigator.of(ctx).pop(true),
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
    final surchargeNoteText = surchargeNoteCtrl.text.trim();
    discountCtrl.dispose();
    surchargeCtrl.dispose();
    surchargeNoteCtrl.dispose();
    paidCtrl.dispose();
    if (proceed != true || !mounted) return;

    final appliedDiscount = calcDiscountAmt();
    final finalTotal = calcFinalTotal();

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
      'orderType': 'DINE_IN',
      if (clearTableAfterPay) 'tableId': table.id,
      'tableName': table.name,
      'subtotal': subtotal,
      'discountType': discountType,
      if (discountType == 'PERCENT') 'discountPercent': discountVal,
      'discount': appliedDiscount,
      if (surchargeVal > 0) 'surcharge': surchargeVal,
      if (surchargeNoteText.isNotEmpty) 'surchargeNote': surchargeNoteText,
      'total': finalTotal,
      'paid': method == 'VIETQR' ? 0 : finalTotal,
      'debt': method == 'VIETQR' ? finalTotal : 0,
      'status': method == 'VIETQR' ? 'PENDING_PAYMENT' : 'PAID',
      'paymentMethod': method,
      'note': table.note,
      'createdAt': nowIso,
      'items': items.map((e) => e.toJson()).toList(),
    };

    Order createdOrder = Order.fromJson(orderPayload, offlinePending: true);
    bool isLocalOrder = true;
    VietQrResult? serverQr;

    if (!settings.standaloneMode) {
      try {
        final api = ref.read(apiClientProvider);
        // Settle the same ticket the web is showing. A split bill must
        // never replace the remaining ticket linked to this table.
        final activeId = table.activeOrderId;
        final reuse = clearTableAfterPay && !table.isTimedRoom &&
            !items.any((item) => item.isTimed);
        if (reuse && (activeId == null || activeId.isEmpty)) {
          await ref.read(tablesProvider.notifier).load();
          throw StateError('Cần tải lại bàn để xác nhận mã đơn đang phục vụ.');
        }
        final res = reuse
            ? await api.get('/orders/$activeId')
            : await api.post('/orders', orderPayload);
        final data = asMap(res.data);
        createdOrder = Order.fromJson(data);
        if (createdOrder.id.isEmpty || (reuse &&
            (createdOrder.id != activeId || data['tableId'] != table.id ||
             createdOrder.subtotal != subtotal || createdOrder.paid != 0 ||
             !['PENDING_PAYMENT', 'DRAFT'].contains(createdOrder.status)))) {
          await ref.read(tablesProvider.notifier).load();
          throw StateError('Đơn đã thay đổi. Vui lòng kiểm tra lại bàn.');
        }
        isLocalOrder = false;
        final settlement = {
          'settle': true,
          'amount': finalTotal,
          'discountType': discountType,
          if (surchargeVal > 0) 'surcharge': surchargeVal,
          if (surchargeNoteText.isNotEmpty) 'surchargeNote': surchargeNoteText,
          if (discountType == 'PERCENT') 'discountPercent': discountVal,
          'discount': appliedDiscount,
        };
        if (method == 'VIETQR') {
          final qrRes = await api.post('/orders/${createdOrder.id}/vietqr', settlement);
          final parsedQr = VietQrResult.fromJson(asMap(qrRes.data));
          if (parsedQr.qrString.isNotEmpty) serverQr = parsedQr;
        } else {
          final paid = await api.post('/orders/${createdOrder.id}/pay', {
            'expectedTotal': createdOrder.total,
            ...settlement,
            'method': method,
          });
          createdOrder = Order.fromJson(asMap(paid.data));
          if (createdOrder.status != 'PAID') {
            throw StateError('Máy chủ chưa xác nhận thanh toán đủ.');
          }
        }
      } catch (e) {
        if (mounted) {
          setState(() => _busy = false);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: Colors.red.shade700,
              content: Text('Không gửi được thanh toán lên máy chủ: ${apiErrorMessage(e)}'),
            ),
          );
        }
        return;
      }
    } else {
      await ref.read(localDbProvider).savePendingOrder(
            clientId: clientId,
            storeId: storeId,
            payload: orderPayload,
          );
      await ref.read(syncProvider.notifier).refreshPendingCount();
    }

    if (!mounted) return;
    final rootNav = Navigator.of(context, rootNavigator: true);
    final messenger = ScaffoldMessenger.of(context);
    final printer = ref.read(printerServiceProvider);
    final store = ref.read(currentStoreProvider);
    final itemCount = items.fold<int>(0, (s, e) => s + e.qty);

    Future<void> refreshAfterPayment() async {
      final tables = ref.read(tablesProvider.notifier);
      if (isLocalOrder) {
        await tables.clearTable(table.id);
      } else {
        // The server released this order. A second PATCH could clear a new guest.
        await tables.load();
      }
    }

    void onPrintReceipt() {
      unawaited(() async {
        final ok = await printer.printReceipt(
          order: createdOrder,
          store: store,
          paper80: settings.paper80,
          macAddress: settings.printerMac,
        );
        messenger.showSnackBar(
          SnackBar(
            content: Text(
              ok
                  ? '🖨️ Đã gửi lệnh in hóa đơn ${formatPaidBillCode(createdOrder.code)}'
                  : 'Chưa kết nối máy in Bluetooth trong Cài đặt',
            ),
          ),
        );
      }());
    }

    if (method == 'VIETQR') {
      final dynamicQr = serverQr ??
          buildLocalVietQr(
            orderCode: createdOrder.code,
            amount: finalTotal,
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
          tableName: table.name,
          itemCount: itemCount,
          onConfirmPayment: () async {
            if (ref.read(einvoiceProvider).config.autoIssue) {
              await ref
                  .read(einvoiceProvider.notifier)
                  .issueForOrder(createdOrder);
            }
            if (clearTableAfterPay) {
              await refreshAfterPayment();
            }
            await ref.read(liveMoneyProvider.notifier).refresh();
          },
          onPrint: onPrintReceipt,
        ),
      );
      if (paidOk == true && mounted) {
        if (clearTableAfterPay) {
          Navigator.of(context).pop();
        }
      }
      return;
    } else {
      final methodLabel = method == 'CARD' ? 'Thẻ' : 'Tiền mặt';
      await ref.read(notificationProvider.notifier).notify(
            'Thanh toán thành công #${createdOrder.code}',
            '${table.name} • ${fmtMoney(finalTotal)} • $methodLabel',
            type: 'payment',
          );
      await SystemNotificationService.instance.showPaymentAlert(
        amount: finalTotal,
        orderCode: createdOrder.code,
        tableName: table.name,
        method: methodLabel,
      );
      if (settings.autoPrint && settings.printerMac != null) {
        await printer.printReceipt(
          order: createdOrder,
          store: store,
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
      await refreshAfterPayment();
    }
    await ref.read(liveMoneyProvider.notifier).refresh();

    if (mounted) {
      setState(() => _busy = false);
      if (clearTableAfterPay) {
        Navigator.of(context).pop();
      }
      final overlayCtx = rootNav.overlay?.context;
      if (overlayCtx != null && overlayCtx.mounted) {
        unawaited(
          showPaidBillDialog(
            overlayCtx,
            orderCode: createdOrder.code,
            amount: finalTotal,
            method: method,
            tableName: table.name,
            itemCount: itemCount,
            onPrint: onPrintReceipt,
          ),
        );
      }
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
                    Icons.table_restaurant_rounded,
                    color: cs.primary,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${table.name} • 🌿 ${table.area}',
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
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              fmtMoney(it.lineTotalAt(now)),
                              style: const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(width: 2),
                            IconButton(
                              icon: const Icon(
                                Icons.delete_outline,
                                size: 20,
                                color: Colors.redAccent,
                              ),
                              tooltip: 'Xóa món thêm nhầm',
                              visualDensity: VisualDensity.compact,
                              padding: EdgeInsets.zero,
                              constraints: const BoxConstraints(
                                minWidth: 32,
                                minHeight: 32,
                              ),
                              onPressed: _busy
                                  ? null
                                  : () async {
                                      setState(() => _busy = true);
                                      try {
                                        final remaining = table.items
                                            .where((x) => x.lineId != it.lineId)
                                            .toList();
                                        await ref
                                            .read(tablesProvider.notifier)
                                            .saveTableOrder(
                                              tableId: table.id,
                                              items: remaining,
                                              discount: table.discount,
                                              expectedDailyPercent:
                                                  table.dailyPercent,
                                              note: table.note,
                                              customer: table.customer,
                                              guestCount: table.guestCount,
                                              sendToKitchen: false,
                                            );
                                        if (remaining.isEmpty && mounted) {
                                          Navigator.of(context).pop();
                                        }
                                      } catch (e) {
                                        if (mounted) {
                                          ScaffoldMessenger.of(context)
                                              .showSnackBar(
                                            SnackBar(
                                              content: Text(apiErrorMessage(e)),
                                            ),
                                          );
                                        }
                                      } finally {
                                        if (mounted) {
                                          setState(() => _busy = false);
                                        }
                                      }
                                    },
                            ),
                          ],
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

class _TakeawayOrderCard extends StatelessWidget {
  const _TakeawayOrderCard({
    required this.order,
    required this.onAddMore,
    required this.onPrintKitchen,
    required this.onCheckout,
  });

  final Order order;
  final VoidCallback onAddMore;
  final VoidCallback onPrintKitchen;
  final VoidCallback onCheckout;

  void _openTakeawayDetailSheet(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '🛍️ Chi tiết Mang về #${order.takeawayCode ?? order.code}',
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                IconButton(
                  icon: const Icon(Icons.close),
                  onPressed: () => Navigator.of(ctx).pop(),
                ),
              ],
            ),
            if ((order.recipientName ?? '').isNotEmpty ||
                (order.recipientPhone ?? '').isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Text(
                  '👤 ${order.recipientName ?? 'Khách lẻ'}'
                  '${(order.recipientPhone ?? '').isNotEmpty ? ' • ${order.recipientPhone}' : ''}',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
            if ((order.packagingNote ?? '').isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  '📦 Đóng gói: ${order.packagingNote}',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: Colors.amber.shade900,
                  ),
                ),
              ),
            const Divider(height: 12),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 280),
              child: ListView.separated(
                shrinkWrap: true,
                itemCount: order.items.length,
                separatorBuilder: (_, __) => const Divider(height: 10),
                itemBuilder: (_, idx) {
                  final it = order.items[idx];
                  return Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${it.qty}x ${it.productName}',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      Text(
                        fmtMoney(it.total),
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  );
                },
              ),
            ),
            const Divider(height: 16),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'Tổng cộng (${order.totalItemCount} phần):',
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  fmtMoney(order.total),
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                    color: cs.primary,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      onAddMore();
                    },
                    icon: const Icon(Icons.add_rounded, size: 18),
                    label: const Text('Thêm món'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton(
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      onCheckout();
                    },
                    child: const Text('Giao & thu'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final tag = (order.takeawayCode ?? '').isNotEmpty
        ? order.takeawayCode!
        : order.code;

    return Card(
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: cs.primary.withOpacity(0.35), width: 1.4),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => _openTakeawayDetailSheet(context),
        child: Padding(
          padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: cs.primary,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    '🛍️ $tag',
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w800,
                      fontSize: 12,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    fmtDate(order.createdAt),
                    style: TextStyle(
                      fontSize: 11.5,
                      color: cs.onSurfaceVariant,
                    ),
                  ),
                ),
                Text(
                  fmtMoney(order.total),
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: cs.primary,
                  ),
                ),
              ],
            ),
              Row(
                children: [
                  const Icon(Icons.person_outline, size: 15),
                  const SizedBox(width: 5),
                  Expanded(
                    child: Text(
                      (order.recipientName ?? '').isNotEmpty ||
                              (order.recipientPhone ?? '').isNotEmpty
                          ? '${order.recipientName ?? 'Khách lẻ'}'
                              '${(order.recipientPhone ?? '').isNotEmpty ? ' • ${order.recipientPhone}' : ''}'
                          : 'Chưa có thông tin người nhận',
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 13,
                        color: (order.recipientName ?? '').isNotEmpty ||
                                (order.recipientPhone ?? '').isNotEmpty
                            ? null
                            : cs.onSurfaceVariant,
                      ),
                    ),
                  ),
                  TextButton.icon(
                    onPressed: () async {
                      final nameCtrl = TextEditingController(
                        text: order.recipientName ?? '',
                      );
                      final phoneCtrl = TextEditingController(
                        text: order.recipientPhone ?? '',
                      );
                      final packCtrl = TextEditingController(
                        text: order.packagingNote ?? '',
                      );
                      final saved = await showDialog<bool>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: Text(
                            'Người nhận • #${order.takeawayCode ?? order.code}',
                          ),
                          content: SingleChildScrollView(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                TextField(
                                  controller: nameCtrl,
                                  autofocus: true,
                                  decoration: const InputDecoration(
                                    labelText: 'Tên người nhận',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                ),
                                const SizedBox(height: 10),
                                TextField(
                                  controller: phoneCtrl,
                                  keyboardType: TextInputType.phone,
                                  decoration: const InputDecoration(
                                    labelText: 'SĐT người nhận',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                ),
                                const SizedBox(height: 10),
                                TextField(
                                  controller: packCtrl,
                                  decoration: const InputDecoration(
                                    labelText: 'Ghi chú đóng gói',
                                    border: OutlineInputBorder(),
                                    isDense: true,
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
                              child: const Text('Lưu'),
                            ),
                          ],
                        ),
                      );
                      if (saved == true) {
                        final container = ProviderScope.containerOf(context);
                        final settings = container.read(settingsProvider);
                        if (!settings.standaloneMode) {
                          try {
                            await container
                                .read(apiClientProvider)
                                .patch('/orders/${order.id}', {
                              'recipientName': nameCtrl.text.trim(),
                              'recipientPhone': phoneCtrl.text.trim(),
                              'packagingNote': packCtrl.text.trim(),
                            });
                          } catch (_) {}
                        }
                        await container
                            .read(takeawayOrdersProvider.notifier)
                            .load();
                      }
                      nameCtrl.dispose();
                      phoneCtrl.dispose();
                      packCtrl.dispose();
                    },
                    icon: const Icon(Icons.edit_outlined, size: 15),
                    label: const Text('Sửa', style: TextStyle(fontSize: 12)),
                    style: TextButton.styleFrom(
                      visualDensity: VisualDensity.compact,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                    ),
                  ),
                ],
              ),
            if ((order.packagingNote ?? '').isNotEmpty) ...[
              const SizedBox(height: 6),
              Container(
                width: double.infinity,
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                decoration: BoxDecoration(
                  color: Colors.amber.shade50,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: Colors.amber.shade200),
                ),
                child: Text(
                  '📦 Đóng gói: ${order.packagingNote}',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: Colors.amber.shade900,
                  ),
                ),
              ),
            ],
            const Divider(height: 14),
            ...order.items.take(4).map(
                  (it) => Padding(
                    padding: const EdgeInsets.only(bottom: 3),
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
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            if (order.items.length > 4)
              Text(
                '... và ${order.items.length - 4} món khác',
                style: TextStyle(
                  fontSize: 11.5,
                  color: cs.onSurfaceVariant,
                  fontStyle: FontStyle.italic,
                ),
              ),
            const SizedBox(height: 10),
            LayoutBuilder(builder: (context, constraints) {
              final narrow = constraints.maxWidth < 340 || MediaQuery.textScalerOf(context).scale(14) > 17;
              final gap = 8.0;
              final slot = (constraints.maxWidth - (narrow ? gap : 2 * gap)) / (narrow ? 2 : 3);
              final style = OutlinedButton.styleFrom(minimumSize: const Size(0, 46),
                  padding: const EdgeInsets.symmetric(horizontal: 4));
              return Wrap(spacing: gap, runSpacing: gap, children: [
                SizedBox(width: slot, child: OutlinedButton(
                  onPressed: onAddMore, style: style, child: const Text('Thêm món'))),
                SizedBox(width: slot, child: OutlinedButton(
                  onPressed: onPrintKitchen, style: style, child: const Text('In bếp'))),
                SizedBox(width: narrow ? constraints.maxWidth : slot, child: FilledButton(
                  onPressed: onCheckout, style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 46), padding: const EdgeInsets.symmetric(horizontal: 4)),
                  child: const Text('Giao & thu'))),
              ]);
            }),
          ],
        ),
      ),
      ),
    );
  }
}
