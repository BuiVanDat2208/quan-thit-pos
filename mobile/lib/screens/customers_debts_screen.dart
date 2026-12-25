import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/notification_provider.dart';
import '../providers/pos_provider.dart';

class CustomersDebtsScreen extends ConsumerStatefulWidget {
  const CustomersDebtsScreen({super.key});

  @override
  ConsumerState<CustomersDebtsScreen> createState() => _CustomersDebtsScreenState();
}

class _CustomersDebtsScreenState extends ConsumerState<CustomersDebtsScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabCtrl;
  bool _loadingDebts = true;
  List<DebtRecord> _debts = [];
  String? _debtError;

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 2, vsync: this);
    Future.microtask(() {
      ref.read(customersProvider.notifier).load();
      _loadDebts();
    });
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadDebts() async {
    setState(() {
      _loadingDebts = true;
      _debtError = null;
    });
    if (ref.read(settingsProvider).standaloneMode) {
      final localCusts = await ref.read(localDbProvider).getCustomers();
      final list = localCusts
          .where((c) => c.debt > 0)
          .map(
            (c) => DebtRecord(
              id: c.id,
              targetType: 'CUSTOMER',
              targetId: c.id,
              targetName: c.name,
              phone: c.phone,
              amount: c.debt,
            ),
          )
          .toList();
      if (mounted) {
        setState(() {
          _debts = list;
          _loadingDebts = false;
        });
      }
      return;
    }
    try {
      final res = await ref.read(apiClientProvider).get('/debts');
      final list = unwrapList(res.data)
          .map((e) => DebtRecord.fromJson(asMap(e)))
          .toList();
      setState(() {
        _debts = list;
        _loadingDebts = false;
      });
    } catch (e) {
      setState(() {
        _loadingDebts = false;
        _debtError = apiErrorMessage(e);
      });
    }
  }

  Future<void> _openCustomerForm([Customer? c]) async {
    final nameCtrl = TextEditingController(text: c?.name ?? '');
    final phoneCtrl = TextEditingController(text: c?.phone ?? '');
    final addrCtrl = TextEditingController(text: c?.address ?? '');

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(c == null ? 'Thêm khách hàng' : 'Sửa khách hàng'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nameCtrl,
                decoration: const InputDecoration(
                  labelText: 'Tên khách hàng *',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: phoneCtrl,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(
                  labelText: 'Số điện thoại',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: addrCtrl,
                decoration: const InputDecoration(
                  labelText: 'Địa chỉ',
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
            child: const Text('Lưu'),
          ),
        ],
      ),
    );
    if (ok != true || nameCtrl.text.trim().isEmpty) return;

    final name = nameCtrl.text.trim();
    final phone = phoneCtrl.text.trim().isEmpty ? null : phoneCtrl.text.trim();
    final address = addrCtrl.text.trim().isEmpty ? null : addrCtrl.text.trim();
    final payload = {
      'name': name,
      'phone': phone,
      'address': address,
    };

    final localCustomer = Customer(
      id: c?.id ?? 'local-kh-${const Uuid().v4()}',
      name: name,
      phone: phone,
      address: address,
      points: c?.points ?? 0,
      debt: c?.debt ?? 0,
    );

    if (ref.read(settingsProvider).standaloneMode) {
      await ref.read(localDbProvider).upsertCustomer(localCustomer);
      await ref.read(notificationProvider.notifier).notify(
            c == null ? 'Thêm khách hàng mới' : 'Cập nhật khách hàng',
            '$name${phone != null ? ' • $phone' : ''}',
            type: 'customer',
          );
      await ref.read(customersProvider.notifier).load();
      return;
    }

    try {
      final api = ref.read(apiClientProvider);
      if (c == null) {
        await api.post('/customers', payload);
      } else {
        await api.patch('/customers/${c.id}', payload);
      }
      await ref.read(notificationProvider.notifier).notify(
            c == null ? 'Thêm khách hàng mới' : 'Cập nhật khách hàng',
            '$name${phone != null ? ' • $phone' : ''}',
            type: 'customer',
          );
      await ref.read(customersProvider.notifier).load();
    } catch (e) {
      if (isNetworkError(e)) {
        await ref.read(localDbProvider).upsertCustomer(localCustomer);
        await ref.read(localDbProvider).savePendingCustomer(
              clientId: localCustomer.id,
              payload: payload,
            );
        await ref.read(syncProvider.notifier).refreshPendingCount();
        await ref.read(notificationProvider.notifier).notify(
              c == null
                  ? 'Thêm khách hàng mới (Offline)'
                  : 'Cập nhật khách hàng (Offline)',
              '$name${phone != null ? ' • $phone' : ''}',
              type: 'customer',
            );
        await ref.read(customersProvider.notifier).load();
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    }
  }

  Future<void> _payDebt(DebtRecord d) async {
    final amountCtrl = TextEditingController(text: '${d.amount}');
    final noteCtrl = TextEditingController();
    String method = 'CASH';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text('Thanh toán công nợ: ${d.targetName}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Công nợ hiện tại: ${fmtMoney(d.amount)}'),
                const SizedBox(height: 10),
                TextField(
                  controller: amountCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Số tiền thanh toán (VND)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'CASH', label: Text('Tiền mặt')),
                    ButtonSegment(value: 'VIETQR', label: Text('Chuyển khoản')),
                  ],
                  selected: {method},
                  onSelectionChanged: (v) => setDlg(() => method = v.first),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: noteCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Ghi chú',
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
              child: const Text('Xác nhận thu/trả nợ'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;

    final amount = parseMoneyInput(amountCtrl.text);
    if (amount <= 0) return;

    if (ref.read(settingsProvider).standaloneMode) {
      final localCusts = await ref.read(localDbProvider).getCustomers();
      for (final c in localCusts) {
        if (c.id == d.targetId) {
          final newDebt = (c.debt - amount) < 0 ? 0 : (c.debt - amount);
          await ref.read(localDbProvider).upsertCustomer(
                Customer(
                  id: c.id,
                  name: c.name,
                  phone: c.phone,
                  address: c.address,
                  points: c.points,
                  debt: newDebt,
                ),
              );
          break;
        }
      }
      await ref.read(notificationProvider.notifier).notify(
            'Đã thu nợ ${d.targetName}',
            'Đã ghi nhận thanh toán ${fmtMoney(amount)}',
            type: 'payment',
          );
      await _loadDebts();
      await ref.read(customersProvider.notifier).load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Đã ghi nhận thanh toán ${fmtMoney(amount)}')),
        );
      }
      return;
    }

    try {
      await ref.read(apiClientProvider).post('/debts/pay', {
        if (d.targetType == 'CUSTOMER') 'customerId': d.targetId,
        if (d.targetType == 'SUPPLIER') 'supplierId': d.targetId,
        'amount': amount,
        'method': method,
        'note': noteCtrl.text.trim(),
      });
      await ref.read(notificationProvider.notifier).notify(
            'Đã thu/trả nợ ${d.targetName}',
            'Đã ghi nhận thanh toán ${fmtMoney(amount)}',
            type: 'payment',
          );
      await _loadDebts();
      await ref.read(customersProvider.notifier).load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Đã ghi nhận thanh toán ${fmtMoney(amount)}')),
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
    final customers = ref.watch(customersProvider);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Khách hàng & Công nợ'),
        bottom: TabBar(
          controller: _tabCtrl,
          tabs: const [
            Tab(text: 'Khách hàng'),
            Tab(text: 'Công nợ'),
          ],
        ),
      ),
      body: TabBarView(
        controller: _tabCtrl,
        children: [
          // Tab 1: Khách hàng
          RefreshIndicator(
            onRefresh: () => ref.read(customersProvider.notifier).load(),
            child: customers.loading && customers.items.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : customers.items.isEmpty
                    ? Center(child: Text(customers.error ?? 'Chưa có khách hàng'))
                    : ListView.separated(
                        itemCount: customers.items.length,
                        separatorBuilder: (_, __) => const Divider(height: 1),
                        itemBuilder: (_, i) {
                          final c = customers.items[i];
                          return ListTile(
                            leading: const CircleAvatar(child: Icon(Icons.person)),
                            title: Text(
                              c.name,
                              style: const TextStyle(fontWeight: FontWeight.w600),
                            ),
                            subtitle: Text(
                              '${c.phone ?? 'Chưa có SĐT'} • Điểm: ${c.points}',
                            ),
                            trailing: c.debt > 0
                                ? Text(
                                    'Nợ ${fmtMoney(c.debt)}',
                                    style: const TextStyle(
                                      color: Colors.red,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  )
                                : const Text('Không nợ'),
                            onTap: () => _openCustomerForm(c),
                          );
                        },
                      ),
          ),
          // Tab 2: Công nợ
          RefreshIndicator(
            onRefresh: _loadDebts,
            child: _loadingDebts
                ? const Center(child: CircularProgressIndicator())
                : _debtError != null
                    ? Center(child: Text(_debtError!))
                    : _debts.isEmpty
                        ? const Center(child: Text('Không có công nợ cần thu/trả'))
                        : ListView.separated(
                            itemCount: _debts.length,
                            separatorBuilder: (_, __) => const Divider(height: 1),
                            itemBuilder: (_, i) {
                              final d = _debts[i];
                              return ListTile(
                                leading: CircleAvatar(
                                  backgroundColor: Colors.red.shade100,
                                  child: Icon(
                                    d.targetType == 'SUPPLIER'
                                        ? Icons.local_shipping
                                        : Icons.account_balance_wallet,
                                    color: Colors.red.shade900,
                                  ),
                                ),
                                title: Text(
                                  d.targetName,
                                  style: const TextStyle(fontWeight: FontWeight.w600),
                                ),
                                subtitle: Text(
                                  '${d.targetType == 'SUPPLIER' ? 'Nhà cung cấp' : 'Khách hàng'}'
                                  '${d.phone != null ? ' • ${d.phone}' : ''}',
                                ),
                                trailing: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      fmtMoney(d.amount),
                                      style: const TextStyle(
                                        color: Colors.red,
                                        fontWeight: FontWeight.bold,
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    FilledButton.tonal(
                                      onPressed: () => _payDebt(d),
                                      child: const Text('Thu/Trả'),
                                    ),
                                  ],
                                ),
                              );
                            },
                          ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openCustomerForm(),
        icon: const Icon(Icons.person_add),
        label: const Text('Thêm KH'),
      ),
    );
  }
}
