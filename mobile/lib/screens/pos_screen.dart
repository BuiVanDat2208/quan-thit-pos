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
import '../widgets/barcode_scanner_dialog.dart';
import '../widgets/paid_bill_dialog.dart';
import '../widgets/vietqr_payment_dialog.dart';

const String _bestSellerCategory = '⭐ Bán chạy';

// Use the same save path from the menu and the checkout sheet.
Future<void> _commitTable(BuildContext context, DiningTable table,
    String note, {required bool sheet}) async {
  final container = ProviderScope.containerOf(context, listen: false);
  final cart = container.read(posCartProvider);
  if (cart.items.isEmpty || cart.isTakeaway) return;
  if (cart.savedTableOrderId != table.activeOrderId) {
    throw StateError('Bàn đã đổi khách. Hãy mở lại bàn.');
  }
  final items = cart.items.map((e) => e.toTableOrderItem()).toList();
  final kitchen = items.where((item) => !item.sentToKitchen).toList();
  final settings = container.read(settingsProvider);
  final printer = container.read(printerServiceProvider);
  final tables = container.read(tablesProvider.notifier);
  final updated = await tables.saveTableOrder(
    tableId: table.id, items: items, discount: cart.effectiveDiscount,
    expectedDailyPercent: cart.dailyPercent,
    note: note, customer: cart.customer, guestCount: cart.guestCount,
    sendToKitchen: true,
  );
  if (updated == null) throw Exception('Bàn không còn tồn tại. Hãy chọn lại bàn.');
  if (identical(container.read(posCartProvider), cart)) {
    container.read(posCartProvider.notifier).clear();
    tables.selectArea(outdoorAreaChip);
    if (sheet && context.mounted && ModalRoute.of(context)?.isCurrent == true) {
      Navigator.of(context).pop();
    }
    container.read(homeTabIndexProvider.notifier).state = 1;
  }
  if (settings.printerMac != null && kitchen.isNotEmpty) {
    unawaited(() async {
      try {
        if (await printer.printKitchenTicket(table: updated, items: kitchen,
            paper80: settings.paper80, macAddress: settings.printerMac)) return;
      } catch (_) {
        // The order was saved. A printer fault must not trigger a second save.
      }
      await SystemNotificationService.instance.showNotification(
        title: 'Đã lưu ${updated.name}', body: 'Chưa in được phiếu bếp. Kiểm tra máy in.',
      );
    }());
  }
}

Future<void> _commitTakeaway(BuildContext context, String note, {required bool sheet}) async {
  final scope = ProviderScope.containerOf(context, listen: false);
  final cart = scope.read(posCartProvider);
  final settings = scope.read(settingsProvider);
  final printer = scope.read(printerServiceProvider);
  final saved = await scope.read(takeawayOrdersProvider.notifier)
      .saveTakeawayOrder(cart: cart, orderNote: note);
  if (identical(scope.read(posCartProvider), cart)) {
    scope.read(posCartProvider.notifier).clear();
    scope.read(tablesProvider.notifier).selectArea(takeawayAreaChip);
    if (sheet && context.mounted && ModalRoute.of(context)?.isCurrent == true) {
      Navigator.of(context).pop();
    }
    scope.read(homeTabIndexProvider.notifier).state = 1;
  }
  if (settings.printerMac != null) {
    final added = cart.items.where((e) => !e.sentToKitchen).map((e) => e.toOrderItem()).toList();
    if (added.isEmpty) return;
    try {
      if (await printer.printTakeawayKitchenTicket(order: saved.copyWith(items: added),
          paper80: settings.paper80, macAddress: settings.printerMac)) return;
    } catch (_) {}
    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Đã lưu đơn. Kiểm tra máy in bếp.')));
  }
}

Future<void> _tableSaveError(BuildContext context, Object error) async {
  await showDialog<void>(context: context, builder: (ctx) => AlertDialog(
    title: const Text('Chưa xác nhận lưu đơn'),
    content: Text(apiErrorMessage(error)),
    actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Giữ giỏ món'))],
  ));
}

class PosScreen extends ConsumerStatefulWidget {
  const PosScreen({super.key});

  @override
  ConsumerState<PosScreen> createState() => _PosScreenState();
}

class _PosScreenState extends ConsumerState<PosScreen> {
  final _searchCtrl = TextEditingController();
  final _recipientNameCtrl = TextEditingController();
  final _recipientPhoneCtrl = TextEditingController();
  final _packagingNoteCtrl = TextEditingController();
  String _searchQuery = '';
  String _selectedCategory = 'Tất cả';
  bool _takeawayBarExpanded = false;
  bool _savingTakeaway = false;
  bool _savingTable = false;

