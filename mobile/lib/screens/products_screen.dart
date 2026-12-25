import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/notification_provider.dart';
import '../providers/pos_provider.dart';
import '../widgets/barcode_scanner_dialog.dart';

class ProductsScreen extends ConsumerStatefulWidget {
  const ProductsScreen({super.key});

  @override
  ConsumerState<ProductsScreen> createState() => _ProductsScreenState();
}

class _ProductsScreenState extends ConsumerState<ProductsScreen> {
  final _searchCtrl = TextEditingController();
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(productsProvider.notifier).load());
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _onSearch(String q) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      ref.read(productsProvider.notifier).load(query: q);
    });
  }

  Future<void> _openEditor([Product? existing]) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _ProductFormSheet(product: existing),
    );
    if (saved == true) {
      await ref.read(productsProvider.notifier).load(query: _searchCtrl.text);
    }
  }

  Future<void> _deleteProduct(Product p) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Xóa sản phẩm'),
        content: Text('Bạn có chắc muốn xóa "${p.name}"?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Hủy'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Xóa'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    final standalone = ref.read(settingsProvider).standaloneMode;
    if (standalone) {
      await ref.read(localDbProvider).deleteProduct(p.id);
      await ref.read(notificationProvider.notifier).notify(
            'Đã xóa sản phẩm',
            p.name,
            type: 'product',
          );
      await ref.read(productsProvider.notifier).load(query: _searchCtrl.text);
      return;
    }
    try {
      await ref.read(apiClientProvider).delete('/products/${p.id}');
      await ref.read(localDbProvider).deleteProduct(p.id);
      await ref.read(notificationProvider.notifier).notify(
            'Đã xóa sản phẩm',
            p.name,
            type: 'product',
          );
      await ref.read(productsProvider.notifier).load(query: _searchCtrl.text);
    } catch (e) {
      if (isNetworkError(e)) {
        await ref.read(localDbProvider).deleteProduct(p.id);
        await ref.read(notificationProvider.notifier).notify(
              'Đã xóa sản phẩm (Offline)',
              p.name,
              type: 'product',
            );
        await ref.read(productsProvider.notifier).load(query: _searchCtrl.text);
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(productsProvider);

    return Scaffold(
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _searchCtrl,
                    onChanged: _onSearch,
                    decoration: InputDecoration(
                      hintText: 'Tìm sản phẩm theo tên, SKU, mã vạch...',
                      prefixIcon: const Icon(Icons.search),
                      isDense: true,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filledTonal(
                  tooltip: 'Quét mã vạch để tìm',
                  onPressed: () async {
                    final code = await BarcodeScannerDialog.scan(context);
                    if (code != null) {
                      _searchCtrl.text = code;
                      ref.read(productsProvider.notifier).load(query: code);
                    }
                  },
                  icon: const Icon(Icons.qr_code_scanner),
                ),
              ],
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () =>
                  ref.read(productsProvider.notifier).load(query: _searchCtrl.text),
              child: state.loading && state.items.isEmpty
                  ? const Center(child: CircularProgressIndicator())
                  : state.items.isEmpty
                      ? Center(child: Text(state.error ?? 'Chưa có sản phẩm'))
                      : ListView.separated(
                          itemCount: state.items.length,
                          separatorBuilder: (_, __) => const Divider(height: 1),
                          itemBuilder: (_, i) {
                            final p = state.items[i];
                            return ListTile(
                              title: Text(
                                p.name,
                                style: const TextStyle(fontWeight: FontWeight.w600),
                              ),
                              subtitle: Text(
                                'SKU: ${p.sku ?? '-'} • Mã vạch: ${p.barcode ?? '-'}\n'
                                'Giá vốn: ${fmtMoney(p.cost)} • Tồn: ${p.stock} ${p.unit}',
                              ),
                              isThreeLine: true,
                              trailing: Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Text(
                                    fmtMoney(p.price),
                                    style: TextStyle(
                                      fontWeight: FontWeight.bold,
                                      color: Theme.of(context).colorScheme.primary,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    p.unit,
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                ],
                              ),
                              onTap: () => _openEditor(p),
                              onLongPress: () => _deleteProduct(p),
                            );
                          },
                        ),
            ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openEditor(),
        icon: const Icon(Icons.add),
        label: const Text('Thêm SP'),
      ),
    );
  }
}

class _ProductFormSheet extends ConsumerStatefulWidget {
  const _ProductFormSheet({this.product});
  final Product? product;

  @override
  ConsumerState<_ProductFormSheet> createState() => _ProductFormSheetState();
}

