import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';

class InventoryScreen extends ConsumerStatefulWidget {
  const InventoryScreen({super.key});

  @override
  ConsumerState<InventoryScreen> createState() => _InventoryScreenState();
}

class _InventoryScreenState extends ConsumerState<InventoryScreen> {
  bool _loading = true;
  List<InventoryItem> _items = [];
  String? _error;
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadLocalFallback() async {
    final products = await ref
        .read(localDbProvider)
        .getProducts(query: _searchCtrl.text.trim());
    final sid = ref.read(selectedStoreIdProvider) ?? 'local-store-1';
    final list = products
        .where((p) => p.trackStock)
        .map(
          (p) => InventoryItem(
            id: 'inv-${p.id}',
            productId: p.id,
            storeId: sid,
            qty: p.stock,
            product: p,
          ),
        )
        .toList();
    if (mounted) {
      setState(() {
        _items = list;
        _loading = false;
      });
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    if (ref.read(settingsProvider).standaloneMode) {
      await _loadLocalFallback();
      return;
    }
    try {
      final res = await ref.read(apiClientProvider).get('/inventory', query: {
        'page': 1,
        'limit': 200,
        if (_searchCtrl.text.trim().isNotEmpty) 'q': _searchCtrl.text.trim(),
      });
      final list = unwrapList(res.data)
          .map((e) => InventoryItem.fromJson(asMap(e)))
          .toList();
      setState(() {
        _items = list;
        _loading = false;
      });
    } catch (e) {
      if (isNetworkError(e)) {
        await _loadLocalFallback();
      } else {
        setState(() {
          _loading = false;
          _error = apiErrorMessage(e);
        });
      }
    }
  }

  Future<void> _adjustStock(InventoryItem item) async {
    final qtyCtrl = TextEditingController();
    final noteCtrl = TextEditingController();
    String type = 'IMPORT'; // IMPORT | EXPORT | ADJUST

    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text('Điều chỉnh tồn: ${item.product?.name ?? ''}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Tồn hiện tại: ${item.qty} ${item.product?.unit ?? ''}'),
                const SizedBox(height: 12),
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'IMPORT', label: Text('Nhập')),
                    ButtonSegment(value: 'EXPORT', label: Text('Xuất')),
                    ButtonSegment(value: 'ADJUST', label: Text('Kiểm kê')),
                  ],
                  selected: {type},
                  onSelectionChanged: (v) => setDlg(() => type = v.first),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: qtyCtrl,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: type == 'ADJUST'
                        ? 'Số lượng tồn thực tế mới'
                        : 'Số lượng thay đổi',
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: noteCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Ghi chú / Lý do',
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
              child: const Text('Xác nhận'),
            ),
          ],
        ),
      ),
    );

    if (ok != true) return;
    final qty = int.tryParse(qtyCtrl.text.trim()) ?? 0;
    final delta = type == 'EXPORT'
        ? -qty.abs()
        : (type == 'IMPORT' ? qty.abs() : (qty - item.qty));
    final newQty =
        (type == 'ADJUST' ? qty : item.qty + delta).clamp(0, 999999).toInt();

    if (ref.read(settingsProvider).standaloneMode) {
      final p = item.product;
      if (p != null) {
        await ref.read(localDbProvider).upsertProduct(
              Product(
                id: p.id,
                sku: p.sku,
                barcode: p.barcode,
                name: p.name,
                unit: p.unit,
                price: p.price,
                cost: p.cost,
                stock: newQty,
                trackStock: p.trackStock,
                imageUrl: p.imageUrl,
                categoryId: p.categoryId,
                categoryName: p.categoryName,
                isTimed: p.isTimed,
                roundingMinutes: p.roundingMinutes,
              ),
            );
      }
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Đã cập nhật tồn kho (Offline)')),
        );
      }
      return;
    }

    try {
      await ref.read(apiClientProvider).post('/inventory/adjust', {
        'productId': item.productId,
        'storeId': item.storeId.isNotEmpty
            ? item.storeId
            : ref.read(selectedStoreIdProvider),
        'type': type,
        'qty': delta,
        'newQty': newQty,
        'note': noteCtrl.text.trim(),
      });
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Đã cập nhật tồn kho')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Tồn kho & Kiểm kho')),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: TextField(
              controller: _searchCtrl,
              onSubmitted: (_) => _load(),
              decoration: InputDecoration(
                hintText: 'Tìm sản phẩm trong kho...',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: IconButton(
                  icon: const Icon(Icons.refresh),
                  onPressed: _load,
                ),
                isDense: true,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _load,
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? Center(child: Text(_error!))
                      : _items.isEmpty
                          ? const Center(child: Text('Không có dữ liệu tồn kho'))
                          : ListView.separated(
                              itemCount: _items.length,
                              separatorBuilder: (_, __) =>
                                  const Divider(height: 1),
                              itemBuilder: (_, i) {
                                final item = _items[i];
                                final low = item.qty <= 10;
                                return ListTile(
                                  title: Text(
                                    item.product?.name ?? item.productId,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  subtitle: Text(
                                    'SKU: ${item.product?.sku ?? '-'} • Giá bán: ${fmtMoney(item.product?.price)}',
                                  ),
                                  trailing: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Chip(
                                        backgroundColor: low
                                            ? Colors.red.shade100
                                            : Colors.green.shade100,
                                        label: Text(
                                          '${item.qty} ${item.product?.unit ?? ''}',
                                          style: TextStyle(
                                            fontWeight: FontWeight.bold,
                                            color: low
                                                ? Colors.red.shade900
                                                : Colors.green.shade900,
                                          ),
                                        ),
                                      ),
                                      IconButton(
                                        tooltip: 'Điều chỉnh tồn',
                                        icon: const Icon(Icons.tune),
                                        onPressed: () => _adjustStock(item),
                                      ),
                                    ],
                                  ),
                                );
                              },
                            ),
            ),
          ),
        ],
      ),
    );
  }
}