  Future<void> _quickSaveTable() async {
    final cart = ref.read(posCartProvider);
    if (_savingTable || cart.isTakeaway || cart.activeTableId == null ||
        cart.items.isEmpty) return;
    final table = ref.read(tablesProvider).findById(cart.activeTableId!);
    if (table == null) {
      await _tableSaveError(context, Exception('Bàn không còn tồn tại.'));
      return;
    }
    setState(() => _savingTable = true);
    try {
      await _commitTable(context, table, cart.note, sheet: false);
    } catch (error) {
      if (mounted) await _tableSaveError(context, error);
    } finally {
      if (mounted) setState(() => _savingTable = false);
    }
  }

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      ref.read(productsProvider.notifier).load();
      ref.read(customersProvider.notifier).load();
      ref.read(tablesProvider.notifier).load();
      ref.read(takeawayOrdersProvider.notifier).load();
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _recipientNameCtrl.dispose();
    _recipientPhoneCtrl.dispose();
    _packagingNoteCtrl.dispose();
    super.dispose();
  }

  void _syncTakeawayControllers(CartState cart) {
    if (_recipientNameCtrl.text != cart.recipientName) {
      _recipientNameCtrl.text = cart.recipientName;
    }
    if (_recipientPhoneCtrl.text != cart.recipientPhone) {
      _recipientPhoneCtrl.text = cart.recipientPhone;
    }
    if (_packagingNoteCtrl.text != cart.packagingNote) {
      _packagingNoteCtrl.text = cart.packagingNote;
    }
  }

  void _onSearchChanged(String q) {
    setState(() => _searchQuery = q);
  }

  List<Product> _filterProducts(List<Product> all) {
    final q = _searchQuery.trim();
    // Chỉ giữ Món nướng + Đồ uống (loại bỏ phòng VIP tính giờ nếu có từ cache cũ)
    final grillOnly = all
        .where(
          (p) =>
              !p.isTimed &&
              (p.categoryName ?? '').trim().toLowerCase() != 'phòng vip',
        )
        .toList();

    List<Product> base;
    if (_selectedCategory == 'Tất cả') {
      base = grillOnly;
    } else if (_selectedCategory == _bestSellerCategory) {
      final preferred = grillOnly.where((p) {
        final k = searchKey('${p.name} ${p.sku ?? ''}');
        return k.contains('ba chi') ||
            k.contains('nam bo') ||
            k.contains('suon sun') ||
            k.contains('combo') ||
            k.contains('bach tuoc') ||
            k.contains('tiger') ||
            k.contains('coca');
      }).toList();
      base = preferred.isNotEmpty
          ? preferred
          : grillOnly.take(8).toList();
    } else {
      base = grillOnly
          .where((p) => p.categoryName == _selectedCategory)
          .toList();
    }

    if (q.isEmpty) return base;

    final scored = <(Product, int)>[];
    for (final p in base) {
      final score = fastSearchScore(
        q,
        name: p.name,
        sku: p.sku,
        barcode: p.barcode,
        category: p.categoryName,
      );
      if (score >= 0) {
        scored.add((p, score));
      }
    }
    // Nếu đang ở tab danh mục hẹp mà không khớp, tự tìm trên toàn bộ thực đơn nướng & đồ uống
    if (scored.isEmpty && _selectedCategory != 'Tất cả') {
      for (final p in grillOnly) {
        final score = fastSearchScore(
          q,
          name: p.name,
          sku: p.sku,
          barcode: p.barcode,
          category: p.categoryName,
        );
        if (score >= 0) {
          scored.add((p, score));
        }
      }
    }
    scored.sort((a, b) => b.$2.compareTo(a.$2));
    return scored.map((e) => e.$1).toList();
  }

  void _onSearchSubmitted(String q, List<Product> visible) {
    if (q.trim().isEmpty || visible.isEmpty) return;
    final top = visible.first;
    ref.read(posCartProvider.notifier).addProduct(top);
    _searchCtrl.clear();
    setState(() => _searchQuery = '');
  }

  /// Bottom sheet ⚡ Nhập món nhanh (Quick Dish) — tên món + giá (chip 1 chạm) + số lượng.
  Future<void> _openQuickCustomDishSheet() async {
    final nameCtrl = TextEditingController();
    final priceCtrl = TextEditingController();
    final noteCtrl = TextEditingController();
    int qty = 1;
    String? errText;
    const quickPrices = <int>[10000, 20000, 50000, 100000, 150000, 200000];

    await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final parsedPrice = parseMoneyInput(priceCtrl.text);
          final previewTotal = parsedPrice * qty;
          return Padding(
            padding: EdgeInsets.fromLTRB(
              16,
              14,
              16,
              MediaQuery.of(ctx).viewInsets.bottom + 16,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Icon(
                        Icons.bolt_rounded,
                        color: Theme.of(ctx).colorScheme.primary,
                      ),
                      const SizedBox(width: 6),
                      const Expanded(
                        child: Text(
                          '⚡ Nhập món nhanh',
                          style: TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close),
                        onPressed: () => Navigator.of(ctx).pop(false),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: nameCtrl,
                    autofocus: true,
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(
                      labelText: 'Tên món (VD: Bò tơ thêm, Khăn ướt, Phụ thu...)',
                      prefixIcon: Icon(Icons.restaurant_menu_outlined),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: priceCtrl,
                    keyboardType: TextInputType.number,
                    inputFormatters: const [NoLeadingZeroNumberFormatter()],
                    onChanged: (_) => setDlg(() => errText = null),
                    decoration: const InputDecoration(
                      labelText: 'Đơn giá (VND)',
                      hintText: '0',
                      prefixIcon: Icon(Icons.payments_outlined),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: quickPrices.map((p) {
                      final label = '${p ~/ 1000}k';
                      final sel = parsedPrice == p;
                      return ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontWeight:
                                sel ? FontWeight.bold : FontWeight.w500,
                          ),
                        ),
                        selected: sel,
                        visualDensity: VisualDensity.compact,
                        onSelected: (_) {
                          priceCtrl.text = '$p';
                          setDlg(() => errText = null);
                        },
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      const Text(
                        'Số lượng:',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                      const Spacer(),
                      IconButton(
                        icon: const Icon(Icons.remove_circle_outline),
                        onPressed: qty > 1 ? () => setDlg(() => qty--) : null,
                      ),
                      Text(
                        '$qty',
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.add_circle_outline),
                        onPressed: () => setDlg(() => qty++),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  TextField(
                    controller: noteCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Ghi chú bếp (tùy chọn)',
                      prefixIcon: Icon(Icons.edit_note),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  if (errText != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      errText!,
                      style: TextStyle(
                        color: Theme.of(ctx).colorScheme.error,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    onPressed: () {
                      final dishName = nameCtrl.text.trim();
                      final price = parseMoneyInput(priceCtrl.text);
                      if (dishName.isEmpty) {
                        setDlg(() => errText = 'Vui lòng nhập tên món');
                        return;
                      }
                      if (price <= 0) {
                        setDlg(() => errText = 'Vui lòng nhập hoặc chọn giá hợp lệ');
                        return;
                      }
                      final customProd = Product(
                        id: 'custom-${DateTime.now().millisecondsSinceEpoch}',
                        name: dishName,
                        unit: 'Phần',
                        price: price,
                        trackStock: false,
                        categoryName: 'Món nhanh',
                      );
                      ref.read(posCartProvider.notifier).addProduct(
                            customProd,
                            qty: qty,
                            note: noteCtrl.text.trim(),
                          );
                      Navigator.of(ctx).pop(true);
                    },
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    icon: const Icon(Icons.add_shopping_cart_rounded),
                    label: Text(
                      previewTotal > 0
                          ? 'Thêm ngay (${fmtMoney(previewTotal)})'
                          : 'Thêm ngay vào đơn',
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );

    nameCtrl.dispose();
    priceCtrl.dispose();
    noteCtrl.dispose();

  }

  /// Lưu nhanh đơn Mang về (Gửi bếp) trực tiếp từ thanh giỏ hàng POS.
  Future<void> _quickSaveTakeaway() async {
    final cart = ref.read(posCartProvider);
    if (cart.items.isEmpty || _savingTakeaway) return;
    setState(() => _savingTakeaway = true);
    try {
      await _commitTakeaway(context, cart.note, sheet: false);
    } catch (error) {
      if (mounted) await _tableSaveError(context, error);
    } finally {
      if (mounted) setState(() => _savingTakeaway = false);
    }
  }

  Future<void> _scanBarcode() async {
    final code =
        await BarcodeScannerDialog.scan(context, title: 'Quét mã sản phẩm');
    if (code == null || !mounted) return;
    final product =
        await ref.read(productsProvider.notifier).findByBarcode(code);
    if (!mounted) return;
    if (product != null) {
      ref.read(posCartProvider.notifier).addProduct(product);
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Không tìm thấy sản phẩm mã: $code')),
      );
    }
  }

  Future<void> _openItemCustomization(
    Product product, {
    CartItem? existingItem,
  }) async {
    final selectedMods = Set<ItemModifier>.from(
      existingItem?.modifiers ?? const <ItemModifier>[],
    );
    final noteCtrl = TextEditingController(text: existingItem?.note ?? '');
    int qty = existingItem?.qty ?? 1;

    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final modsExtra =
              selectedMods.fold<int>(0, (s, m) => s + m.extraPrice);
          final previewTotal = (product.price + modsExtra) * qty;

          return Padding(
            padding: EdgeInsets.fromLTRB(
              16,
              14,
              16,
              MediaQuery.of(ctx).viewInsets.bottom + 16,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          product.name,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                      Text(
                        fmtMoney(product.price),
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: Theme.of(ctx).colorScheme.primary,
                        ),
                      ),
                    ],
                  ),
                  const Divider(height: 20),
                  if (existingItem == null) ...[
                    Row(
                      children: [
                        const Text(
                          'Số lượng:',
                          style: TextStyle(fontWeight: FontWeight.w600),
                        ),
                        const Spacer(),
                        IconButton(
                          icon: const Icon(Icons.remove_circle_outline),
                          onPressed:
                              qty > 1 ? () => setDlg(() => qty--) : null,
                        ),
                        Text(
                          '$qty',
                          style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 16,
                          ),
                        ),
                        IconButton(
                          icon: const Icon(Icons.add_circle_outline),
                          onPressed: () => setDlg(() => qty++),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                  ],
                  const Text(
                    'Tùy chọn / Topping',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    children: defaultQuanThitModifiers.map((mod) {
                      final isSel = selectedMods.contains(mod);
                      return FilterChip(
                        label: Text(mod.displayLabel),
                        selected: isSel,
                        onSelected: (v) {
                          setDlg(() {
                            if (v) {
                              selectedMods.add(mod);
                            } else {
                              selectedMods.remove(mod);
                            }
                          });
                        },
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: noteCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Ghi chú bếp (VD: Nướng chín kỹ, ít mỡ...)',
                      prefixIcon: Icon(Icons.edit_note),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: () => Navigator.of(ctx).pop(true),
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    icon: const Icon(Icons.check),
                    label: Text(
                      existingItem != null
                          ? 'Cập nhật món (${fmtMoney(previewTotal)})'
                          : 'Thêm vào đơn (${fmtMoney(previewTotal)})',
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );

    final noteText = noteCtrl.text.trim();
    noteCtrl.dispose();
    if (confirmed != true) return;

    if (existingItem != null) {
      ref.read(posCartProvider.notifier).updateItemCustomization(
            lineId: existingItem.lineId,
            modifiers: selectedMods.toList(),
            note: noteText,
          );
    } else {
      ref.read(posCartProvider.notifier).addProduct(
            product,
            qty: qty,
            modifiers: selectedMods.toList(),
            note: noteText,
          );
    }
  }

  void _openCartSheet() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (_) => _CartAndPaymentSheet(
        onEditItem: (item) =>
            _openItemCustomization(item.product, existingItem: item),
      ),
    );
  }

  Future<void> _pickTableForPos() async {
    final tables = ref.read(tablesProvider).tables;
    final chosen = await showModalBottomSheet<String>(
      context: context,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const ListTile(
            title: Text(
              'Chọn bàn phục vụ hoặc Mang về',
              style: TextStyle(fontWeight: FontWeight.bold),
            ),
          ),
          const Divider(height: 1),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              children: [
                ListTile(
                  leading: const Icon(Icons.takeout_dining_outlined),
                  title: const Text('Mang về'),
                  onTap: () => Navigator.of(ctx).pop('__TAKEAWAY__'),
                ),
                ...tables.map(
                  (t) => ListTile(
                    leading: Icon(
                      Icons.table_restaurant_outlined,
                      color: t.isOccupied
                          ? Theme.of(context).colorScheme.primary
                          : null,
                    ),
                    title: Text('${t.name} • 🌿 ${t.area}'),
                    subtitle: t.isOccupied
                        ? Text(
                            'Đang ngồi • ${t.totalItemCount} món • ${fmtMoney(t.provisionalTotal)}',
                          )
                        : const Text('Bàn trống'),
                    onTap: () => Navigator.of(ctx).pop(t.id),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
    if (chosen == null) return;
    if (chosen == '__TAKEAWAY__') {
      ref.read(posCartProvider.notifier).setTable('Mang về', tableId: null);
    } else {
      final tbl = ref.read(tablesProvider).findById(chosen);
      if (tbl != null) {
        if (tbl.isOccupied && ref.read(posCartProvider).items.isEmpty) {
          ref.read(posCartProvider.notifier).loadFromTable(tbl);
        } else {
          ref.read(posCartProvider.notifier).setTable(tbl.name, tableId: tbl.id);
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final products = ref.watch(productsProvider);
    final cart = ref.watch(posCartProvider);
    final cs = Theme.of(context).colorScheme;

    _syncTakeawayControllers(cart);

    final categories = <String>{_bestSellerCategory, 'Tất cả'};
    for (final p in products.items) {
      final cat = p.categoryName?.trim() ?? '';
      if (!p.isTimed && cat.isNotEmpty && cat.toLowerCase() != 'phòng vip') {
        categories.add(cat);
      }
    }
    final catList = categories.toList();
    final visibleProducts = _filterProducts(products.items);
    final previous = cart.items.where((e) => e.sentToKitchen).toList();
    final width = MediaQuery.sizeOf(context).width;
    final compact = width < 380 || MediaQuery.textScalerOf(context).scale(14) > 17;

    return AbsorbPointer(absorbing: _savingTable || _savingTakeaway, child: LayoutBuilder(
      builder: (context, bounds) => Column(children: [
        ConstrainedBox(
          constraints: BoxConstraints(maxHeight: bounds.maxHeight * .54),
          child: SingleChildScrollView(
            child: Column(children: [
        // Chuyển đổi nhanh 2 chế độ: 🍽️ Tại bàn vs 🛍️ Mang về
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
          child: Row(
            children: [
              Expanded(
                child: SegmentedButton<String>(
                  style: SegmentedButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    selectedBackgroundColor: cs.primary,
                    selectedForegroundColor: Colors.white,
                  ),
                  segments: const [
                    ButtonSegment<String>(
                      value: 'DINE_IN',
                      label: Text(
                        '🍽️ Tại bàn',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                        ),
                      ),
                    ),
                    ButtonSegment<String>(
                      value: 'TAKEAWAY',
                      label: Text(
                        '🛍️ Mang về',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                        ),
                      ),
                    ),
                  ],
                  selected: {cart.orderType},
                  onSelectionChanged: cart.savedBill ? null : (sel) {
                    ref.read(posCartProvider.notifier).setOrderType(sel.first);
                    if (sel.first == 'TAKEAWAY') {
                      setState(() => _takeawayBarExpanded = true);
                    }
                  },
                ),
              ),
              const SizedBox(width: 8),
              // Nút ⚡ Nhập món nhanh (Quick Dish)
              if (compact)
                IconButton.filledTonal(
                  tooltip: 'Món nhanh', onPressed: _openQuickCustomDishSheet,
                  icon: const Icon(Icons.bolt_rounded),
                )
              else FilledButton.tonalIcon(
                onPressed: _openQuickCustomDishSheet,
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 10,
                  ),
                ),
                icon: Icon(Icons.bolt_rounded, size: 18, color: cs.primary),
                label: Text(
                  'Món nhanh',
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 12.5,
                    color: cs.primary,
                  ),
                ),
              ),
            ],
          ),
        ),

        // Thanh tìm kiếm không dấu + viết tắt (VD: "bc" -> Ba chỉ, "nam" -> Nầm bò) + Quét mã
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 6),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchCtrl,
                  textInputAction: TextInputAction.search,
                  onChanged: _onSearchChanged,
                  onSubmitted: (q) => _onSearchSubmitted(q, visibleProducts),
                  decoration: InputDecoration(
                    hintText: 'Tìm món hoặc mã món',
                    prefixIcon: const Icon(Icons.search, size: 20),
                    suffixIcon: _searchQuery.isNotEmpty
                        ? IconButton(
                            icon: const Icon(Icons.clear, size: 18),
                            onPressed: () {
                              _searchCtrl.clear();
                              setState(() => _searchQuery = '');
                            },
                          )
                        : null,
                    isDense: true,
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 10,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filledTonal(
                tooltip: 'Quét mã vạch',
                onPressed: _scanBarcode,
                icon: const Icon(Icons.qr_code_scanner_rounded),
              ),
            ],
          ),
        ),

        // Banner Tại bàn HOẶC Thanh thông tin Mang về (có thể thu gọn/mở rộng)
        if (!cart.isTakeaway)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: InkWell(
              onTap: _pickTableForPos,
              borderRadius: BorderRadius.circular(10),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                decoration: BoxDecoration(
                  color: cart.activeTableId != null
                      ? cs.primary.withOpacity(0.1)
                      : Colors.grey.shade100,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: cart.activeTableId != null
                        ? cs.primary.withOpacity(0.45)
                        : Colors.grey.shade300,
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.table_restaurant_rounded,
                      size: 18,
                      color: cart.activeTableId != null
                          ? cs.primary
                          : Colors.grey.shade700,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Đang gọi món: ${cart.tableName}',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                          color: cart.activeTableId != null
                              ? cs.primary
                              : Colors.grey.shade800,
                        ),
                      ),
                    ),
                    Text(
                      'Đổi bàn',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: cs.primary,
                      ),
                    ),
                    Icon(Icons.chevron_right, size: 18, color: cs.primary),
                  ],
                ),
              ),
            ),
          )
        else
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Container(
              decoration: BoxDecoration(
                color: cs.primary.withOpacity(0.07),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: cs.primary.withOpacity(0.35)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: () => setState(
                      () => _takeawayBarExpanded = !_takeawayBarExpanded,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      child: Row(
                        children: [
                          Icon(
                            Icons.takeout_dining_rounded,
                            size: 18,
                            color: cs.primary,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              '🛍️ Mang về (${cart.takeawayCode ?? 'MV'})'
                              '${cart.recipientName.isNotEmpty ? ' • ${cart.recipientName}' : ''}'
                              '${cart.recipientPhone.isNotEmpty ? ' (${cart.recipientPhone})' : ''}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 12.5,
                                color: cs.primary,
                              ),
                            ),
                          ),
                          Text(
                            _takeawayBarExpanded ? 'Thu gọn' : 'Người nhận / Đóng gói',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w600,
                              color: cs.primary,
                            ),
                          ),
                          Icon(
                            _takeawayBarExpanded
                                ? Icons.expand_less
                                : Icons.expand_more,
                            size: 18,
                            color: cs.primary,
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (_takeawayBarExpanded)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(10, 0, 10, 10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _recipientNameCtrl,
                                  onChanged: (v) => ref
                                      .read(posCartProvider.notifier)
                                      .setTakeawayInfo(recipientName: v),
                                  decoration: const InputDecoration(
                                    labelText: 'Tên người nhận',
                                    isDense: true,
                                    filled: true,
                                    fillColor: Colors.white,
                                    border: OutlineInputBorder(),
                                    contentPadding: EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 8,
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: TextField(
                                  controller: _recipientPhoneCtrl,
                                  keyboardType: TextInputType.phone,
                                  onChanged: (v) => ref
                                      .read(posCartProvider.notifier)
                                      .setTakeawayInfo(recipientPhone: v),
                                  decoration: const InputDecoration(
                                    labelText: 'SĐT nhận hàng',
                                    isDense: true,
                                    filled: true,
                                    fillColor: Colors.white,
                                    border: OutlineInputBorder(),
                                    contentPadding: EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 8,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          TextField(
                            controller: _packagingNoteCtrl,
                            onChanged: (v) => ref
                                .read(posCartProvider.notifier)
                                .setTakeawayInfo(packagingNote: v),
                            decoration: const InputDecoration(
                              labelText: 'Ghi chú đóng gói',
                              hintText: 'VD: Đóng hộp riêng, nhiều rau...',
                              isDense: true,
                              filled: true,
                              fillColor: Colors.white,
                              border: OutlineInputBorder(),
                              contentPadding: EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 8,
                              ),
                            ),
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 6,
                            runSpacing: 4,
                            children: quickPackagingTags.map((tag) {
                              final selected = cart.packagingNote.contains(tag);
                              return FilterChip(
                                label: Text(
                                  tag,
                                  style: const TextStyle(fontSize: 11.5),
                                ),
                                selected: selected,
                                visualDensity: VisualDensity.compact,
                                onSelected: (_) => ref
                                    .read(posCartProvider.notifier)
                                    .togglePackagingTag(tag),
                              );
                            }).toList(),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ),

        if (cart.dailyPercent > 0)
          Container(
            width: double.infinity, margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: Colors.green.shade50, borderRadius: BorderRadius.circular(12)),
            child: Text('Giảm tự động ${cart.dailyPercent}% · −${fmtMoney(cart.effectiveDiscount)}',
              style: TextStyle(color: Colors.green.shade900, fontWeight: FontWeight.w700)),
          ),
        if (previous.isNotEmpty)
          Container(
            margin: const EdgeInsets.fromLTRB(12, 4, 12, 4),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            decoration: BoxDecoration(color: cs.secondaryContainer, borderRadius: BorderRadius.circular(14)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Đã gọi · ${previous.fold<int>(0, (n, e) => n + e.qty)} phần',
                style: TextStyle(color: cs.onSecondaryContainer, fontWeight: FontWeight.bold)),
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .10),
                child: SingleChildScrollView(child: Column(children: [
                  for (final item in previous)
                    Row(children: [
                      Expanded(child: Text('${item.qty} × ${item.product.name}', maxLines: 2, overflow: TextOverflow.ellipsis)),
                      Text(fmtMoney(item.lineTotal)),
                    ]),
                ])),
              ),
            ]),
          ),
        // Lọc nhóm thực đơn (⭐ Bán chạy đứng đầu tiên)
        if (catList.length > 1)
          SizedBox(
            height: 42,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(12, 6, 12, 2),
              itemCount: catList.length,
              separatorBuilder: (_, __) => const SizedBox(width: 6),
              itemBuilder: (_, i) {
                final cat = catList[i];
                final sel = _selectedCategory == cat;
                return ChoiceChip(
                  label: Text(
                    cat,
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight:
                          sel || cat == _bestSellerCategory
                              ? FontWeight.w700
                              : FontWeight.normal,
                    ),
                  ),
                  selected: sel,
                  visualDensity: VisualDensity.compact,
                  onSelected: (_) => setState(() => _selectedCategory = cat),
                );
              },
            ),
          ),

        if (products.fromCache)
          Container(
            width: double.infinity,
            color: Colors.amber.shade50,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 3),
            child: const Text(
              'Đang xem thực đơn đã lưu trên máy.',
              style: TextStyle(fontSize: 11),
            ),
          ),

            ]),
          ),
        ),
        // Lưới thực đơn chọn nhanh 1 chạm (Badge x2 + nút - / + trực tiếp + icon tune)
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => ref.read(productsProvider.notifier).load(),
            child: products.loading && products.items.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : visibleProducts.isEmpty
                    ? Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              products.error ??
                                  'Không tìm thấy món phù hợp',
                              textAlign: TextAlign.center,
                            ),
                            const SizedBox(height: 10),
                            FilledButton.tonalIcon(
                              onPressed: _openQuickCustomDishSheet,
                              icon: const Icon(Icons.bolt_rounded),
                              label: const Text('⚡ Nhập món nhanh'),
                            ),
                          ],
                        ),
                      )
                    : GridView.builder(
                        padding: const EdgeInsets.all(10),
                        gridDelegate:
                            SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: width >= 900 ? 5 : width >= 660 ? 4 : width >= 510 ? 3 : width < 320 ? 1 : 2,
                          mainAxisSpacing: 8,
                          crossAxisSpacing: 8,
                          mainAxisExtent: 162 + MediaQuery.textScalerOf(context).scale(68),
                        ),
                        itemCount: visibleProducts.length,
                        itemBuilder: (_, i) {
                          final p = visibleProducts[i];
                          final inCart = cart.items
                              .where((c) => c.product.id == p.id && !c.sentToKitchen)
                              .fold<int>(0, (s, c) => s + c.qty);
                          return InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () =>
                                ref.read(posCartProvider.notifier).addProduct(p),
                            onLongPress: () => _openItemCustomization(p),
                            child: Card(
                              margin: EdgeInsets.zero,
                              color: inCart > 0
                                  ? cs.primary.withOpacity(0.05)
                                  : Colors.white,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(12),
                                side: inCart > 0
                                    ? BorderSide(color: cs.primary, width: 1.9)
                                    : BorderSide(color: cs.outlineVariant),
                              ),
                              child: Padding(
                                padding: const EdgeInsets.all(9),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    ClipRRect(
                                      borderRadius: BorderRadius.circular(9),
                                      child: SizedBox(
                                        width: double.infinity, height: 58,
                                        child: ColoredBox(
                                          color: cs.primaryContainer.withOpacity(.42),
                                          child: (p.imageUrl ?? '').startsWith('https://')
                                            ? Image.network(p.imageUrl!, fit: BoxFit.cover, cacheHeight: 180,
                                                errorBuilder: (_, __, ___) => Icon(Icons.restaurant, color: cs.primary))
                                            : Icon(Icons.restaurant, color: cs.primary),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(height: 6),
                                    Row(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Expanded(
                                          child: Text(
                                            p.name,
                                            maxLines: 2,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                              fontWeight: FontWeight.w700,
                                              fontSize: 13.5,
                                            ),
                                          ),
                                        ),
                                        if (inCart > 0) ...[
                                          const SizedBox(width: 4),
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 7,
                                              vertical: 2,
                                            ),
                                            decoration: BoxDecoration(
                                              color: cs.primary,
                                              borderRadius:
                                                  BorderRadius.circular(999),
                                            ),
                                            child: Text(
                                              'x$inCart',
                                              style: const TextStyle(
                                                color: Colors.white,
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ],
                                    ),
                                    const SizedBox(height: 3),
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            fmtMoney(p.price),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              color: cs.primary,
                                              fontWeight: FontWeight.w800,
                                              fontSize: 13.5,
                                            ),
                                          ),
                                        ),
                                        InkWell(
                                          onTap: () =>
                                              _openItemCustomization(p),
                                          borderRadius:
                                              BorderRadius.circular(8),
                                          child: Container(
                                            padding: const EdgeInsets.all(7),
                                            decoration: BoxDecoration(
                                              color: cs.primaryContainer
                                                  .withOpacity(0.55),
                                              borderRadius:
                                                  BorderRadius.circular(8),
                                            ),
                                            child: Icon(
                                              Icons.tune,
                                              size: 16,
                                              color: cs.primary,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                    const Spacer(),
                                    if (inCart > 0)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 4,
                                          vertical: 2,
                                        ),
                                        decoration: BoxDecoration(
                                          color: cs.primary.withOpacity(0.1),
                                          borderRadius:
                                              BorderRadius.circular(8),
                                        ),
                                        child: Row(
                                          mainAxisAlignment:
                                              MainAxisAlignment.spaceBetween,
                                          children: [
                                            InkWell(
                                              onTap: () => ref
                                                  .read(posCartProvider.notifier)
                                                  .decrementProduct(p.id),
                                              borderRadius:
                                                  BorderRadius.circular(6),
                                              child: Container(
                                                padding:
                                                    const EdgeInsets.all(11),
                                                decoration: BoxDecoration(
                                                  color: Colors.white,
                                                  borderRadius:
                                                      BorderRadius.circular(6),
                                                ),
                                                child: Icon(
                                                  Icons.remove,
                                                  size: 16,
                                                  color: cs.primary,
                                                ),
                                              ),
                                            ),
                                            Flexible(child: FittedBox(child: Text(
                                              'x$inCart',
                                              style: TextStyle(
                                                fontWeight: FontWeight.w800,
                                                fontSize: 13.5,
                                                color: cs.primary,
                                              ),
                                            ))),
                                            InkWell(
                                              onTap: () => ref
                                                  .read(posCartProvider.notifier)
                                                  .addProduct(p),
                                              borderRadius:
                                                  BorderRadius.circular(6),
                                              child: Container(
                                                padding:
                                                    const EdgeInsets.all(11),
                                                decoration: BoxDecoration(
                                                  color: cs.primary,
                                                  borderRadius:
                                                      BorderRadius.circular(6),
                                                ),
                                                child: const Icon(
                                                  Icons.add,
                                                  size: 16,
                                                  color: Colors.white,
                                                ),
                                              ),
                                            ),
                                          ],
                                        ),
                                      )
                                    else
                                      Row(
                                        children: [
                                          if (p.categoryName != null)
                                            Expanded(
                                              child: Text(
                                                p.categoryName!,
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: TextStyle(
                                                  fontSize: 11,
                                                  color: cs.onSurfaceVariant,
                                                ),
                                              ),
                                            ),
                                          const SizedBox(width: 4),
                                          Text(
                                            'Chạm +1',
                                            style: TextStyle(
                                              fontSize: 10.5,
                                              fontWeight: FontWeight.w600,
                                              color: cs.primary.withOpacity(0.8),
                                            ),
                                          ),
                                        ],
                                      ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        },
                      ),
          ),
        ),

        // Thanh giỏ hàng dưới cùng (hỗ trợ cả Tại bàn và Lưu Mang về / Thanh toán ngay)
        if (cart.items.isNotEmpty)
          Container(
            padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
            decoration: BoxDecoration(
              color: cs.primaryContainer,
              border: Border(top: BorderSide(color: cs.outlineVariant)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: InkWell(
                    onTap: _openCartSheet,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${cart.itemCount} món • ${cart.effectiveTableName}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: cs.onPrimaryContainer,
                          ),
                        ),
                        Text(
                          fmtMoney(cart.total),
                          style: TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w800,
                            color: cs.onPrimaryContainer,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (cart.isTakeaway) ...[
                  OutlinedButton(
                    onPressed: _savingTakeaway || cart.items.isEmpty ? null : _quickSaveTakeaway,
                    style: OutlinedButton.styleFrom(
                      backgroundColor: Colors.white,
                      visualDensity: VisualDensity.compact,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 10,
                      ),
                    ),
                    child: _savingTakeaway
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text(
                            'Lưu đơn',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                  ),
                  const SizedBox(width: 6),
                ],

                if (!cart.isTakeaway && cart.activeTableId != null) ...[
                  FilledButton(
                    onPressed: _savingTable || cart.items.isEmpty
                        ? null : _quickSaveTable,
                    style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10)),
                    child: Text(_savingTable ? 'Đang lưu…' : 'Gửi bếp'),
                  ),
                  const SizedBox(width: 6),
                ],
                FilledButton.icon(
                  onPressed: _openCartSheet,
                  style: FilledButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                  ),
                  icon: const Icon(Icons.shopping_cart_checkout, size: 18),
                  label: Text(
                    compact ? 'Giỏ' : (cart.isTakeaway ? 'Thanh toán' : 'Xem đơn'),
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ],
            ),
          ),
      ]),
    ));
  }
}

