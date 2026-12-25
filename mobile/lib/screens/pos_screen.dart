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
import '../widgets/barcode_scanner_dialog.dart';
import '../widgets/vietqr_payment_dialog.dart';

class PosScreen extends ConsumerStatefulWidget {
  const PosScreen({super.key});

  @override
  ConsumerState<PosScreen> createState() => _PosScreenState();
}

class _PosScreenState extends ConsumerState<PosScreen> {
  final _searchCtrl = TextEditingController();
  Timer? _debounce;
  String _selectedCategory = 'Tất cả';

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      ref.read(productsProvider.notifier).load();
      ref.read(customersProvider.notifier).load();
      ref.read(tablesProvider.notifier).load();
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _onSearchChanged(String q) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      ref.read(productsProvider.notifier).load(query: q);
    });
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
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Đã thêm ${product.name} (${fmtMoney(product.price)})'),
          duration: const Duration(seconds: 2),
        ),
      );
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
    int rounding = existingItem?.roundingMinutes ?? product.roundingMinutes;
    int timedMinutes = existingItem?.timedMinutes ?? 60;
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
          final previewTotal = product.isTimed
              ? computeTimedCharge(
                  hourlyRate: product.price,
                  rawMinutes: timedMinutes,
                  roundingMinutes: rounding,
                )
              : (product.price + modsExtra) * qty;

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
                        product.isTimed
                            ? '${fmtMoney(product.price)}/giờ'
                            : fmtMoney(product.price),
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: Theme.of(ctx).colorScheme.primary,
                        ),
                      ),
                    ],
                  ),
                  const Divider(height: 20),
                  if (product.isTimed) ...[
                    const Text(
                      'Món / Phòng tính giờ — Làm tròn thời gian',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      children: [15, 30, 60].map((m) {
                        return ChoiceChip(
                          label: Text('Làm tròn $m phút'),
                          selected: rounding == m,
                          onSelected: (_) => setDlg(() => rounding = m),
                        );
                      }).toList(),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Text(
                          'Thời gian tạm tính:',
                          style: TextStyle(fontWeight: FontWeight.w600),
                        ),
                        const Spacer(),
                        IconButton(
                          icon: const Icon(Icons.remove_circle_outline),
                          onPressed: timedMinutes > 15
                              ? () => setDlg(() => timedMinutes -= 15)
                              : null,
                        ),
                        Text(
                          '$timedMinutes phút',
                          style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 15,
                          ),
                        ),
                        IconButton(
                          icon: const Icon(Icons.add_circle_outline),
                          onPressed: () => setDlg(() => timedMinutes += 15),
                        ),
                      ],
                    ),
                    Text(
                      'Sau làm tròn: ${computeRoundedMinutes(timedMinutes, rounding)} phút = ${fmtMoney(previewTotal)}',
                      style: TextStyle(
                        fontSize: 12,
                        color: Colors.deepPurple.shade700,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 12),
                  ] else ...[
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
                  ],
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
            timedMinutes: timedMinutes,
            roundingMinutes: rounding,
          );
    } else {
      ref.read(posCartProvider.notifier).addProduct(
            product,
            qty: qty,
            modifiers: selectedMods.toList(),
            note: noteText,
            timedMinutes: timedMinutes,
            roundingMinutes: rounding,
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
                      t.isTimedRoom
                          ? Icons.meeting_room_outlined
                          : Icons.table_restaurant_outlined,
                      color: t.isOccupied
                          ? Theme.of(context).colorScheme.primary
                          : null,
                    ),
                    title: Text('${t.name} (${t.area})'),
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

    final categories = <String>{'Tất cả'};
    for (final p in products.items) {
      if (p.categoryName != null && p.categoryName!.trim().isNotEmpty) {
        categories.add(p.categoryName!.trim());
      }
    }
    final catList = categories.toList();
    final visibleProducts = _selectedCategory == 'Tất cả'
        ? products.items
        : products.items
            .where((p) => p.categoryName == _selectedCategory)
            .toList();

    return Column(
      children: [
        // Thanh tìm kiếm + Quét mã vạch
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchCtrl,
                  onChanged: _onSearchChanged,
                  decoration: InputDecoration(
                    hintText: 'Tìm món nướng, lẩu, đồ uống, SKU...',
                    prefixIcon: const Icon(Icons.search),
                    suffixIcon: _searchCtrl.text.isNotEmpty
                        ? IconButton(
                            icon: const Icon(Icons.clear),
                            onPressed: () {
                              _searchCtrl.clear();
                              ref.read(productsProvider.notifier).load();
                            },
                          )
                        : null,
                    isDense: true,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton.tonalIcon(
                onPressed: _scanBarcode,
                icon: const Icon(Icons.qr_code_scanner),
                label: const Text('Quét'),
              ),
            ],
          ),
        ),

        // Banner chọn bàn đang phục vụ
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
        ),

        // Lọc nhóm thực đơn
        if (catList.length > 1)
          SizedBox(
            height: 44,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(12, 6, 12, 2),
              itemCount: catList.length,
              separatorBuilder: (_, __) => const SizedBox(width: 6),
              itemBuilder: (_, i) {
                final cat = catList[i];
                final sel = _selectedCategory == cat;
                return ChoiceChip(
                  label: Text(cat),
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
              'Chế độ Offline (SQLite) — Lưu bàn & bán hàng mượt 100%, tự đồng bộ khi có mạng.',
              style: TextStyle(fontSize: 11),
            ),
          ),

        // Lưới thực đơn
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => ref
                .read(productsProvider.notifier)
                .load(query: _searchCtrl.text),
            child: products.loading && products.items.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : visibleProducts.isEmpty
                    ? Center(
                        child: Text(
                          products.error ?? 'Chưa có món nào trong danh mục này',
                          textAlign: TextAlign.center,
                        ),
                      )
                    : GridView.builder(
                        padding: const EdgeInsets.all(10),
                        gridDelegate:
                            const SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: 2,
                          mainAxisSpacing: 8,
                          crossAxisSpacing: 8,
                          childAspectRatio: 1.12,
                        ),
                        itemCount: visibleProducts.length,
                        itemBuilder: (_, i) {
                          final p = visibleProducts[i];
                          final inCart = cart.items
                              .where((c) => c.product.id == p.id)
                              .fold<int>(0, (s, c) => s + c.qty);
                          return InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () {
                              if (p.isTimed) {
                                _openItemCustomization(p);
                              } else {
                                ref.read(posCartProvider.notifier).addProduct(p);
                              }
                            },
                            onLongPress: () => _openItemCustomization(p),
                            child: Card(
                              margin: EdgeInsets.zero,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(12),
                                side: inCart > 0
                                    ? BorderSide(color: cs.primary, width: 1.8)
                                    : BorderSide(color: cs.outlineVariant),
                              ),
                              child: Padding(
                                padding: const EdgeInsets.all(10),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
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
                                              fontWeight: FontWeight.w600,
                                              fontSize: 13.5,
                                            ),
                                          ),
                                        ),
                                        if (inCart > 0)
                                          CircleAvatar(
                                            radius: 12,
                                            backgroundColor: cs.primary,
                                            child: Text(
                                              '$inCart',
                                              style: const TextStyle(
                                                color: Colors.white,
                                                fontSize: 11,
                                                fontWeight: FontWeight.bold,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                    const SizedBox(height: 2),
                                    Row(
                                      children: [
                                        if (p.isTimed)
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 5,
                                              vertical: 1,
                                            ),
                                            decoration: BoxDecoration(
                                              color: Colors.deepPurple.shade50,
                                              borderRadius:
                                                  BorderRadius.circular(4),
                                            ),
                                            child: Text(
                                              'Tính giờ ${p.roundingMinutes}p',
                                              style: TextStyle(
                                                fontSize: 10,
                                                color:
                                                    Colors.deepPurple.shade700,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          )
                                        else if (p.categoryName != null)
                                          Text(
                                            p.categoryName!,
                                            style: TextStyle(
                                              fontSize: 11,
                                              color: cs.onSurfaceVariant,
                                            ),
                                          ),
                                      ],
                                    ),
                                    const Spacer(),
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            p.isTimed
                                                ? '${fmtNum(p.price)}đ/h'
                                                : fmtMoney(p.price),
                                            style: TextStyle(
                                              color: cs.primary,
                                              fontWeight: FontWeight.bold,
                                              fontSize: 14,
                                            ),
                                          ),
                                        ),
                                        InkWell(
                                          onTap: () =>
                                              _openItemCustomization(p),
                                          borderRadius:
                                              BorderRadius.circular(8),
                                          child: Container(
                                            padding: const EdgeInsets.all(4),
                                            decoration: BoxDecoration(
                                              color: cs.primaryContainer
                                                  .withOpacity(0.6),
                                              borderRadius:
                                                  BorderRadius.circular(8),
                                            ),
                                            child: Icon(
                                              Icons.tune_rounded,
                                              size: 16,
                                              color: cs.primary,
                                            ),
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

        // Thanh giỏ hàng dưới cùng
        if (cart.items.isNotEmpty)
          Container(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            decoration: BoxDecoration(
              color: cs.primaryContainer,
              border: Border(top: BorderSide(color: cs.outlineVariant)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${cart.itemCount} món • ${cart.tableName}',
                        style: TextStyle(
                          fontSize: 12,
                          color: cs.onPrimaryContainer,
                        ),
                      ),
                      Text(
                        fmtMoney(cart.total),
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                          color: cs.onPrimaryContainer,
                        ),
                      ),
                    ],
                  ),
                ),
                FilledButton.icon(
                  onPressed: _openCartSheet,
                  icon: const Icon(Icons.shopping_cart_checkout),
                  label: const Text('Xem đơn / Thanh toán'),
                ),
              ],
            ),
          ),
      ],
    );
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
  final _paidCtrl = TextEditingController();
  final _orderNoteCtrl = TextEditingController();
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    final cart = ref.read(posCartProvider);
    if (cart.discount > 0) _discountCtrl.text = '${cart.discount}';
    _paidCtrl.text = '${cart.total}';
    _orderNoteCtrl.text = cart.note;
  }

  @override
  void dispose() {
    _discountCtrl.dispose();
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

  /// Lưu bàn / Gửi bếp (lưu xuống SQLite bảng `dining_tables`).
  Future<void> _saveToTableAndSendKitchen() async {
    final cart = ref.read(posCartProvider);
    if (cart.items.isEmpty) return;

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

    setState(() => _submitting = true);
    final tableItems = cart.items.map((e) => e.toTableOrderItem()).toList();
    final updated = await ref.read(tablesProvider.notifier).saveTableOrder(
          tableId: targetTable.id,
          items: tableItems,
          discount: cart.discount,
          note: _orderNoteCtrl.text.trim(),
          customer: cart.customer,
          guestCount: cart.guestCount,
          sendToKitchen: true,
        );

    final settings = ref.read(settingsProvider);
    if (updated != null && settings.printerMac != null) {
      await ref.read(printerServiceProvider).printKitchenTicket(
            table: updated,
            items: tableItems,
            paper80: settings.paper80,
            macAddress: settings.printerMac,
          );
    }

    ref.read(posCartProvider.notifier).clear();
    if (mounted) {
      setState(() => _submitting = false);
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.deepOrange.shade700,
          content: Text(
            'Đã lưu ${targetTable.name} & gửi bếp (${tableItems.fold<int>(0, (s, e) => s + e.qty)} phần món)',
          ),
        ),
      );
    }
  }

  Future<void> _postPaymentCleanup(Order paidOrder, String? activeTableId) async {
    // Tự động phát hành HĐĐT nếu đã bật NĐ70 autoIssue
    if (ref.read(einvoiceProvider).config.autoIssue) {
      await ref.read(einvoiceProvider.notifier).issueForOrder(paidOrder);
    }
    if (activeTableId != null) {
      await ref.read(tablesProvider.notifier).clearTable(activeTableId);
    }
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
        ),
      );
      if (paidOk == true && mounted) {
        await _postPaymentCleanup(localOrder, cart.activeTableId);
        ref.read(posCartProvider.notifier).clear();
        if (mounted) Navigator.of(context).pop();
      }
      return;
    }

    final staffName = ref.read(authProvider).user?.name ?? 'Nhân viên';
    await ref.read(notificationProvider.notifier).notify(
          'Đơn hàng mới #${localOrder.code} (${cart.tableName})',
          '$staffName vừa tạo đơn #${localOrder.code} (${cart.tableName}) • ${fmtMoney(cart.total)} • $_methodLabel',
          type: 'order',
        );
    await SystemNotificationService.instance.showOrderAlert(
      orderCode: localOrder.code,
      total: cart.total,
      tableName: cart.tableName,
      staffName: staffName,
    );
    if (_method != 'DEBT' && payAmount > 0) {
      await SystemNotificationService.instance.showPaymentAlert(
        amount: payAmount,
        orderCode: localOrder.code,
        tableName: cart.tableName,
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

    await _postPaymentCleanup(localOrder, cart.activeTableId);
    ref.read(posCartProvider.notifier).clear();
    if (mounted) {
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor:
              settings.standaloneMode ? Colors.green.shade700 : Colors.orange,
          content: Text(
            settings.standaloneMode
                ? 'Thanh toán thành công đơn ${localOrder.code}'
                : 'Đã lưu đơn Offline ${localOrder.code}! Đơn sẽ tự đồng bộ khi có mạng.',
          ),
        ),
      );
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

    setState(() => _submitting = true);
    final clientId = const Uuid().v4();
    final storeId = ref.read(selectedStoreIdProvider);
    final paidInput = _method == 'DEBT' ? 0 : parseMoneyInput(_paidCtrl.text);
    final payAmount = _method == 'CASH'
        ? (paidInput >= cart.total ? cart.total : paidInput)
        : (_method == 'DEBT' ? 0 : cart.total);

    final orderPayload = {
      'clientId': clientId,
      if (storeId != null) 'storeId': storeId,
      if (cart.customer != null) 'customerId': cart.customer!.id,
      'tableName': cart.tableName,
      'discount': cart.discount,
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
      final orderRes = await api.post('/orders', orderPayload);
      final order = Order.fromJson(asMap(orderRes.data));

      if (_method == 'VIETQR') {
        VietQrResult qr;
        try {
          final qrRes = await api.post('/orders/${order.id}/vietqr');
          qr = VietQrResult.fromJson(asMap(qrRes.data));
          if (qr.qrString.isEmpty) {
            qr = buildLocalVietQr(
              orderCode: order.code,
              amount: cart.total,
              bankBin: settings.bankBin,
              bankName: settings.bankName,
              accountNo: settings.accountNo,
              accountName: settings.accountName,
            );
          }
        } catch (_) {
          qr = buildLocalVietQr(
            orderCode: order.code,
            amount: cart.total,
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
          builder: (_) => VietQrPaymentDialog(order: order, dynamicQr: qr),
        );
        if (paidOk == true && mounted) {
          await _postPaymentCleanup(order, cart.activeTableId);
          ref.read(posCartProvider.notifier).clear();
          if (mounted) Navigator.of(context).pop();
        }
        return;
      }

      if (_method != 'DEBT' || payAmount > 0) {
        await api.post('/orders/${order.id}/pay', {
          'method': _method,
          'amount': _method == 'DEBT' ? 0 : payAmount,
        });
      }

      final staffName = ref.read(authProvider).user?.name ?? 'Nhân viên';
      await ref.read(notificationProvider.notifier).notify(
            'Đơn hàng mới #${order.code} (${cart.tableName})',
            '$staffName vừa tạo đơn #${order.code} (${cart.tableName}) • ${fmtMoney(order.total)} • $_methodLabel',
            type: 'order',
          );
      await SystemNotificationService.instance.showOrderAlert(
        orderCode: order.code,
        total: order.total,
        tableName: cart.tableName,
        staffName: staffName,
      );
      if (_method != 'DEBT' && payAmount > 0) {
        await SystemNotificationService.instance.showPaymentAlert(
          amount: payAmount,
          orderCode: order.code,
          tableName: cart.tableName,
          method: _methodLabel,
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

      await _postPaymentCleanup(order, cart.activeTableId);
      ref.read(posCartProvider.notifier).clear();
      if (mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.green.shade700,
            content: Text('Thanh toán thành công đơn ${order.code}'),
          ),
        );
      }
    } catch (e) {
      if (isNetworkError(e)) {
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
    final change = paidInput - cart.total;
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
                const Text(
                  'Giỏ hàng & Thanh toán',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                ),
                const Spacer(),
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
                        _paidCtrl.text = '${ref.read(posCartProvider).total}';
                      },
                      title: Text(
                        item.product.name,
                        style: const TextStyle(fontWeight: FontWeight.w600),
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
                                  '${ref.read(posCartProvider).total}';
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
                                  '${ref.read(posCartProvider).total}';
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
                TextField(
                  controller: _discountCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Giảm giá đơn (VND)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  onChanged: (v) {
                    ref
                        .read(posCartProvider.notifier)
                        .setDiscount(parseMoneyInput(v));
                    _paidCtrl.text = '${ref.read(posCartProvider).total}';
                  },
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
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(
                      labelText: 'Tiền khách đưa (VND)',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    children: [cart.total, 100000, 200000, 500000, 1000000]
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
                    Text('-${fmtMoney(cart.discount)}'),
                  ],
                ),
                const Divider(),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'TỔNG THANH TOÁN:',
                      style:
                          TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                    ),
                    Text(
                      fmtMoney(cart.total),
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

          // Nút Lưu bàn / Gửi bếp + Thanh toán ngay
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 14),
            child: Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _submitting ? null : _saveToTableAndSendKitchen,
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    icon: const Icon(Icons.soup_kitchen_outlined, size: 18),
                    label: const Text(
                      'Lưu bàn / Gửi bếp',
                      style: TextStyle(fontWeight: FontWeight.w600),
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
                                ? 'VietQR (${fmtMoney(cart.total)})'
                                : 'Thanh toán (${fmtMoney(cart.total)})',
                            style: const TextStyle(
                              fontSize: 15,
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