class _ProductFormSheetState extends ConsumerState<_ProductFormSheet> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _nameCtrl;
  late final TextEditingController _skuCtrl;
  late final TextEditingController _barcodeCtrl;
  late final TextEditingController _unitCtrl;
  late final TextEditingController _priceCtrl;
  late final TextEditingController _costCtrl;
  late final TextEditingController _categoryCtrl;
  late bool _trackStock;
  late bool _isTimed;
  late int _roundingMinutes;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final p = widget.product;
    _nameCtrl = TextEditingController(text: p?.name ?? '');
    _skuCtrl = TextEditingController(text: p?.sku ?? '');
    _barcodeCtrl = TextEditingController(text: p?.barcode ?? '');
    _unitCtrl = TextEditingController(text: p?.unit ?? 'Đĩa');
    _priceCtrl = TextEditingController(text: p != null ? '${p.price}' : '');
    _costCtrl = TextEditingController(text: p != null ? '${p.cost}' : '0');
    _categoryCtrl = TextEditingController(text: p?.categoryName ?? 'Món nướng');
    _trackStock = p?.trackStock ?? true;
    _isTimed = p?.isTimed ?? false;
    _roundingMinutes = p?.roundingMinutes ?? 15;
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _skuCtrl.dispose();
    _barcodeCtrl.dispose();
    _unitCtrl.dispose();
    _priceCtrl.dispose();
    _costCtrl.dispose();
    _categoryCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _saving = true);
    final name = _nameCtrl.text.trim();
    final sku = _skuCtrl.text.trim().isEmpty ? null : _skuCtrl.text.trim();
    final barcode =
        _barcodeCtrl.text.trim().isEmpty ? null : _barcodeCtrl.text.trim();
    final unit = _unitCtrl.text.trim().isEmpty ? 'Đĩa' : _unitCtrl.text.trim();
    final price = parseMoneyInput(_priceCtrl.text);
    final cost = parseMoneyInput(_costCtrl.text);
    final categoryName = _categoryCtrl.text.trim().isEmpty
        ? 'Món nướng'
        : _categoryCtrl.text.trim();
    final payload = {
      'name': name,
      'sku': sku,
      'barcode': barcode,
      'unit': unit,
      'price': price,
      'cost': cost,
      'trackStock': _trackStock,
      'categoryName': categoryName,
      'isTimed': _isTimed,
      'roundingMinutes': _roundingMinutes,
    };

    final isEdit = widget.product != null;
    final localProduct = Product(
      id: widget.product?.id ?? 'local-${const Uuid().v4()}',
      sku: sku,
      barcode: barcode,
      name: name,
      unit: unit,
      price: price,
      cost: cost,
      stock: widget.product?.stock ?? 0,
      trackStock: _trackStock,
      imageUrl: widget.product?.imageUrl,
      categoryId: widget.product?.categoryId,
      categoryName: categoryName,
      isTimed: _isTimed,
      roundingMinutes: _roundingMinutes,
    );

    final standalone = ref.read(settingsProvider).standaloneMode;
    if (standalone) {
      try {
        await ref.read(localDbProvider).upsertProduct(localProduct);
        await ref.read(notificationProvider.notifier).notify(
              isEdit ? 'Cập nhật sản phẩm' : 'Thêm sản phẩm mới',
              '$name • ${fmtMoney(price)}',
              type: 'product',
            );
        if (mounted) Navigator.of(context).pop(true);
      } finally {
        if (mounted) setState(() => _saving = false);
      }
      return;
    }

    try {
      final api = ref.read(apiClientProvider);
      if (!isEdit) {
        await api.post('/products', payload);
      } else {
        await api.patch('/products/${widget.product!.id}', payload);
      }
      await ref.read(notificationProvider.notifier).notify(
            isEdit ? 'Cập nhật sản phẩm' : 'Thêm sản phẩm mới',
            '$name • ${fmtMoney(price)}',
            type: 'product',
          );
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (isNetworkError(e)) {
        await ref.read(localDbProvider).upsertProduct(localProduct);
        await ref.read(notificationProvider.notifier).notify(
              isEdit ? 'Cập nhật sản phẩm (Offline)' : 'Thêm sản phẩm mới (Offline)',
              '$name • ${fmtMoney(price)}',
              type: 'product',
            );
        if (mounted) Navigator.of(context).pop(true);
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isEdit = widget.product != null;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        16,
        16,
        16,
        MediaQuery.of(context).viewInsets.bottom + 16,
      ),
      child: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                isEdit ? 'Sửa sản phẩm' : 'Thêm sản phẩm mới',
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _nameCtrl,
                decoration: const InputDecoration(
                  labelText: 'Tên sản phẩm *',
                  border: OutlineInputBorder(),
                ),
                validator: (v) =>
                    (v == null || v.trim().isEmpty) ? 'Nhập tên sản phẩm' : null,
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextFormField(
                      controller: _skuCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Mã SKU',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextFormField(
                      controller: _unitCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Đơn vị',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _barcodeCtrl,
                decoration: InputDecoration(
                  labelText: 'Mã vạch (Barcode)',
                  border: const OutlineInputBorder(),
                  suffixIcon: IconButton(
                    icon: const Icon(Icons.qr_code_scanner),
                    onPressed: () async {
                      final code = await BarcodeScannerDialog.scan(context);
                      if (code != null) _barcodeCtrl.text = code;
                    },
                  ),
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextFormField(
                      controller: _priceCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Giá bán (VND) *',
                        border: OutlineInputBorder(),
                      ),
                      validator: (v) =>
                          parseMoneyInput(v ?? '') <= 0 ? 'Nhập giá bán' : null,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextFormField(
                      controller: _costCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Giá vốn (VND)',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _categoryCtrl,
                decoration: const InputDecoration(
                  labelText: 'Nhóm thực đơn (VD: Món nướng, Lẩu, Đồ uống, Phòng VIP)',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 8),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Quản lý tồn kho'),
                value: _trackStock,
                onChanged: (v) => setState(() => _trackStock = v),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Món / Phòng tính giờ'),
                subtitle: const Text('Giá bán là đơn giá theo giờ (VND/giờ)'),
                value: _isTimed,
                onChanged: (v) => setState(() => _isTimed = v),
              ),
              if (_isTimed)
                Wrap(
                  spacing: 8,
                  children: [15, 30, 60]
                      .map(
                        (m) => ChoiceChip(
                          label: Text('Làm tròn ${m}p'),
                          selected: _roundingMinutes == m,
                          onSelected: (_) =>
                              setState(() => _roundingMinutes = m),
                        ),
                      )
                      .toList(),
                ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: _saving ? null : _save,
                child: _saving
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : Text(isEdit ? 'Cập nhật' : 'Tạo sản phẩm'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