class _CartAndPaymentSheet extends ConsumerStatefulWidget {
  const _CartAndPaymentSheet({required this.onEditItem});
  final Future<void> Function(CartItem item) onEditItem;

  @override
  ConsumerState<_CartAndPaymentSheet> createState() =>
      _CartAndPaymentSheetState();
}

class _CartAndPaymentSheetState extends ConsumerState<_CartAndPaymentSheet> {
  String _method = 'CASH'; // CASH | VIETQR | CARD | DEBT
  final _discountCtrl = TextEditingController();
  final _surchargeCtrl = TextEditingController();
  final _surchargeNoteCtrl = TextEditingController();
  final _paidCtrl = TextEditingController();
  final _orderNoteCtrl = TextEditingController();
  bool _submitting = false;

  int _amountDue(CartState cart) {
    if (cart.isTakeaway && cart.activeTakeawayOrderId != null) {
      for (final order in ref.read(takeawayOrdersProvider).orders) {
        if (order.id == cart.activeTakeawayOrderId) {
          return (cart.total - order.paid).clamp(0, cart.total).toInt();
        }
      }
    }
    return cart.total;
  }

  @override
  void initState() {
    super.initState();
    final cart = ref.read(posCartProvider);
    _discountCtrl.text = initNumText(cart.discountValue);
    _surchargeCtrl.text = initNumText(cart.surcharge);
    _surchargeNoteCtrl.text = cart.surchargeNote;
    _paidCtrl.text = initNumText(_amountDue(cart));
    _orderNoteCtrl.text = cart.note;
  }

