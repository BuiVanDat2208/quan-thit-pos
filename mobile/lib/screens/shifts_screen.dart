import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/notification_provider.dart';

class ShiftsScreen extends ConsumerStatefulWidget {
  const ShiftsScreen({super.key});

  @override
  ConsumerState<ShiftsScreen> createState() => _ShiftsScreenState();
}

class _ShiftsScreenState extends ConsumerState<ShiftsScreen> {
  static const _localShiftKey = 'local_current_shift_json';

  bool _loading = true;
  bool _submitting = false;
  Shift? _currentShift;
  String? _error;

  final _cashCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  @override
  void dispose() {
    _cashCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  Future<Shift?> _loadLocalShift() async {
    final prefs = ref.read(sharedPrefsProvider);
    final raw = prefs.getString(_localShiftKey);
    if (raw == null || raw.isEmpty) return null;
    try {
      final map = asMap(jsonDecode(raw));
      final base = Shift.fromJson(map);
      if (!base.isOpen) return null;
      // Cộng doanh thu tiền mặt local kể từ khi mở ca
      final openedDt = DateTime.tryParse(base.openedAt ?? '') ?? DateTime.now();
      final ordersRaw = await ref.read(localDbProvider).getAllLocalOrders();
      int cashSales = 0;
      for (final oRaw in ordersRaw) {
        final o = Order.fromJson(oRaw, offlinePending: true);
        if (o.status != 'PAID' || o.effectivePaymentMethod != 'CASH') continue;
        final created = DateTime.tryParse(o.createdAt ?? '');
        if (created != null && !created.isBefore(openedDt)) {
          cashSales += o.paid > 0 ? o.paid : o.total;
        }
      }
      return Shift(
        id: base.id,
        storeId: base.storeId,
        userId: base.userId,
        userName: base.userName,
        status: base.status,
        openingCash: base.openingCash,
        closingCash: base.closingCash,
        expectedCash: base.openingCash + cashSales,
        openedAt: base.openedAt,
        closedAt: base.closedAt,
        note: base.note,
      );
    } catch (_) {
      return null;
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    if (ref.read(settingsProvider).standaloneMode) {
      final local = await _loadLocalShift();
      if (mounted) {
        setState(() {
          _currentShift = local;
          _loading = false;
        });
      }
      return;
    }
    try {
      final res = await ref.read(apiClientProvider).get('/shifts/current');
      final data = asMap(res.data);
      setState(() {
        _currentShift =
            (data.isNotEmpty && data['id'] != null) ? Shift.fromJson(data) : null;
        _loading = false;
      });
    } catch (e) {
      if (isNetworkError(e)) {
        final local = await _loadLocalShift();
        if (mounted) {
          setState(() {
            _currentShift = local;
            _loading = false;
          });
        }
      } else {
        setState(() {
          _loading = false;
          _error = apiErrorMessage(e);
        });
      }
    }
  }

  Future<void> _openShift() async {
    setState(() => _submitting = true);
    final openingCash = parseMoneyInput(_cashCtrl.text);
    final note = _noteCtrl.text.trim();

    if (ref.read(settingsProvider).standaloneMode) {
      final user = ref.read(authProvider).user;
      final shiftMap = {
        'id': 'local-shift-${const Uuid().v4()}',
        'storeId': ref.read(selectedStoreIdProvider) ?? 'local-store-1',
        'userId': user?.id,
        'userName': user?.name ?? 'Thu ngân',
        'status': 'OPEN',
        'openingCash': openingCash,
        'expectedCash': openingCash,
        'openedAt': DateTime.now().toIso8601String(),
        'note': note,
      };
      await ref
          .read(sharedPrefsProvider)
          .setString(_localShiftKey, jsonEncode(shiftMap));
      await ref.read(notificationProvider.notifier).notify(
            'Đã mở ca làm việc',
            'Tiền đầu ca: ${fmtMoney(openingCash)}',
            type: 'info',
          );
      _cashCtrl.clear();
      _noteCtrl.clear();
      await _load();
      if (mounted) {
        setState(() => _submitting = false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Colors.green,
            content: Text('Đã mở ca làm việc thành công (Offline)'),
          ),
        );
      }
      return;
    }

    try {
      await ref.read(apiClientProvider).post('/shifts/open', {
        'openingCash': openingCash,
        'note': note,
      });
      _cashCtrl.clear();
      _noteCtrl.clear();
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Colors.green,
            content: Text('Đã mở ca làm việc thành công'),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _closeShift() async {
    final shift = _currentShift;
    if (shift == null) return;
    setState(() => _submitting = true);
    final closingCash = parseMoneyInput(_cashCtrl.text);
    final note = _noteCtrl.text.trim();

    if (ref.read(settingsProvider).standaloneMode) {
      await ref.read(sharedPrefsProvider).remove(_localShiftKey);
      final diff = closingCash - shift.expectedCash;
      await ref.read(notificationProvider.notifier).notify(
            'Đã đóng ca làm việc',
            'Thực kiểm: ${fmtMoney(closingCash)} • Chênh lệch: ${diff >= 0 ? '+' : ''}${fmtMoney(diff)}',
            type: 'info',
          );
      _cashCtrl.clear();
      _noteCtrl.clear();
      await _load();
      if (mounted) {
        setState(() => _submitting = false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Colors.green,
            content: Text('Đã đóng ca làm việc (Offline)'),
          ),
        );
      }
      return;
    }

    try {
      await ref.read(apiClientProvider).post('/shifts/${shift.id}/close', {
        'closingCash': closingCash,
        'note': note,
      });
      _cashCtrl.clear();
      _noteCtrl.clear();
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Colors.green,
            content: Text('Đã đóng ca làm việc'),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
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
    final shift = _currentShift;
    final entered = parseMoneyInput(_cashCtrl.text);
    final diff = shift != null ? (entered - shift.expectedCash) : 0;

    return Scaffold(
      appBar: AppBar(title: const Text('Quản lý Ca làm việc')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (_error != null)
                    Card(
                      color: Theme.of(context).colorScheme.errorContainer,
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Text(_error!),
                      ),
                    ),
                  if (shift != null && shift.isOpen) ...[
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const Icon(Icons.lock_open, color: Colors.green),
                                const SizedBox(width: 8),
                                const Text(
                                  'Ca đang mở',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                                const Spacer(),
                                Chip(
                                  label: const Text('ĐANG MỞ'),
                                  backgroundColor: Colors.green.shade100,
                                ),
                              ],
                            ),
                            const Divider(height: 20),
                            _infoRow('Mở lúc:', fmtDate(shift.openedAt)),
                            _infoRow('Tiền đầu ca:', fmtMoney(shift.openingCash)),
                            _infoRow(
                              'Tiền mặt dự kiến:',
                              fmtMoney(shift.expectedCash),
                              bold: true,
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text(
                      'Kết ca (Đóng ca)',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _cashCtrl,
                      keyboardType: TextInputType.number,
                      onChanged: (_) => setState(() {}),
                      decoration: const InputDecoration(
                        labelText: 'Tiền mặt thực tế kiểm đếm (VND)',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    if (_cashCtrl.text.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(
                        'Chênh lệch: ${diff >= 0 ? '+' : ''}${fmtMoney(diff)}',
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: diff == 0
                              ? Colors.green.shade700
                              : (diff > 0 ? Colors.blue.shade700 : Colors.red),
                        ),
                      ),
                    ],
                    const SizedBox(height: 10),
                    TextField(
                      controller: _noteCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Ghi chú đóng ca',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 16),
                    FilledButton.icon(
                      onPressed: _submitting ? null : _closeShift,
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.red.shade700,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      icon: const Icon(Icons.lock),
                      label: const Text('Đóng ca làm việc'),
                    ),
                  ] else ...[
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            const Row(
                              children: [
                                Icon(Icons.schedule, size: 28),
                                SizedBox(width: 8),
                                Text(
                                  'Chưa có ca nào đang mở',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 12),
                            TextField(
                              controller: _cashCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(
                                labelText: 'Tiền mặt đầu ca (VND)',
                                hintText: 'Ví dụ: 1000000',
                                border: OutlineInputBorder(),
                              ),
                            ),
                            const SizedBox(height: 10),
                            TextField(
                              controller: _noteCtrl,
                              decoration: const InputDecoration(
                                labelText: 'Ghi chú mở ca',
                                border: OutlineInputBorder(),
                              ),
                            ),
                            const SizedBox(height: 16),
                            FilledButton.icon(
                              onPressed: _submitting ? null : _openShift,
                              style: FilledButton.styleFrom(
                                padding: const EdgeInsets.symmetric(vertical: 14),
                              ),
                              icon: const Icon(Icons.play_arrow),
                              label: const Text('Mở ca bán hàng'),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ],
              ),
      ),
    );
  }

  Widget _infoRow(String label, String value, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label),
          Text(
            value,
            style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal),
          ),
        ],
      ),
    );
  }
}
