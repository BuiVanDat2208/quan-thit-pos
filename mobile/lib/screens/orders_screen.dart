import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';

class OrdersScreen extends ConsumerStatefulWidget {
  const OrdersScreen({super.key});

  @override
  ConsumerState<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends ConsumerState<OrdersScreen> {
  bool _loading = true;
  List<Order> _orders = [];
  List<Order> _pendingOffline = [];
  String? _error;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });

    final pendingRaw = await ref.read(localDbProvider).getAllLocalOrders();
    _pendingOffline = pendingRaw
        .map((e) => Order.fromJson(e, offlinePending: true))
        .toList();

    if (ref.read(settingsProvider).standaloneMode) {
      setState(() {
        _orders = [];
        _loading = false;
      });
      return;
    }

    try {
      final res = await ref.read(apiClientProvider).get('/orders', query: {
        'page': 1,
        'limit': 50,
      });
      final list = unwrapList(res.data)
          .map((e) => Order.fromJson(asMap(e)))
          .toList();
      setState(() {
        _orders = list;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _loading = false;
        _error = apiErrorMessage(e);
      });
    }
  }

  Color _statusColor(String status) {
    switch (status) {
      case 'PAID':
        return Colors.green.shade700;
      case 'PENDING_PAYMENT':
        return Colors.orange.shade800;
      case 'CANCELLED':
        return Colors.grey.shade700;
      case 'REFUNDED':
        return Colors.red.shade700;
      default:
        return Colors.blue.shade700;
    }
  }

  void _openDetail(Order order) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (_) => _OrderDetailSheet(
        order: order,
        onChanged: _load,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final combined = [..._pendingOffline, ..._orders];
    final einv = ref.watch(einvoiceProvider);
    return RefreshIndicator(
      onRefresh: _load,
      child: _loading && combined.isEmpty
          ? const Center(child: CircularProgressIndicator())
          : combined.isEmpty
              ? Center(child: Text(_error ?? 'Chưa có đơn hàng nào'))
              : ListView.separated(
                  itemCount: combined.length,
                  separatorBuilder: (_, __) => const Divider(height: 1),
                  itemBuilder: (_, i) {
                    final o = combined[i];
                    final issued = einv.hasInvoiceForOrder(o.code);
                    return ListTile(
                      leading: CircleAvatar(
                        backgroundColor: o.isOfflinePending
                            ? Colors.orange.shade100
                            : _statusColor(o.status).withOpacity(0.12),
                        child: Icon(
                          o.isOfflinePending
                              ? Icons.receipt_long
                              : Icons.receipt_long,
                          color: o.isOfflinePending
                              ? Colors.orange.shade900
                              : _statusColor(o.status),
                        ),
                      ),
                      title: Row(
                        children: [
                          Text(
                            o.code,
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          if (o.tableName != null && o.tableName!.isNotEmpty) ...[
                            const SizedBox(width: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 1,
                              ),
                              decoration: BoxDecoration(
                                color: Theme.of(context)
                                    .colorScheme
                                    .primaryContainer,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Text(
                                o.tableName!,
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w600,
                                  color: Theme.of(context)
                                      .colorScheme
                                      .onPrimaryContainer,
                                ),
                              ),
                            ),
                          ],
                          if (issued) ...[
                            const SizedBox(width: 6),
                            Icon(
                              Icons.verified,
                              size: 15,
                              color: Colors.green.shade700,
                            ),
                          ],
                        ],
                      ),
                      subtitle: Text(
                        '${o.customerName ?? 'Khách lẻ'} • ${fmtDate(o.createdAt)}',
                      ),
                      trailing: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(
                            fmtMoney(o.total),
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                          Text(
                            o.statusLabel,
                            style: TextStyle(
                              fontSize: 12,
                              color: _statusColor(o.status),
                            ),
                          ),
                        ],
                      ),
                      onTap: () => _openDetail(o),
                    );
                  },
                ),
    );
  }
}

class _OrderDetailSheet extends ConsumerStatefulWidget {
  const _OrderDetailSheet({required this.order, required this.onChanged});
  final Order order;
  final VoidCallback onChanged;

  @override
  ConsumerState<_OrderDetailSheet> createState() => _OrderDetailSheetState();
}

class _OrderDetailSheetState extends ConsumerState<_OrderDetailSheet> {
  bool _busy = false;