  @override
  void dispose() {
    _discountCtrl.dispose();
    _surchargeCtrl.dispose();
    _surchargeNoteCtrl.dispose();
    _paidCtrl.dispose();
    _orderNoteCtrl.dispose();
    super.dispose();
  }

  Future<void> _selectCustomer() async {
    final customers = ref.read(customersProvider).items;
    final picked = await showDialog<Customer?>(
      context: context,
      builder: (_) => SimpleDialog(
        title: const Text('Chọn khách hàng'),
        children: [
          SimpleDialogOption(
            onPressed: () => Navigator.of(context).pop(null),
            child: const Text('Khách lẻ (Không chọn)'),
          ),
          ...customers.map(
            (c) => SimpleDialogOption(
              onPressed: () => Navigator.of(context).pop(c),
              child: ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(c.name),
                subtitle: Text('${c.phone ?? ''} • Nợ: ${fmtMoney(c.debt)}'),
              ),
            ),
          ),
        ],
      ),
    );
    if (!mounted) return;
    ref.read(posCartProvider.notifier).setCustomer(picked);
  }

  String get _methodLabel {
    switch (_method) {
      case 'VIETQR':
        return 'VietQR';
      case 'CARD':
        return 'Thẻ';
      case 'DEBT':
        return 'Công nợ';
      default:
        return 'Tiền mặt';
    }
  }

  /// Lưu đơn Mang về (Gửi bếp) từ bottom sheet.
  Future<void> _saveTakeawayAndSendKitchen() async {
    final cart = ref.read(posCartProvider);
    if (cart.items.isEmpty) return;

    setState(() => _submitting = true);
    try {
      await _commitTakeaway(context, _orderNoteCtrl.text.trim(), sheet: true);
    } catch (error) {
      if (mounted) await _tableSaveError(context, error);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  /// Lưu bàn / Gửi bếp (lưu xuống SQLite bảng `dining_tables`).
  Future<void> _saveToTableAndSendKitchen() async {
    if (_submitting) return;
    final cart = ref.read(posCartProvider);
    if (cart.items.isEmpty) return;
    if (cart.isTakeaway) {
      await _saveTakeawayAndSendKitchen();
      return;
    }

    final tablesState = ref.read(tablesProvider);
    DiningTable? targetTable = cart.activeTableId != null
        ? tablesState.findById(cart.activeTableId!)
        : tablesState.findByName(cart.tableName);

    if (targetTable == null) {
      // Nếu đang là "Mang về", cho phép chọn nhanh bàn để lưu
      targetTable = await showDialog<DiningTable>(
        context: context,
        builder: (ctx) => SimpleDialog(
          title: const Text('Chọn bàn để lưu & gửi bếp'),
          children: tablesState.tables
              .map(
                (t) => SimpleDialogOption(
                  onPressed: () => Navigator.of(ctx).pop(t),
                  child: ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(
                      t.isTimedRoom
                          ? Icons.meeting_room_outlined
                          : Icons.table_restaurant_outlined,
                    ),
                    title: Text('${t.name} (${t.area})'),
                    subtitle: Text(t.isOccupied ? 'Đang phục vụ' : 'Trống'),
                  ),
                ),
              )
              .toList(),
        ),
      );
      if (targetTable == null) return;
    }

    if (!mounted) return;
    setState(() => _submitting = true);
    try {
      await _commitTable(context, targetTable, _orderNoteCtrl.text.trim(), sheet: true);
    } catch (error) {
      if (mounted) await _tableSaveError(context, error);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  VoidCallback _makePrintCallback({
    required Order order,
    required AppSettings settings,
    required ScaffoldMessengerState messenger,
  }) {
    final printer = ref.read(printerServiceProvider);
    final store = ref.read(currentStoreProvider);
    return () {
      unawaited(() async {
        final ok = await printer.printReceipt(
          order: order,
          store: store,
          paper80: settings.paper80,
          macAddress: settings.printerMac,
        );
        messenger.showSnackBar(
          SnackBar(
            content: Text(
              ok
                  ? '🖨️ Đã gửi lệnh in hóa đơn ${formatPaidBillCode(order.code)}'
                  : 'Chưa kết nối máy in Bluetooth trong Cài đặt',
            ),
          ),
        );
      }());
    };
  }

  Future<void> _postPaymentCleanup(
    Order paidOrder,
    String? activeTableId,
    String? activeTakeawayOrderId,
  ) async {
    // Tự động phát hành HĐĐT nếu đã bật NĐ70 autoIssue
    if (ref.read(einvoiceProvider).config.autoIssue) {
      await ref.read(einvoiceProvider.notifier).issueForOrder(paidOrder);
    }
    if (activeTableId != null) {
      try {
        if (ref.read(settingsProvider).standaloneMode || paidOrder.isOfflinePending) {
          await ref.read(tablesProvider.notifier).clearTable(activeTableId);
        } else {
          await ref.read(tablesProvider.notifier).load();
        }
      } catch (_) {}
    }
    if (activeTakeawayOrderId != null) {
      await ref
          .read(takeawayOrdersProvider.notifier)
          .removeTakeawayOrder(activeTakeawayOrderId);
    }
    await ref.read(liveMoneyProvider.notifier).refresh();
  }

  Future<void> _checkoutOfflineOrStandalone({
    required CartState cart,
    required String clientId,
    required String? storeId,
    required int payAmount,
    required Map<String, dynamic> orderPayload,
  }) async {
    final settings = ref.read(settingsProvider);
    final suffix = DateTime.now().millisecondsSinceEpoch.toString();
    final shortCode = 'QT${suffix.substring(suffix.length - 6)}';
    final isVietQr = _method == 'VIETQR';
    final nowIso = DateTime.now().toIso8601String();
    final cartTableName = cart.isTakeaway ? null : cart.tableName;
    final cartTakeawayCode = cart.isTakeaway ? cart.takeawayCode : null;
    final cartItemCount = cart.itemCount;

    final offlinePayload = {
      ...orderPayload,
      'code': shortCode,
      if (cart.customer != null) 'customerName': cart.customer!.name,
      'subtotal': cart.subtotal,
      'total': cart.total,
      'paid': isVietQr ? 0 : payAmount,
      'debt': isVietQr ? cart.total : (cart.total - payAmount),
      'status': (isVietQr || _method == 'DEBT') ? 'PENDING_PAYMENT' : 'PAID',
      'paymentMethod': _method,
      'createdAt': nowIso,
    };

    await ref.read(localDbProvider).savePendingOrder(
          clientId: clientId,
          storeId: storeId,
          payload: offlinePayload,
        );
    await ref.read(syncProvider.notifier).refreshPendingCount();

    final localOrder = Order.fromJson(offlinePayload, offlinePending: true);
    if (!mounted) return;
    final rootNav = Navigator.of(context, rootNavigator: true);
    final messenger = ScaffoldMessenger.of(context);
    final printCallback = _makePrintCallback(
      order: localOrder,
      settings: settings,
      messenger: messenger,
    );

    if (isVietQr) {
      final qr = buildLocalVietQr(
        orderCode: localOrder.code,
        amount: cart.total,
        bankBin: settings.bankBin,
        bankName: settings.bankName,
        accountNo: settings.accountNo,
        accountName: settings.accountName,
      );
      if (!mounted) return;
      setState(() => _submitting = false);
      final paidOk = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) => VietQrPaymentDialog(
          order: localOrder,
          dynamicQr: qr,
          isLocalOrder: true,
          tableName: cartTableName,
          takeawayCode: cartTakeawayCode,
          itemCount: cartItemCount,
          onConfirmPayment: () async {
            await _postPaymentCleanup(
              localOrder,
              cart.activeTableId,
              cart.activeTakeawayOrderId,
            );
            ref.read(posCartProvider.notifier).clear();
          },
          onPrint: printCallback,
        ),
      );
      if (paidOk == true && mounted) {
        Navigator.of(context).pop();
      }
      return;
    }

    final staffName = ref.read(authProvider).user?.name ?? 'Nhân viên';
    final targetLabel = cart.effectiveTableName;
    await ref.read(notificationProvider.notifier).notify(
          'Đơn hàng mới #${localOrder.code} ($targetLabel)',
          '$staffName vừa tạo đơn #${localOrder.code} ($targetLabel) • ${fmtMoney(cart.total)} • $_methodLabel',
          type: 'order',
        );
    await SystemNotificationService.instance.showOrderAlert(
      orderCode: localOrder.code,
      total: cart.total,
      tableName: targetLabel,
      staffName: staffName,
    );
    if (_method != 'DEBT' && payAmount > 0) {
      await SystemNotificationService.instance.showPaymentAlert(
        amount: payAmount,
        orderCode: localOrder.code,
        tableName: targetLabel,
        method: _methodLabel,
      );
    }

    if (settings.autoPrint && settings.printerMac != null) {
      await ref.read(printerServiceProvider).printReceipt(
            order: localOrder,
            store: ref.read(currentStoreProvider),
            paper80: settings.paper80,
            macAddress: settings.printerMac,
          );
    }

    await _postPaymentCleanup(
      localOrder,
      cart.activeTableId,
      cart.activeTakeawayOrderId,
    );
    ref.read(posCartProvider.notifier).clear();
    if (mounted) {
      Navigator.of(context).pop();
      if (_method == 'CASH' || _method == 'CARD') {
        final overlayCtx = rootNav.overlay?.context;
        if (overlayCtx != null && overlayCtx.mounted) {
          unawaited(
            showPaidBillDialog(
              overlayCtx,
              orderCode: localOrder.code,
              amount: payAmount > 0 ? payAmount : cart.total,
              method: _method,
              tableName: cartTableName,
              takeawayCode: cartTakeawayCode,
              itemCount: cartItemCount,
              onPrint: printCallback,
            ),
          );
        }
      } else {
        messenger.showSnackBar(
          SnackBar(
            backgroundColor:
                settings.standaloneMode ? Colors.green.shade700 : Colors.orange,
            content: Text(
              settings.standaloneMode
                  ? 'Đã ghi nhận đơn ${localOrder.code}'
                  : 'Đã lưu đơn Offline ${localOrder.code}! Đơn sẽ tự đồng bộ khi có mạng.',
            ),
          ),
        );
      }
    }
  }

  Future<void> _checkout() async {
    final cart = ref.read(posCartProvider);
    if (cart.items.isEmpty) return;

    if (_method == 'DEBT' && cart.customer == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Vui lòng chọn khách hàng để ghi công nợ')),
      );
      return;
    }

    if (_submitting) return;
    if ((_method == 'CASH' && parseMoneyInput(_paidCtrl.text) < _amountDue(cart)) ||
        (_method == 'VIETQR' && _amountDue(cart) <= 0)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Vui lòng kiểm tra lại số tiền thanh toán.')),
      );
      return;
    }

    setState(() => _submitting = true);
    final clientId = const Uuid().v4();
    final storeId = ref.read(selectedStoreIdProvider);
    final paidInput = _method == 'DEBT' ? 0 : parseMoneyInput(_paidCtrl.text);
    final payAmount = _method == 'CASH'
        ? (paidInput >= _amountDue(cart) ? _amountDue(cart) : paidInput)
        : (_method == 'DEBT' ? 0 : _amountDue(cart));
    final cartTableName = cart.isTakeaway ? null : cart.tableName;
    final cartTakeawayCode = cart.isTakeaway ? cart.takeawayCode : null;
    final cartItemCount = cart.itemCount;

    final orderPayload = {
      'clientId': clientId,
      if (storeId != null) 'storeId': storeId,
      if (cart.customer != null) 'customerId': cart.customer!.id,
      'orderType': cart.orderType,
      if (cart.isTakeaway && (cart.takeawayCode ?? '').isNotEmpty)
        'takeawayCode': cart.takeawayCode,
      if (cart.isTakeaway && cart.recipientName.trim().isNotEmpty)
        'recipientName': cart.recipientName.trim(),
      if (cart.isTakeaway && cart.recipientPhone.trim().isNotEmpty)
        'recipientPhone': cart.recipientPhone.trim(),
      if (cart.isTakeaway && cart.packagingNote.trim().isNotEmpty)
        'packagingNote': cart.packagingNote.trim(),
      'tableName': cart.effectiveTableName,
      if (!cart.isTakeaway && cart.activeTableId != null) 'tableId': cart.activeTableId,
      'expectedDailyPercent': cart.dailyPercent,
      'discountType': cart.discountType,
      if (cart.isPercentDiscount) 'discountPercent': cart.discountValue,
      'discount': cart.effectiveDiscount,
      if (cart.surcharge > 0) 'surcharge': cart.surcharge,
      if (cart.surchargeNote.trim().isNotEmpty)
        'surchargeNote': cart.surchargeNote.trim(),
      'note': _orderNoteCtrl.text.trim(),
      'items': cart.items.map((e) => e.toOrderItem().toJson()).toList(),
    };

    final settings = ref.read(settingsProvider);
    if (settings.standaloneMode) {
      try {
        await _checkoutOfflineOrStandalone(
          cart: cart,
          clientId: clientId,
          storeId: storeId,
          payAmount: payAmount,
          orderPayload: orderPayload,
        );
      } finally {
        if (mounted) setState(() => _submitting = false);
      }
      return;
    }

    try {
      final api = ref.read(apiClientProvider);
      final existingId = cart.isTakeaway ? cart.activeTakeawayOrderId : null;
      final reuse = existingId != null && !existingId.startsWith('ta-');
      Order order;
      final tableId = cart.activeTableId;
      if (!cart.isTakeaway && tableId != null && cart.savedBill) {
        final id = cart.savedTableOrderId;
        if (id == null || ref.read(tablesProvider).findById(tableId)?.activeOrderId != id) {
          throw StateError('Bàn đã đổi khách. Hãy mở lại bàn.');
        }
        final added = cart.items.where((item) => !item.sentToKitchen).toList();
        final result = added.isEmpty
            ? await api.get('/orders/$id')
            : await api.post('/orders/$id/items', {
                'items': added.map((item) => item.toOrderItem().toJson()).toList(),
                'sendToKitchen': true,
              });
        order = Order.fromJson(asMap(result.data));
        if (added.isNotEmpty) {
          await ref.read(tablesProvider.notifier).load();
          final current = ref.read(tablesProvider).findById(tableId);
          if (current?.activeOrderId == id) ref.read(posCartProvider.notifier).loadFromTable(current!);
        }
      } else if (reuse && cart.items.any((e) => !e.sentToKitchen)) {
        order = await ref.read(takeawayOrdersProvider.notifier)
            .saveTakeawayOrder(cart: cart, orderNote: _orderNoteCtrl.text.trim());
        ref.read(posCartProvider.notifier).loadFromTakeawayOrder(order);
      } else {
        final orderRes = reuse
            ? await api.get('/orders/$existingId')
            : await api.post('/orders', orderPayload);
        order = Order.fromJson(asMap(orderRes.data));
      }
      if (!cart.isTakeaway && tableId != null && !cart.savedBill) {
        await ref.read(tablesProvider.notifier).load();
        final current = ref.read(tablesProvider).findById(tableId);
        if (current?.activeOrderId == order.id) ref.read(posCartProvider.notifier).loadFromTable(current!);
      }
      if (!cart.isTakeaway && (order.status == 'PAID' || order.subtotal != cart.subtotal ||
          order.dailyPercent != cart.dailyPercent || order.paid != 0)) {
        throw StateError('Bill đã thay đổi. Kiểm tra lại trước khi thanh toán.');
      }
      if (cart.isTakeaway) {
        if (order.id.isEmpty || order.status == 'PAID' ||
            order.subtotal != cart.subtotal) {
          await ref.read(takeawayOrdersProvider.notifier).load();
          throw StateError('Đơn đã thay đổi. Vui lòng kiểm tra lại trong Đơn mang về.');
        }
        if (!reuse) ref.read(posCartProvider.notifier).loadFromTakeawayOrder(order);
        if (!reuse && existingId != null) {
          await ref.read(takeawayOrdersProvider.notifier).removeTakeawayOrder(existingId);
        }
      }
      if (!mounted) return;
      final rootNav = Navigator.of(context, rootNavigator: true);
      final messenger = ScaffoldMessenger.of(context);
      final printCallback = _makePrintCallback(
        order: order,
        settings: settings,
        messenger: messenger,
      );

      if (_method == 'VIETQR') {
        VietQrResult qr;
        try {
          final qrRes = await api.post('/orders/${order.id}/vietqr', {
            'amount': _amountDue(cart),
            'settle': true,
            'discount': cart.effectiveDiscount,
            'discountType': 'AMOUNT',
            if (cart.surcharge > 0) 'surcharge': cart.surcharge,
            if (cart.surchargeNote.trim().isNotEmpty)
              'surchargeNote': cart.surchargeNote.trim(),
          });
          qr = VietQrResult.fromJson(asMap(qrRes.data));
          if (qr.qrString.isEmpty) {
            qr = buildLocalVietQr(
              orderCode: order.code,
              amount: _amountDue(cart),
              bankBin: settings.bankBin,
              bankName: settings.bankName,
              accountNo: settings.accountNo,
              accountName: settings.accountName,
            );
          }
        } catch (_) {
          if (cart.isTakeaway || tableId != null || cart.dailyPercent > 0) rethrow;
          qr = buildLocalVietQr(
            orderCode: order.code,
            amount: _amountDue(cart),
            bankBin: settings.bankBin,
            bankName: settings.bankName,
            accountNo: settings.accountNo,
            accountName: settings.accountName,
          );
        }
        if (!mounted) return;
        setState(() => _submitting = false);
        final paidOk = await showDialog<bool>(
          context: context,
          barrierDismissible: false,
          builder: (_) => VietQrPaymentDialog(
            order: order,
            dynamicQr: qr,
            tableName: cartTableName,
            takeawayCode: cartTakeawayCode,
            itemCount: cartItemCount,
            onConfirmPayment: () async {
              await _postPaymentCleanup(
                order,
                cart.activeTableId,
                cart.activeTakeawayOrderId,
              );
              ref.read(posCartProvider.notifier).clear();
            },
            onPrint: printCallback,
          ),
        );
        if (paidOk == true && mounted) {
          Navigator.of(context).pop();
        }
        return;
      }

      final result = await api.post('/orders/${order.id}/pay', {
        'expectedTotal': order.total,
        'settle': true,
        'discount': cart.effectiveDiscount,
        'discountType': 'AMOUNT',
        if (cart.surcharge > 0) 'surcharge': cart.surcharge,
        if (cart.surchargeNote.trim().isNotEmpty)
          'surchargeNote': cart.surchargeNote.trim(),
        'method': _method,
        'amount': _method == 'DEBT' ? _amountDue(cart) : payAmount,
      });
      order = Order.fromJson(asMap(result.data));
      if (order.status != 'PAID') throw StateError('Đơn chưa thanh toán hết');

      final staffName = ref.read(authProvider).user?.name ?? 'Nhân viên';
      final targetLabel = cart.effectiveTableName;
      await ref.read(notificationProvider.notifier).notify(
            'Đơn hàng mới #${order.code} ($targetLabel)',
            '$staffName vừa tạo đơn #${order.code} ($targetLabel) • ${fmtMoney(order.total)} • $_methodLabel',
            type: 'order',
          );
      await SystemNotificationService.instance.showOrderAlert(
        orderCode: order.code,
        total: order.total,
        tableName: targetLabel,
        staffName: staffName,
      );
      if (_method != 'DEBT' && payAmount > 0) {
        await SystemNotificationService.instance.showPaymentAlert(
          amount: payAmount,
          orderCode: order.code,
          tableName: targetLabel,
          method: _method == 'VIETQR' ? settings.bankName : _methodLabel,
          accountNo: settings.accountNo,
        );
      }

      if (settings.autoPrint && settings.printerMac != null) {
        await ref.read(printerServiceProvider).printReceipt(
              order: order,
              store: ref.read(currentStoreProvider),
              paper80: settings.paper80,
              macAddress: settings.printerMac,
            );
      }

      await _postPaymentCleanup(
        order,
        cart.activeTableId,
        cart.activeTakeawayOrderId,
      );
      ref.read(posCartProvider.notifier).clear();
      if (mounted) {
        Navigator.of(context).pop();
        if (_method == 'CASH' || _method == 'CARD') {
          final overlayCtx = rootNav.overlay?.context;
          if (overlayCtx != null && overlayCtx.mounted) {
            unawaited(
              showPaidBillDialog(
                overlayCtx,
                orderCode: order.code,
                amount: payAmount > 0 ? payAmount : order.total,
                method: _method,
                tableName: cartTableName,
                takeawayCode: cartTakeawayCode,
                itemCount: cartItemCount,
                onPrint: printCallback,
              ),
            );
          }
        } else {
          messenger.showSnackBar(
            SnackBar(
              backgroundColor: Colors.green.shade700,
              content: Text('Đã ghi công nợ đơn ${order.code}'),
            ),
          );
        }
      }
    } catch (e) {
      if (!cart.isTakeaway && cart.activeTableId == null && cart.dailyPercent == 0 && isNetworkError(e)) {
        await _checkoutOfflineOrStandalone(
          cart: cart,
          clientId: clientId,
          storeId: storeId,
          payAmount: payAmount,
          orderPayload: orderPayload,
        );
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cart = ref.watch(posCartProvider);
    final tables = ref.watch(tablesProvider).tables;
    final paidInput = parseMoneyInput(_paidCtrl.text);
    final change = paidInput - _amountDue(cart);
    final dropdownOptions = [
      'Mang về',
      ...tables.map((t) => t.name),
    ];
    final currentTableVal = dropdownOptions.contains(cart.tableName)
        ? cart.tableName
        : 'Mang về';

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.92,
      maxChildSize: 0.96,
      builder: (_, scrollCtrl) => Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
            child: Row(
              children: [
                const Expanded(
                  child: Text(
                    'Giỏ hàng & Thanh toán',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                  ),
                ),
                TextButton(
                  onPressed: () {
                    ref.read(posCartProvider.notifier).clear();
                    Navigator.of(context).pop();
                  },
                  child: const Text(
                    'Xóa hết',
                    style: TextStyle(color: Colors.red),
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
                // Thông tin Mang về (khi chọn chế độ Mang về)
                if (cart.isTakeaway) ...[
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: Theme.of(context)
                          .colorScheme
                          .primary
                          .withOpacity(0.08),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: Theme.of(context)
                            .colorScheme
                            .primary
                            .withOpacity(0.35),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              Icons.takeout_dining_rounded,
                              size: 18,
                              color: Theme.of(context).colorScheme.primary,
                            ),
                            const SizedBox(width: 6),
                            Text(
                              '🛍️ ĐƠN MANG VỀ • ${cart.takeawayCode ?? 'MV'}',
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                color: Theme.of(context).colorScheme.primary,
                              ),
                            ),
                          ],
                        ),
                        if (cart.recipientName.isNotEmpty ||
                            cart.recipientPhone.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(
                            'Người nhận: ${cart.recipientName.isEmpty ? 'Khách lẻ' : cart.recipientName}'
                            '${cart.recipientPhone.isNotEmpty ? ' • ${cart.recipientPhone}' : ''}',
                            style: const TextStyle(fontSize: 12.5),
                          ),
                        ],
                        if (cart.packagingNote.isNotEmpty) ...[
                          const SizedBox(height: 3),
                          Text(
                            'Đóng gói: ${cart.packagingNote}',
                            style: const TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                ] else ...[
                  // Chọn bàn
                  Row(
                    children: [
                      const Icon(Icons.table_restaurant_outlined, size: 18),
                      const SizedBox(width: 6),
                      const Text(
                        'Bàn / Phòng:',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          value: currentTableVal,
                          isDense: true,
                          decoration: const InputDecoration(
                            border: OutlineInputBorder(),
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 8,
                            ),
                          ),
                          items: dropdownOptions
                              .map(
                                (t) => DropdownMenuItem<String>(
                                  value: t,
                                  child: Text(t),
                                ),
                              )
                              .toList(),
                          onChanged: (val) {
                            if (val == null) return;
                            final tbl =
                                ref.read(tablesProvider).findByName(val);
                            ref
                                .read(posCartProvider.notifier)
                                .setTable(val, tableId: tbl?.id);
                          },
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                ],
                // Khách hàng
                ListTile(
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                    side: BorderSide(color: Theme.of(context).dividerColor),
                  ),
                  leading: const Icon(Icons.person_outline),
                  title: Text(cart.customer?.name ?? 'Khách lẻ'),
                  subtitle: cart.customer?.phone != null
                      ? Text(cart.customer!.phone!)
                      : const Text('Chạm để chọn khách hàng'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: _selectCustomer,
                ),
                const SizedBox(height: 10),
                // Danh sách món kèm Modifiers / Ghi chú bếp
                ...cart.items.map(
                  (item) => Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      onTap: () async {
                        await widget.onEditItem(item);
                        _paidCtrl.text = '${_amountDue(ref.read(posCartProvider))}';
                      },
                      title: Row(
                        children: [
                          Expanded(
                            child: Text(
                              item.product.name,
                              style: const TextStyle(fontWeight: FontWeight.w600),
                            ),
                          ),
                          if (item.sentToKitchen)
                            Text(
                              'Đã gọi',
                              style: TextStyle(
                                fontSize: 11,
                                color: Colors.green.shade700,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                        ],
                      ),
                      subtitle: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            item.isTimed
                                ? 'Tính giờ ${item.timedMinutes}p (làm tròn ${item.roundingMinutes}p) = ${fmtMoney(item.lineTotal)}'
                                : '${fmtMoney(item.unitPriceWithModifiers)} x ${item.qty} = ${fmtMoney(item.lineTotal)}',
                          ),
                          if (item.modifiers.isNotEmpty)
                            Text(
                              item.modifiers
                                  .map((m) => m.displayLabel)
                                  .join(' • '),
                              style: TextStyle(
                                fontSize: 11.5,
                                color: Theme.of(context).colorScheme.primary,
                              ),
                            ),
                          if (item.note.isNotEmpty)
                            Text(
                              'Ghi chú bếp: ${item.note}',
                              style: const TextStyle(
                                fontSize: 11.5,
                                fontStyle: FontStyle.italic,
                              ),
                            ),
                        ],
                      ),
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            icon: const Icon(Icons.remove_circle_outline),
                            onPressed: () {
                              ref
                                  .read(posCartProvider.notifier)
                                  .updateQty(item.lineId, item.qty - 1);
                              _paidCtrl.text =
                                  '${_amountDue(ref.read(posCartProvider))}';
                            },
                          ),
                          Text(
                            '${item.qty}',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          IconButton(
                            icon: const Icon(Icons.add_circle_outline),
                            onPressed: () {
                              ref
                                  .read(posCartProvider.notifier)
                                  .updateQty(item.lineId, item.qty + 1);
                              _paidCtrl.text =
                                  '${_amountDue(ref.read(posCartProvider))}';
                            },
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _orderNoteCtrl,
                  onChanged: (v) =>
                      ref.read(posCartProvider.notifier).setNote(v),
                  decoration: const InputDecoration(
                    labelText: 'Ghi chú đơn hàng',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                if (cart.dailyPercent > 0)
                  Text('Khuyến mại ${cart.dailyPercent}% · −${fmtMoney(cart.effectiveDiscount)}',
                    style: TextStyle(color: Colors.green.shade800, fontWeight: FontWeight.bold))
                else
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.grey.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.grey.shade300),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          const Text(
                            'Giảm giá:',
                            style: TextStyle(fontWeight: FontWeight.w600),
                          ),
                          const SizedBox(width: 8),
                          ToggleButtons(
                            isSelected: [
                              cart.isPercentDiscount,
                              !cart.isPercentDiscount,
                            ],
                            onPressed: (idx) {
                              ref
                                  .read(posCartProvider.notifier)
                                  .setDiscountType(idx == 0 ? 'PERCENT' : 'AMOUNT');
                              final next = ref.read(posCartProvider);
                              _discountCtrl.text = initNumText(next.discountValue);
                              _paidCtrl.text = initNumText(_amountDue(next));
                              setState(() {});
                            },
                            constraints: const BoxConstraints(
                              minWidth: 38,
                              minHeight: 32,
                            ),
                            borderRadius: BorderRadius.circular(8),
                            children: const [
                              Text('%', style: TextStyle(fontWeight: FontWeight.bold)),
                              Text('đ', style: TextStyle(fontWeight: FontWeight.bold)),
                            ],
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _discountCtrl,
                              keyboardType: TextInputType.number,
                              inputFormatters: const [
                                NoLeadingZeroNumberFormatter(),
                              ],
                              textAlign: TextAlign.right,
                              decoration: InputDecoration(
                                hintText: '0',
                                suffixText: cart.isPercentDiscount ? '%' : 'đ',
                                border: const OutlineInputBorder(),
                                isDense: true,
                                contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 8,
                                ),
                              ),
                              onChanged: (v) {
                                ref
                                    .read(posCartProvider.notifier)
                                    .setDiscountInput(parseMoneyInput(v));
                                final next = ref.read(posCartProvider);
                                _paidCtrl.text = initNumText(_amountDue(next));
                                setState(() {});
                              },
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          ...(cart.isPercentDiscount
                              ? [5, 10, 15, 20].map(
                                  (pct) => ChoiceChip(
                                    label: Text('$pct%'),
                                    selected: cart.discountValue == pct,
                                    visualDensity: VisualDensity.compact,
                                    onSelected: (_) {
                                      ref
                                          .read(posCartProvider.notifier)
                                          .setDiscountInput(pct);
                                      final next = ref.read(posCartProvider);
                                      _discountCtrl.text = '$pct';
                                      _paidCtrl.text = initNumText(_amountDue(next));
                                      setState(() {});
                                    },
                                  ),
                                )
                              : [10000, 20000, 50000].map(
                                  (amt) => ChoiceChip(
                                    label: Text('${amt ~/ 1000}k'),
                                    selected: cart.discountValue == amt,
                                    visualDensity: VisualDensity.compact,
                                    onSelected: (_) {
                                      ref
                                          .read(posCartProvider.notifier)
                                          .setDiscountInput(amt);
                                      final next = ref.read(posCartProvider);
                                      _discountCtrl.text = '$amt';
                                      _paidCtrl.text = initNumText(_amountDue(next));
                                      setState(() {});
                                    },
                                  ),
                                )),
                          if (cart.effectiveDiscount > 0)
                            Text(
                              '−${fmtMoney(cart.effectiveDiscount)}',
                              style: TextStyle(
                                fontWeight: FontWeight.bold,
                                color: Colors.green.shade700,
                                fontSize: 12.5,
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.amber.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.amber.shade200),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(
                            '➕ Phụ thu:',
                            style: TextStyle(
                              fontWeight: FontWeight.w600,
                              color: Colors.amber.shade900,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _surchargeCtrl,
                              keyboardType: TextInputType.number,
                              inputFormatters: const [
                                NoLeadingZeroNumberFormatter(),
                              ],
                              textAlign: TextAlign.right,
                              decoration: const InputDecoration(
                                hintText: '0',
                                suffixText: 'đ',
                                filled: true,
                                fillColor: Colors.white,
                                border: OutlineInputBorder(),
                                isDense: true,
                                contentPadding: EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 8,
                                ),
                              ),
                              onChanged: (v) {
                                ref
                                    .read(posCartProvider.notifier)
                                    .setSurcharge(parseMoneyInput(v));
                                final next = ref.read(posCartProvider);
                                _paidCtrl.text = initNumText(_amountDue(next));
                                setState(() {});
                              },
                            ),
                          ),
                          if (cart.surcharge > 0)
                            IconButton(
                              icon: const Icon(Icons.close, size: 18),
                              visualDensity: VisualDensity.compact,
                              onPressed: () {
                                ref
                                    .read(posCartProvider.notifier)
                                    .setSurcharge(0);
                                ref
                                    .read(posCartProvider.notifier)
                                    .setSurchargeNote('');
                                _surchargeCtrl.clear();
                                _surchargeNoteCtrl.clear();
                                final next = ref.read(posCartProvider);
                                _paidCtrl.text = initNumText(_amountDue(next));
                                setState(() {});
                              },
                            ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          ...[5000, 10000, 20000, 50000].map(
                            (amt) => ActionChip(
                              label: Text('+${amt ~/ 1000}k'),
                              visualDensity: VisualDensity.compact,
                              onPressed: () {
                                final nextVal = cart.surcharge + amt;
                                ref
                                    .read(posCartProvider.notifier)
                                    .setSurcharge(nextVal);
                                final next = ref.read(posCartProvider);
                                _surchargeCtrl.text = '$nextVal';
                                _paidCtrl.text = initNumText(_amountDue(next));
                                setState(() {});
                              },
                            ),
                          ),
                          if (cart.surcharge > 0)
                            Text(
                              '+${fmtMoney(cart.surcharge)}',
                              style: TextStyle(
                                fontWeight: FontWeight.bold,
                                color: Colors.amber.shade900,
                                fontSize: 12.5,
                              ),
                            ),
                        ],
                      ),
                      if (cart.surcharge > 0) ...[
                        const SizedBox(height: 8),
                        TextField(
                          controller: _surchargeNoteCtrl,
                          onChanged: (v) => ref
                              .read(posCartProvider.notifier)
                              .setSurchargeNote(v),
                          decoration: const InputDecoration(
                            hintText: 'Lý do phụ thu (VD: Mua thêm đồ, Đá/Khăn, Đóng hộp...)',
                            filled: true,
                            fillColor: Colors.white,
                            border: OutlineInputBorder(),
                            isDense: true,
                            contentPadding: EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 8,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                const Text(
                  'Phương thức thanh toán',
                  style: TextStyle(fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    ChoiceChip(
                      label: const Text('Tiền mặt'),
                      selected: _method == 'CASH',
                      onSelected: (_) => setState(() => _method = 'CASH'),
                    ),
                    ChoiceChip(
                      label: const Text('VietQR'),
                      selected: _method == 'VIETQR',
                      onSelected: (_) => setState(() => _method = 'VIETQR'),
                    ),
                    ChoiceChip(
                      label: const Text('Thẻ'),
                      selected: _method == 'CARD',
                      onSelected: (_) => setState(() => _method = 'CARD'),
                    ),
                    ChoiceChip(
                      label: const Text('Ghi nợ'),
                      selected: _method == 'DEBT',
                      onSelected: (_) => setState(() => _method = 'DEBT'),
                    ),
                  ],
                ),
                if (_method == 'CASH') ...[
                  const SizedBox(height: 12),
                  TextField(
                    controller: _paidCtrl,
                    keyboardType: TextInputType.number,
                    inputFormatters: const [NoLeadingZeroNumberFormatter()],
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(
                      labelText: 'Tiền khách đưa (VND)',
                      hintText: '0',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    children: [_amountDue(cart), 100000, 200000, 500000, 1000000]
                        .toSet()
                        .map(
                          (amt) => ActionChip(
                            label: Text(fmtNum(amt)),
                            onPressed: () {
                              _paidCtrl.text = '$amt';
                              setState(() {});
                            },
                          ),
                        )
                        .toList(),
                  ),
                  if (change > 0)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(
                        'Tiền thừa trả khách: ${fmtMoney(change)}',
                        style: TextStyle(
                          color: Colors.green.shade700,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                ],
                const SizedBox(height: 14),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Tạm tính:'),
                    Text(fmtMoney(cart.subtotal)),
                  ],
                ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Giảm giá:'),
                    Text('-${fmtMoney(cart.effectiveDiscount)}'),
                  ],
                ),
                const Divider(),
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  spacing: 8,
                  children: [
                    const Text(
                      'CẦN THANH TOÁN:',
                      style:
                          TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                    ),
                    Text(
                      fmtMoney(_amountDue(cart)),
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                        color: Theme.of(context).colorScheme.primary,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),

          // Nút Lưu bàn / Lưu Mang về (Gửi bếp) + Thanh toán ngay
          Padding(
            padding: EdgeInsets.fromLTRB(14, 8, 14, 14 + MediaQuery.paddingOf(context).bottom),
            child: Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _submitting || !cart.items.any((e) => !e.sentToKitchen) ? null : _saveToTableAndSendKitchen,
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    icon: Icon(
                      cart.isTakeaway
                          ? Icons.takeout_dining_outlined
                          : Icons.soup_kitchen_outlined,
                      size: 18,
                    ),
                    label: Text(
                      cart.isTakeaway
                          ? 'Lưu Mang về (Gửi bếp)'
                          : 'Lưu bàn / Gửi bếp',
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 12.5,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  flex: 2,
                  child: FilledButton(
                    onPressed: _submitting ? null : _checkout,
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    child: _submitting
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : Text(
                            _method == 'VIETQR'
                                ? 'VietQR (${fmtMoney(_amountDue(cart))})'
                                : 'Thanh toán ngay (${fmtMoney(_amountDue(cart))})',
                            style: const TextStyle(
                              fontSize: 14.5,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