  Future<void> _reprint() async {
    final s = ref.read(settingsProvider);
    if (s.printerMac == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Chưa kết nối máy in Bluetooth trong Cài đặt'),
        ),
      );
      return;
    }
    setState(() => _busy = true);
    final ok = await ref.read(printerServiceProvider).printReceipt(
          order: widget.order,
          store: ref.read(currentStoreProvider),
          paper80: s.paper80,
          macAddress: s.printerMac,
        );
    if (mounted) {
      setState(() => _busy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ok ? 'Đã gửi lệnh in hóa đơn' : 'In hóa đơn thất bại'),
        ),
      );
    }
  }

  Future<void> _issueEInvoice() async {
    setState(() => _busy = true);
    final rec =
        await ref.read(einvoiceProvider.notifier).issueForOrder(widget.order);
    if (mounted) {
      setState(() => _busy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          content: Text(
            'Đã phát hành HĐĐT #${rec.invoiceNo} (${rec.serial}) • Mã CQT: ${rec.lookupCode}',
          ),
        ),
      );
    }
  }

  Future<void> _actionOrder(String endpoint, String label) async {
    String approval = '';
    final staff = ref.read(authProvider).user?.role != 'OWNER';
    final confirm = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text('$label đơn hàng'),
        scrollable:true,
        content: Column(mainAxisSize: MainAxisSize.min,children:[
          Text('Xác nhận $label đơn ${widget.order.code}?'),
          if(staff && endpoint=='cancel') TextField(obscureText:true,enableSuggestions:false,
            onChanged:(v)=>approval=v,decoration:const InputDecoration(
              labelText:'Mật khẩu chủ quán',helperText:'Cần khi đơn đã báo bếp')),
        ]),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Không'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(label),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    setState(() => _busy = true);
    try {
      if (widget.order.isOfflinePending ||
          ref.read(settingsProvider).standaloneMode) {
        const newStatus = 'CANCELLED';
        await ref.read(localDbProvider).updateLocalOrderStatus(
              widget.order.clientId ?? widget.order.id,
              newStatus,
            );
      } else {
        await ref
            .read(apiClientProvider)
            .post('/orders/${widget.order.id}/$endpoint',{'ownerPassword':approval,'expectedTotal':widget.order.total});
      }
      widget.onChanged();
      if (mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Đã $label đơn ${widget.order.code}')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final o = widget.order;
    final hasEInv = ref.watch(einvoiceProvider).hasInvoiceForOrder(o.code);

    return Padding(
      padding: const EdgeInsets.all(16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Chi tiết đơn ${o.code}',
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 4),
            Text('Trạng thái: ${o.statusLabel} • ${fmtDate(o.createdAt)}'),
            if (o.tableName != null && o.tableName!.isNotEmpty)
              Text('Bàn / Khu vực: ${o.tableName}'),
            Text('Khách hàng: ${o.customerName ?? 'Khách lẻ'}'),
            const Divider(height: 20),
            ...o.items.map(
              (it) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${it.productName} x${it.qty}',
                            style: const TextStyle(fontWeight: FontWeight.w500),
                          ),
                        ),
                        Text(fmtMoney(it.total)),
                      ],
                    ),
                    if (it.modifiersSummary.isNotEmpty)
                      Text(
                        it.modifiersSummary,
                        style: const TextStyle(
                          fontSize: 11.5,
                          color: Colors.black54,
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const Divider(height: 20),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Tạm tính:'),
                Text(fmtMoney(o.subtotal)),
              ],
            ),
            if (o.discount > 0)
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Giảm giá:'),
                  Text('-${fmtMoney(o.discount)}'),
                ],
              ),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Tổng cộng:',
                  style: TextStyle(fontWeight: FontWeight.bold),
                ),
                Text(
                  fmtMoney(o.total),
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
              ],
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Đã thanh toán:'),
                Text(fmtMoney(o.paid)),
              ],
            ),
            if (o.debt > 0)
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Còn nợ:', style: TextStyle(color: Colors.red)),
                  Text(
                    fmtMoney(o.debt),
                    style: const TextStyle(color: Colors.red),
                  ),
                ],
              ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton.icon(
                  onPressed: _busy ? null : _reprint,
                  icon: const Icon(Icons.print),
                  label: const Text('In lại hóa đơn'),
                ),
                if (o.status == 'PAID')
                  FilledButton.tonalIcon(
                    onPressed: (_busy || hasEInv) ? null : _issueEInvoice,
                    icon: Icon(
                      hasEInv ? Icons.verified : Icons.description_outlined,
                    ),
                    label: Text(hasEInv ? 'Đã xuất HĐĐT' : 'Xuất HĐĐT (NĐ70)'),
                  ),
                if (o.paid == 0 && (o.status == 'DRAFT' || o.status == 'PENDING_PAYMENT'))
                  OutlinedButton.icon(
                    onPressed:
                        _busy ? null : () => _actionOrder('cancel', 'Hủy'),
                    icon: const Icon(Icons.cancel_outlined, color: Colors.red),
                    label: const Text(
                      'Hủy đơn',
                      style: TextStyle(color: Colors.red),
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
