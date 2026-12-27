import 'dart:convert';
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/notification_provider.dart';

class _StaffOption {
  final String id;
  final String name;
  final String phone;
  final String role;

  const _StaffOption({
    required this.id,
    required this.name,
    this.phone = '',
    this.role = 'CASHIER',
  });
}

/// Màn hình chuyên biệt "💰 Thu chi & Tính lương NV" cho Chủ quán (OWNER) & Quản lý (MANAGER):
/// - Tab 1: 📒 Thu chi (Mua đồ) — theo dõi chi mua đồ theo từng người + tổng thu/chi/chênh lệch.
/// - Tab 2: 💵 Tính lương NV — tự động đồng bộ toàn bộ nhân viên (kể cả NV tạo bằng SĐT),
///   tăng/giảm nhanh số ca/ngày/giờ, chỉnh thưởng/phụ cấp/tạm ứng/phạt, và chi trả lương tự ghi Sổ Chi.
class FinancePayrollScreen extends ConsumerStatefulWidget {
  const FinancePayrollScreen({super.key});

  @override
  ConsumerState<FinancePayrollScreen> createState() =>
      _FinancePayrollScreenState();
}

class _FinancePayrollScreenState extends ConsumerState<FinancePayrollScreen> {
  static const _uuid = Uuid();
  static const String _customPersonValue = '__CUSTOM__';

  bool _loading = true;
  bool _offlineMode = false;

  // Cashbook state
  List<CashbookEntry> _entries = [];
  String _typeFilter = 'ALL'; // ALL | EXPENSE | INCOME
  String? _selectedPersonFilter;

  // Payroll state
  late DateTime _selectedMonthDate;
  List<StaffPayroll> _payrolls = [];
  List<_StaffOption> _allUsers = [];
  StreamSubscription<Map<String, dynamic>>? _dataChangedSub;

  String get _monthKey =>
      '${_selectedMonthDate.year}-${_selectedMonthDate.month.toString().padLeft(2, '0')}';

  String get _monthLabel =>
      'Tháng ${_selectedMonthDate.month.toString().padLeft(2, '0')}/${_selectedMonthDate.year}';

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _selectedMonthDate = DateTime(now.year, now.month);
    Future.microtask(_loadAll);
    _dataChangedSub = ref
        .read(socketServiceProvider)
        .dataChangedStream
        .listen((_) {
      if (mounted) _loadAll();
    });
  }

  @override
  void dispose() {
    _dataChangedSub?.cancel();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    final db = ref.read(localDbProvider);
    if (ref.read(settingsProvider).standaloneMode) await db.seedFinanceDemoIfEmpty();

    final users = await _loadAllUsers();
    final entries = await _loadCashbookEntries();
    final payrolls = await _loadPayrollsForMonth(_monthKey, users);

    if (mounted) {
      setState(() {
        _allUsers = users;
        _entries = entries;
        _payrolls = payrolls;
        _loading = false;
      });
    }
  }

  Future<List<_StaffOption>> _loadAllUsers() async {
    final db = ref.read(localDbProvider);
    final settings = ref.read(settingsProvider);
    final byId = <String, _StaffOption>{};

    // 1) Luôn đọc danh sách SQLite (bao gồm cả NV tạo bằng SĐT)
    final localRows = await db.getLocalUsers();
    for (final row in localRows) {
      final id = asStr(row['id']) ?? '';
      if (id.isEmpty) continue;
      byId[id] = _StaffOption(
        id: id,
        name: asStr(row['name']) ?? 'Nhân viên',
        phone: asStr(row['phone']) ?? '',
        role: (asStr(row['role']) ?? 'CASHIER').toUpperCase(),
      );
    }

    // 2) Đồng bộ thêm từ API /users khi trực tuyến
    if (!settings.standaloneMode) {
      try {
        final res = await ref.read(apiClientProvider).get('/users', query: {
          'page': 1,
          'limit': 100,
        });
        byId.clear();
        for (final raw in unwrapList(res.data)) {
          final m = asMap(raw);
          final id = asStr(m['id']) ?? '';
          if (id.isEmpty) continue;
          final phone = asStr(m['phone']) ?? '';
          final name = asStr(m['fullName']) ?? asStr(m['name']) ?? 'Nhân viên';
          final role = (asStr(m['role']) ?? 'CASHIER').toUpperCase();

          // Tránh trùng nhân viên cùng SĐT giữa online & local
          String? duplicateKey;
          if (phone.isNotEmpty) {
            for (final entry in byId.entries) {
              if (entry.value.phone == phone && entry.key != id) {
                duplicateKey = entry.key;
                break;
              }
            }
          }
          if (duplicateKey != null) {
            byId.remove(duplicateKey);
          }
          byId[id] = _StaffOption(
            id: id,
            name: name,
            phone: phone,
            role: role,
          );
        }
        _offlineMode = false;
      } catch (_) {
        _offlineMode = true;
      }
    } else {
      _offlineMode = true;
    }

    final list = byId.values.toList()
      ..sort((a, b) {
        if (a.role == 'OWNER' && b.role != 'OWNER') return -1;
        if (a.role != 'OWNER' && b.role == 'OWNER') return 1;
        return a.name.compareTo(b.name);
      });
    return list;
  }

  Future<List<CashbookEntry>> _loadCashbookEntries() async {
    final db = ref.read(localDbProvider);
    final settings = ref.read(settingsProvider);

    if (!settings.standaloneMode) {
      try {
        final res = await ref.read(apiClientProvider).get('/cashbook', query: {
          'limit': 200,
        });
        final remote = unwrapList(res.data)
            .map((e) => CashbookEntry.fromJson(asMap(e)))
            .where((e) => e.id.isNotEmpty)
            .toList();
        for (final item in remote) {
          await db.upsertCashbookEntry(item);
        }
        return remote;
      } catch (_) {
        // Giữ dữ liệu SQLite cục bộ
      }
    }

    return db.getCashbookEntries();
  }

  Future<List<StaffPayroll>> _loadPayrollsForMonth(
    String month,
    List<_StaffOption> users,
  ) async {
    final db = ref.read(localDbProvider);
    final settings = ref.read(settingsProvider);

    if (!settings.standaloneMode) {
      try {
        final res = await ref.read(apiClientProvider).get('/payroll', query: {
          'month': month,
        });
        final remote = unwrapList(res.data)
            .map((e) => StaffPayroll.fromJson(asMap(e)))
            .where((e) => e.id.isNotEmpty)
            .toList();
        for (final item in remote) {
          await db.upsertPayroll(item);
        }
        return remote;
      } catch (_) {
        // Dùng dữ liệu SQLite
      }
    }

    final existing = await db.getPayrolls(month);
    final byUserId = <String, StaffPayroll>{
      for (final p in existing) p.userId: p,
    };
    final byPhone = <String, StaffPayroll>{
      for (final p in existing)
        if (p.staffPhone.isNotEmpty) p.staffPhone: p,
    };

    // Tự động đồng bộ bảng lương cho mọi nhân viên (MANAGER / CASHIER), kể cả mới tạo bằng SĐT
    final staffUsers = users.where((u) => u.role != 'OWNER').toList();
    for (final staff in staffUsers) {
      final matched = byUserId[staff.id] ??
          (staff.phone.isNotEmpty ? byPhone[staff.phone] : null);
      if (matched == null) {
        final defaultRate = staff.role == 'MANAGER' ? 350000 : 250000;
        final draft = StaffPayroll(
          id: 'pay-$month-${staff.id}',
          userId: staff.id,
          staffName: staff.name,
          staffPhone: staff.phone,
          role: staff.role,
          month: month,
          salaryType: 'THEO_CA',
          baseRate: defaultRate,
          workUnits: 0,
          bonus: 0,
          allowance: 0,
          advance: 0,
          penalty: 0,
          totalSalary: 0,
          status: 'DRAFT',
          note: '',
        );
        await db.upsertPayroll(draft);
        byUserId[staff.id] = draft;
      } else if (matched.staffName != staff.name ||
          (staff.phone.isNotEmpty && matched.staffPhone != staff.phone)) {
        final synced = matched.copyWith(
          staffName: staff.name,
          staffPhone: staff.phone.isNotEmpty ? staff.phone : matched.staffPhone,
          role: staff.role,
        );
        await db.upsertPayroll(synced);
        byUserId[synced.userId] = synced;
      }
    }

    return db.getPayrolls(month);
  }

  Future<void> _changeMonth(int deltaMonths) async {
    setState(() {
      _selectedMonthDate = DateTime(
        _selectedMonthDate.year,
        _selectedMonthDate.month + deltaMonths,
      );
    });
    final payrolls = await _loadPayrollsForMonth(_monthKey, _allUsers);
    if (mounted) {
      setState(() => _payrolls = payrolls);
    }
  }

  // ===================== TAB 1: THU CHI ACTIONS =====================

  Future<void> _openCashbookForm({CashbookEntry? editing}) async {
    String type = editing?.type ?? 'EXPENSE';
    String category = editing?.category ?? cashbookQuickCategories.first;
    String method = editing?.method ?? 'CASH';
    final amountCtrl = TextEditingController(
      text: initNumText(editing?.amount),
    );
    final noteCtrl = TextEditingController(text: editing?.note ?? '');

    final currentUser = ref.read(authProvider).user;
    String selectedStaffId = _customPersonValue;
    String initialCustomName = editing?.personName ?? '';

    if (editing != null) {
      final found = _allUsers.where(
        (u) => u.id == editing.personId || u.name == editing.personName,
      );
      if (found.isNotEmpty) {
        selectedStaffId = found.first.id;
        initialCustomName = found.first.name;
      }
    } else if (_allUsers.isNotEmpty) {
      final matchedMe = currentUser != null
          ? _allUsers.where(
              (u) => u.id == currentUser.id || u.name == currentUser.name,
            )
          : const <_StaffOption>[];
      final picked = matchedMe.isNotEmpty ? matchedMe.first : _allUsers.first;
      selectedStaffId = picked.id;
      initialCustomName = picked.name;
    }

    final personCtrl = TextEditingController(text: initialCustomName);
    String? errText;
    bool saving = false;

    const quickAmounts = <int>[50000, 100000, 200000, 500000, 1000000];

    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final isExpense = type == 'EXPENSE';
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
                        isExpense
                            ? Icons.shopping_bag_outlined
                            : Icons.savings_outlined,
                        color: isExpense
                            ? Colors.red.shade700
                            : Colors.green.shade700,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          editing == null
                              ? 'Thêm phiếu Thu / Chi'
                              : 'Chỉnh sửa phiếu Thu / Chi',
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close),
                        onPressed:
                            saving ? null : () => Navigator.of(ctx).pop(false),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  SegmentedButton<String>(
                    segments: const [
                      ButtonSegment<String>(
                        value: 'EXPENSE',
                        icon: Icon(Icons.arrow_upward, size: 16),
                        label: Text('Chi (Mua đồ)'),
                      ),
                      ButtonSegment<String>(
                        value: 'INCOME',
                        icon: Icon(Icons.arrow_downward, size: 16),
                        label: Text('Thu'),
                      ),
                    ],
                    selected: {type},
                    onSelectionChanged: (s) {
                      setDlg(() {
                        type = s.first;
                        if (type == 'INCOME' &&
                            !category.toLowerCase().contains('thu')) {
                          category = 'Thu khác';
                        } else if (type == 'EXPENSE' &&
                            category == 'Thu khác') {
                          category = cashbookQuickCategories.first;
                        }
                      });
                    },
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Danh mục nhanh:',
                    style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: cashbookQuickCategories.map((cat) {
                      final sel = category == cat;
                      return ChoiceChip(
                        label: Text(
                          cat,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight:
                                sel ? FontWeight.bold : FontWeight.normal,
                          ),
                        ),
                        selected: sel,
                        visualDensity: VisualDensity.compact,
                        onSelected: (_) => setDlg(() => category = cat),
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    value: selectedStaffId,
                    decoration: const InputDecoration(
                      labelText: 'Người mua đồ / thực hiện',
                      prefixIcon: Icon(Icons.person_outline),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                    items: [
                      ..._allUsers.map(
                        (u) => DropdownMenuItem<String>(
                          value: u.id,
                          child: Text(
                            u.phone.isNotEmpty
                                ? '${u.name} (${u.phone})'
                                : u.name,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                      const DropdownMenuItem<String>(
                        value: _customPersonValue,
                        child: Text('✏️ Nhập tên tự do...'),
                      ),
                    ],
                    onChanged: (val) {
                      if (val == null) return;
                      setDlg(() {
                        selectedStaffId = val;
                        if (val == _customPersonValue) {
                          personCtrl.clear();
                        } else {
                          final u = _allUsers.firstWhere((e) => e.id == val);
                          personCtrl.text = u.name;
                        }
                      });
                    },
                  ),
                  if (selectedStaffId == _customPersonValue) ...[
                    const SizedBox(height: 10),
                    TextField(
                      controller: personCtrl,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(
                        labelText: 'Nhập tên người mua đồ *',
                        hintText: 'VD: Cô Hoa giao rau, Anh Tuấn...',
                        prefixIcon: Icon(Icons.edit_outlined),
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  TextField(
                    controller: amountCtrl,
                    keyboardType: TextInputType.number,
                    onChanged: (_) => setDlg(() => errText = null),
                    decoration: const InputDecoration(
                      labelText: 'Số tiền (VND) *',
                      hintText: 'VD: 350000',
                      prefixIcon: Icon(Icons.payments_outlined),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: quickAmounts.map((amt) {
                      final label =
                          amt >= 1000000 ? '${amt ~/ 1000000}tr' : '${amt ~/ 1000}k';
                      return ActionChip(
                        label: Text(label, style: const TextStyle(fontSize: 12)),
                        visualDensity: VisualDensity.compact,
                        onPressed: () {
                          amountCtrl.text = '$amt';
                          setDlg(() => errText = null);
                        },
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      const Text(
                        'Hình thức:',
                        style: TextStyle(
                          fontWeight: FontWeight.w600,
                          fontSize: 13,
                        ),
                      ),
                      const SizedBox(width: 10),
                      ChoiceChip(
                        label: const Text('Tiền mặt'),
                        selected: method == 'CASH',
                        visualDensity: VisualDensity.compact,
                        onSelected: (_) => setDlg(() => method = 'CASH'),
                      ),
                      const SizedBox(width: 8),
                      ChoiceChip(
                        label: const Text('Chuyển khoản'),
                        selected: method == 'TRANSFER',
                        visualDensity: VisualDensity.compact,
                        onSelected: (_) => setDlg(() => method = 'TRANSFER'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: noteCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(
                      labelText: 'Ghi chú chi tiết (tùy chọn)',
                      hintText: 'VD: 5kg ba chỉ bò + 2 bao than hoa...',
                      prefixIcon: Icon(Icons.notes_outlined),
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
                    onPressed: saving
                        ? null
                        : () async {
                            final amount = parseMoneyInput(amountCtrl.text);
                            final personName = personCtrl.text.trim();
                            if (personName.isEmpty) {
                              setDlg(
                                () => errText = 'Vui lòng chọn hoặc nhập tên người mua',
                              );
                              return;
                            }
                            if (amount <= 0) {
                              setDlg(
                                () => errText = 'Vui lòng nhập số tiền lớn hơn 0',
                              );
                              return;
                            }

                            setDlg(() {
                              saving = true;
                              errText = null;
                            });

                            final entry = CashbookEntry(
                              id: editing?.id ?? 'cb-${_uuid.v4()}',
                              type: type,
                              category: category,
                              amount: amount,
                              method: method,
                              personId: selectedStaffId == _customPersonValue
                                  ? null
                                  : selectedStaffId,
                              personName: personName,
                              note: noteCtrl.text.trim(),
                              date: editing?.date ?? DateTime.now(),
                            );

                            try {
                              await _saveCashbookEntry(
                                entry,
                                isEdit: editing != null,
                              );
                              if (ctx.mounted) Navigator.of(ctx).pop(true);
                            } catch (e) {
                              setDlg(() {
                                saving = false;
                                errText = apiErrorMessage(e)
                                    .replaceFirst(RegExp(r'^Exception:\s*'), '');
                              });
                            }
                          },
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      backgroundColor: isExpense
                          ? Theme.of(ctx).colorScheme.primary
                          : Colors.green.shade700,
                    ),
                    icon: saving
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.save_outlined),
                    label: Text(
                      editing == null ? 'Lưu phiếu Thu / Chi' : 'Cập nhật phiếu',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );

    amountCtrl.dispose();
    noteCtrl.dispose();
    personCtrl.dispose();

    if (saved == true && mounted) {
      final entries = await ref.read(localDbProvider).getCashbookEntries();
      setState(() => _entries = entries);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          content: Text(
            editing == null
                ? 'Đã lưu phiếu Thu / Chi thành công!'
                : 'Đã cập nhật phiếu Thu / Chi!',
          ),
        ),
      );
    }
  }

  Future<void> _saveCashbookEntry(
    CashbookEntry entry, {
    required bool isEdit,
  }) async {
    final db = ref.read(localDbProvider);
    final settings = ref.read(settingsProvider);
    CashbookEntry persisted = entry;

    if (!settings.standaloneMode) {
      final api = ref.read(apiClientProvider);
      final res = isEdit
          ? await api.patch('/cashbook/${entry.id}', entry.toJson())
          : await api.post('/cashbook', entry.toJson());
      final remote = CashbookEntry.fromJson(asMap(res.data));
      if (remote.id.isNotEmpty) {
        persisted = remote;
      }
    }

    await db.upsertCashbookEntry(persisted);

    final label = persisted.isExpense ? 'Phiếu Chi' : 'Phiếu Thu';
    final title = '$label • ${persisted.category}';
    final msg =
        '${persisted.personName} • ${fmtMoney(persisted.amount)} (${persisted.methodLabel})';
    await ref.read(notificationProvider.notifier).notify(
          title,
          msg,
          type: 'payment',
        );
    await SystemNotificationService.instance.showNotification(
      title: 'Quan Thit • $title',
      body: msg,
    );
  }

  Future<void> _deleteCashbookEntry(CashbookEntry entry) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Xóa phiếu Thu / Chi?'),
        content: Text(
          'Xóa "${entry.category}" (${fmtMoney(entry.amount)}) của ${entry.personName}?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Hủy'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Xóa'),
          ),
        ],
      ),
    );
    if (confirm != true) return;

    if (!ref.read(settingsProvider).standaloneMode) {
      try {
        await ref.read(apiClientProvider).delete('/cashbook/${entry.id}');
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: Colors.red.shade700,
              content: Text('Không xóa được trên máy chủ: ${apiErrorMessage(e)}'),
            ),
          );
        }
        return;
      }
    }

    await ref.read(localDbProvider).deleteCashbookEntry(entry.id);
    final entries = await ref.read(localDbProvider).getCashbookEntries();
    if (mounted) {
      setState(() {
        _entries = entries;
        if (_selectedPersonFilter != null &&
            !entries.any((e) => e.personName == _selectedPersonFilter)) {
          _selectedPersonFilter = null;
        }
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Đã xóa phiếu Thu / Chi')),
      );
    }
  }

  // ===================== TAB 2: TÍNH LƯƠNG NV ACTIONS =====================

  Future<void> _persistPayroll(StaffPayroll updated) async {
    final db = ref.read(localDbProvider);
    StaffPayroll persisted = updated;

    if (!ref.read(settingsProvider).standaloneMode) {
      final res = await ref
          .read(apiClientProvider)
          .post('/payroll', updated.toJson());
      final remoteMap = asMap(res.data);
      if (remoteMap.isNotEmpty && asStr(remoteMap['id']) != null) {
        final remote = StaffPayroll.fromJson(remoteMap);
        if (remote.id.isNotEmpty) {
          persisted = remote;
        }
      }
    }

    await db.upsertPayroll(persisted);
    final refreshed = ref.read(settingsProvider).standaloneMode ? await db.getPayrolls(_monthKey)
        : [for (final row in _payrolls) if (row.id==updated.id) persisted else row];
    if (mounted) {
      setState(() => _payrolls = refreshed);
    }
  }

  Future<void> _adjustWorkUnits(StaffPayroll payroll, double delta) async {
    if (payroll.isPaid) return;
    final nextUnits = (payroll.workUnits + delta).clamp(0.0, 999.0).toDouble();
    final updated = payroll.copyWith(workUnits: nextUnits);
    try {
      await _persistPayroll(updated);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.red.shade700,
            content: Text('Không lưu được bảng lương lên máy chủ: ${apiErrorMessage(e)}'),
          ),
        );
      }
    }
  }

  Future<void> _openEditPayrollSheet(StaffPayroll payroll) async {
    String salaryType = payroll.salaryType;
    final rateCtrl = TextEditingController(text: '${payroll.baseRate}');
    final unitsCtrl = TextEditingController(text: payroll.formattedWorkUnits);
    final bonusCtrl = TextEditingController(text: '${payroll.bonus}');
    final allowanceCtrl = TextEditingController(text: '${payroll.allowance}');
    final advanceCtrl = TextEditingController(text: '${payroll.advance}');
    final penaltyCtrl = TextEditingController(text: '${payroll.penalty}');
    final noteCtrl = TextEditingController(text: payroll.note);
    bool saving = false;

    double parseUnits(String s) =>
        double.tryParse(s.trim().replaceAll(',', '.')) ?? 0.0;

    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) {
          final rate = parseMoneyInput(rateCtrl.text);
          final units = parseUnits(unitsCtrl.text);
          final bonus = parseMoneyInput(bonusCtrl.text);
          final allowance = parseMoneyInput(allowanceCtrl.text);
          final advance = parseMoneyInput(advanceCtrl.text);
          final penalty = parseMoneyInput(penaltyCtrl.text);
          final previewTotal = StaffPayroll.computeTotalSalary(
            salaryType: salaryType,
            baseRate: rate,
            workUnits: units,
            bonus: bonus,
            allowance: allowance,
            advance: advance,
            penalty: penalty,
          );
          final unitName = StaffPayroll.unitForSalaryType(salaryType);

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
                        Icons.edit_calendar_outlined,
                        color: Theme.of(ctx).colorScheme.primary,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Chỉnh lương • ${payroll.staffName}',
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            Text(
                              '${payroll.roleLabel}'
                              '${payroll.staffPhone.isNotEmpty ? ' • ${payroll.staffPhone}' : ''}'
                              ' • $_monthLabel',
                              style: TextStyle(
                                fontSize: 12,
                                color: Colors.grey.shade600,
                              ),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close),
                        onPressed:
                            saving ? null : () => Navigator.of(ctx).pop(false),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  const Text(
                    'Hình thức tính lương:',
                    style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: payrollSalaryTypes.map((st) {
                      final sel = salaryType == st;
                      return ChoiceChip(
                        label: Text(StaffPayroll.labelForSalaryType(st)),
                        selected: sel,
                        visualDensity: VisualDensity.compact,
                        onSelected: (_) {
                          setDlg(() {
                            salaryType = st;
                            if (st == 'CO_DINH' && rate < 1000000) {
                              rateCtrl.text = '7000000';
                              unitsCtrl.text = '1';
                            } else if (st == 'THEO_GIO' && rate > 100000) {
                              rateCtrl.text = '35000';
                            } else if ((st == 'THEO_CA' || st == 'THEO_NGAY') &&
                                (rate >= 2000000 || rate < 100000)) {
                              rateCtrl.text = '250000';
                            }
                          });
                        },
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        flex: 3,
                        child: TextField(
                          controller: rateCtrl,
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDlg(() {}),
                          decoration: InputDecoration(
                            labelText: salaryType == 'CO_DINH'
                                ? 'Lương cố định / tháng'
                                : 'Đơn giá / $unitName (VND)',
                            border: const OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                      if (salaryType != 'CO_DINH') ...[
                        const SizedBox(width: 8),
                        Expanded(
                          flex: 2,
                          child: TextField(
                            controller: unitsCtrl,
                            keyboardType: const TextInputType.numberWithOptions(
                              decimal: true,
                            ),
                            onChanged: (_) => setDlg(() {}),
                            decoration: InputDecoration(
                              labelText: 'Số $unitName',
                              border: const OutlineInputBorder(),
                              isDense: true,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: bonusCtrl,
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDlg(() {}),
                          decoration: const InputDecoration(
                            labelText: 'Thưởng (+)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: allowanceCtrl,
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDlg(() {}),
                          decoration: const InputDecoration(
                            labelText: 'Phụ cấp (+)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: advanceCtrl,
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDlg(() {}),
                          decoration: const InputDecoration(
                            labelText: 'Tạm ứng (-)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: penaltyCtrl,
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDlg(() {}),
                          decoration: const InputDecoration(
                            labelText: 'Phạt / Khấu trừ (-)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: noteCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Ghi chú bảng lương',
                      hintText: 'VD: Thưởng chuyên cần, ứng giữa tháng...',
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 12),
                  // Xem trước Thực lĩnh trực tiếp
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 12,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.green.shade50,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: Colors.green.shade300),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'THỰC LĨNH DỰ KIẾN:',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                          ),
                        ),
                        Text(
                          fmtMoney(previewTotal),
                          style: TextStyle(
                            fontSize: 19,
                            fontWeight: FontWeight.w800,
                            color: Colors.green.shade800,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    onPressed: saving
                        ? null
                        : () async {
                            setDlg(() => saving = true);
                            final updated = payroll.copyWith(
                              salaryType: salaryType,
                              baseRate: rate,
                              workUnits: salaryType == 'CO_DINH' ? 1.0 : units,
                              bonus: bonus,
                              allowance: allowance,
                              advance: advance,
                              penalty: penalty,
                              totalSalary: previewTotal,
                              note: noteCtrl.text.trim(),
                            );
                            try {
                              await _persistPayroll(updated);
                              if (ctx.mounted) Navigator.of(ctx).pop(true);
                            } catch (e) {
                              setDlg(() => saving = false);
                              if (ctx.mounted) {
                                ScaffoldMessenger.of(ctx).showSnackBar(
                                  SnackBar(
                                    backgroundColor: Colors.red.shade700,
                                    content: Text(
                                      'Không lưu được bảng lương lên máy chủ: ${apiErrorMessage(e)}',
                                    ),
                                  ),
                                );
                              }
                            }
                          },
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    icon: const Icon(Icons.check_circle_outline),
                    label: Text(
                      'Lưu bảng lương (${fmtMoney(previewTotal)})',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );

    rateCtrl.dispose();
    unitsCtrl.dispose();
    bonusCtrl.dispose();
    allowanceCtrl.dispose();
    advanceCtrl.dispose();
    penaltyCtrl.dispose();
    noteCtrl.dispose();

    if (saved == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          content: Text('Đã cập nhật bảng lương ${payroll.staffName}!'),
        ),
      );
    }
  }

  Future<void> _payStaffSalary(StaffPayroll payroll) async {
    if (payroll.isPaid) return;
    String method = 'CASH';
    final settings=ref.read(settingsProvider);
    final owner=ref.read(authProvider).user?.role=='OWNER';
    final payload={'userId':payroll.userId,'amount':payroll.totalSalary,'month':payroll.month};
    Map<String,dynamic>? preview;
    bool confirmedTransfer=false;
    bool loading=false;
    String? error;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          scrollable:true,
          title: const Row(
            children: [
              Icon(Icons.payments_rounded, color: Colors.green),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Xác nhận chi trả lương',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
                ),
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Nhân viên: ${payroll.staffName}',
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
              if (payroll.staffPhone.isNotEmpty)
                Text(
                  'SĐT: ${payroll.staffPhone}',
                  style: TextStyle(fontSize: 12.5, color: Colors.grey.shade700),
                ),
              const SizedBox(height: 8),
              Text(
                'Thực lĩnh: ${fmtMoney(payroll.totalSalary)}',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: Theme.of(ctx).colorScheme.primary,
                ),
              ),
              const SizedBox(height: 10),
              const Text(
                'Hình thức chi trả:',
                style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                children: [
                  ChoiceChip(
                    label: const Text('Tiền mặt'),
                    selected: method == 'CASH',
                    onSelected: loading?null:(_) => setDlg(() {method='CASH';confirmedTransfer=false;preview=null;error=null;}),
                  ),
                  if (owner && !settings.standaloneMode)
                    ChoiceChip(label:const Text('VietQR'),selected:method=='VIETQR',
                      onSelected:loading?null:(_) async {
                        setDlg((){loading=true;method='VIETQR';error=null;preview=null;confirmedTransfer=false;});
                        try {
                          final response=await ref.read(apiClientProvider).post('/payroll/${payroll.id}/transfer',payload);
                          if(ctx.mounted) setDlg(()=>preview=asMap(response.data));
                        } catch(e) {
                          if(ctx.mounted) setDlg(()=>error=apiErrorMessage(e));
                        } finally {
                          if(ctx.mounted) setDlg(()=>loading=false);
                        }
                      }),

                ],
              ),
              const SizedBox(height: 10),
              if(loading) const LinearProgressIndicator(),
              if(error!=null) Text(error!,style:const TextStyle(color:Colors.red)),
              if(preview!=null) ...[
                const Text('Tài khoản nhận lương',style:TextStyle(color:Color(0xff831c28),fontWeight:FontWeight.bold)),
                SelectableText('${preview!["accountName"]}\n${preview!["bankName"]} · ${preview!["accountNo"]}'),
                Image.memory(base64Decode(preview!['qrDataUrl'].toString().split(',').last),height:210,fit:BoxFit.contain),
                Text('${fmtMoney(payroll.totalSalary)} · ${preview!["content"]}',textAlign:TextAlign.center),
                const Text('Đối chiếu tên người nhận và số tiền trong ứng dụng ngân hàng trước khi chuyển.'),
                CheckboxListTile(contentPadding:EdgeInsets.zero,value:confirmedTransfer,
                  title:const Text('Ngân hàng đã báo chuyển thành công'),
                  onChanged:(v)=>setDlg(()=>confirmedTransfer=v??false)),
              ],
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: Colors.amber.shade50,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: Colors.amber.shade200),
                ),
                child: const Text(
                  'Hệ thống sẽ tự động ghi 1 phiếu Chi "Trả lương nhân viên" vào Sổ Thu chi.',
                  style: TextStyle(fontSize: 12),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton.icon(
              style: FilledButton.styleFrom(
                backgroundColor: Colors.green.shade700,
              ),
              onPressed: loading || payroll.totalSalary<=0 || (method=='VIETQR' && (!confirmedTransfer||preview?['revision']==null)) ? null : () => Navigator.of(ctx).pop(true),
              icon: const Icon(Icons.check, size: 18),
              label: const Text('Xác nhận đã trả'),
            ),
          ],
        ),
      ),
    );
    if (!mounted || confirmed != true) return;

    final now = DateTime.now();
    final db = ref.read(localDbProvider);


    // 1) Đánh dấu bảng lương đã thanh toán (Online: gọi máy chủ trước)
    if (!settings.standaloneMode) {
      try {
        await ref.read(apiClientProvider).post('/payroll/${payroll.id}/pay', {
          ...payload,'method': method,
          'revision':preview?['revision'],'confirmed':confirmedTransfer,
          'paidAt': now.toIso8601String(),
        });
        if(mounted) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Đã trả lương và ghi một phiếu chi.')));
          await _loadAll();
        }
        return;
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: Colors.red.shade700,
              content: Text('Kiểm tra sổ chi và ngân hàng trước khi thử lại. ${apiErrorMessage(e)}'),
            ),
          );
        }
        return;
      }
    }
    await db.markPayrollPaid(payroll.id, paidAt: now);

    // 2) Tự động ghi 1 khoản Chi "Trả lương nhân viên" vào Sổ Thu chi
    final expenseEntry = CashbookEntry(
      id: 'cb-pay-${payroll.id}-${now.millisecondsSinceEpoch}',
      type: 'EXPENSE',
      category: 'Trả lương nhân viên',
      amount: payroll.totalSalary,
      method: method,
      personId: payroll.userId,
      personName: payroll.staffName,
      note:
          'Chi trả lương $_monthLabel • ${payroll.staffName} (${payroll.salaryTypeLabel})',
      date: now,
    );
    await db.upsertCashbookEntry(expenseEntry);

    // 3) Gửi thông báo trong app & thông báo nổi hệ thống
    final methodLabel = method == 'CASH' ? 'Tiền mặt' : 'Chuyển khoản';
    final msg =
        'Đã chi trả ${fmtMoney(payroll.totalSalary)} cho ${payroll.staffName} ($_monthLabel • $methodLabel)';
    await ref.read(notificationProvider.notifier).notify(
          'Chi trả lương nhân viên',
          msg,
          type: 'payment',
        );
    await SystemNotificationService.instance.showNotification(
      title: 'Quan Thit • Chi trả lương thành công',
      body: msg,
    );

    final updatedEntries = await db.getCashbookEntries();
    final updatedPayrolls = await db.getPayrolls(_monthKey);
    if (mounted) {
      setState(() {
        _entries = updatedEntries;
        _payrolls = updatedPayrolls;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          content: Text(
            'Đã chi trả lương ${payroll.staffName} (${fmtMoney(payroll.totalSalary)}) & tự ghi Sổ Chi!',
          ),
        ),
      );
    }
  }

  // ===================== UI BUILDERS =====================

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text(
            'Thu chi & Tính lương NV',
            style: TextStyle(fontWeight: FontWeight.bold, fontSize: 17),
          ),
          actions: [
            if (_offlineMode)
              Padding(
                padding: const EdgeInsets.only(right: 4),
                child: Chip(
                  visualDensity: VisualDensity.compact,
                  label: const Text('Offline', style: TextStyle(fontSize: 11)),
                  backgroundColor: Colors.amber.shade100,
                ),
              ),
            IconButton(
              tooltip: 'Làm mới',
              onPressed: _loadAll,
              icon: const Icon(Icons.refresh),
            ),
          ],
          bottom: TabBar(
            indicatorColor: cs.primary,
            labelColor: cs.primary,
            labelStyle: const TextStyle(
              fontWeight: FontWeight.bold,
              fontSize: 13.5,
            ),
            tabs: const [
              Tab(text: '📒 Thu chi (Mua đồ)'),
              Tab(text: '💵 Tính lương NV'),
            ],
          ),
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : TabBarView(
                children: [
                  _buildCashbookTab(context),
                  _buildPayrollTab(context),
                ],
              ),
      ),
    );
  }

  Widget _buildCashbookTab(BuildContext context) {
    final cs = Theme.of(context).colorScheme;

    // Tính tổng thu, tổng chi và chi theo từng người
    int totalIncome = 0;
    int totalExpense = 0;
    final expenseByPerson = <String, int>{};

    for (final e in _entries) {
      if (e.isIncome) {
        totalIncome += e.amount;
      } else {
        totalExpense += e.amount;
        final who =
            e.personName.trim().isEmpty ? 'Chưa ghi tên' : e.personName.trim();
        expenseByPerson[who] = (expenseByPerson[who] ?? 0) + e.amount;
      }
    }
    final netBalance = totalIncome - totalExpense;
    final sortedPeople = expenseByPerson.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));

    final visibleEntries = _entries.where((e) {
      if (_typeFilter == 'EXPENSE' && !e.isExpense) return false;
      if (_typeFilter == 'INCOME' && !e.isIncome) return false;
      if (_selectedPersonFilter != null &&
          e.personName.trim() != _selectedPersonFilter) {
        return false;
      }
      return true;
    }).toList();

    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openCashbookForm(),
        icon: const Icon(Icons.add),
        label: const Text(
          '+ Thêm Thu / Chi',
          style: TextStyle(fontWeight: FontWeight.bold),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: _loadAll,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 88),
          children: [
            // Summary card: Tổng Thu / Tổng Chi / Chênh lệch
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [cs.primary, const Color(0xFF8E1418)],
                ),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(
                        Icons.account_balance_wallet_outlined,
                        color: Colors.white,
                        size: 18,
                      ),
                      const SizedBox(width: 6),
                      const Expanded(
                        child: Text(
                          'Tổng quan Sổ Thu Chi',
                          style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.bold,
                            fontSize: 14,
                          ),
                        ),
                      ),
                      Text(
                        '${_entries.length} phiếu',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: _summaryCol(
                          label: 'Tổng Thu',
                          value: fmtMoney(totalIncome),
                          valueColor: Colors.lightGreenAccent.shade200,
                        ),
                      ),
                      Expanded(
                        child: _summaryCol(
                          label: 'Tổng Chi',
                          value: fmtMoney(totalExpense),
                          valueColor: Colors.amber.shade200,
                        ),
                      ),
                      Expanded(
                        child: _summaryCol(
                          label: 'Chênh lệch',
                          value:
                              '${netBalance >= 0 ? '+' : ''}${fmtMoney(netBalance)}',
                          valueColor: Colors.white,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),

            // Chips lọc loại Thu / Chi
            Row(
              children: [
                ChoiceChip(
                  label: Text('Tất cả (${_entries.length})'),
                  selected: _typeFilter == 'ALL',
                  visualDensity: VisualDensity.compact,
                  onSelected: (_) => setState(() => _typeFilter = 'ALL'),
                ),
                const SizedBox(width: 6),
                ChoiceChip(
                  label: const Text('Chỉ Chi'),
                  selected: _typeFilter == 'EXPENSE',
                  visualDensity: VisualDensity.compact,
                  onSelected: (_) => setState(() => _typeFilter = 'EXPENSE'),
                ),
                const SizedBox(width: 6),
                ChoiceChip(
                  label: const Text('Chỉ Thu'),
                  selected: _typeFilter == 'INCOME',
                  visualDensity: VisualDensity.compact,
                  onSelected: (_) => setState(() => _typeFilter = 'INCOME'),
                ),
              ],
            ),

            // Chi theo từng người (chạm để lọc nhanh)
            if (sortedPeople.isNotEmpty) ...[
              const SizedBox(height: 10),
              const Text(
                '👤 Chi mua đồ theo từng người (chạm để lọc):',
                style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
              ),
              const SizedBox(height: 6),
              SizedBox(
                height: 38,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: FilterChip(
                        selected: _selectedPersonFilter == null,
                        visualDensity: VisualDensity.compact,
                        label: const Text(
                          'Tất cả người',
                          style: TextStyle(fontSize: 12),
                        ),
                        onSelected: (_) =>
                            setState(() => _selectedPersonFilter = null),
                      ),
                    ),
                    ...sortedPeople.map((p) {
                      final isSel = _selectedPersonFilter == p.key;
                      return Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: FilterChip(
                          selected: isSel,
                          visualDensity: VisualDensity.compact,
                          label: Text(
                            '${p.key}: ${fmtMoney(p.value)}',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight:
                                  isSel ? FontWeight.bold : FontWeight.w500,
                            ),
                          ),
                          onSelected: (_) {
                            setState(() {
                              _selectedPersonFilter = isSel ? null : p.key;
                            });
                          },
                        ),
                      );
                    }),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 10),

            // Danh sách phiếu Thu / Chi
            if (visibleEntries.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 40),
                child: Column(
                  children: [
                    Icon(
                      Icons.receipt_long_outlined,
                      size: 56,
                      color: Colors.grey.shade400,
                    ),
                    const SizedBox(height: 10),
                    const Text(
                      'Chưa có phiếu Thu / Chi phù hợp',
                      style: TextStyle(fontWeight: FontWeight.bold),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Nhấn "+ Thêm Thu / Chi" để ghi nhận tiền mua thịt, than, rau hoặc thu khác.',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 12.5,
                        color: Colors.grey.shade600,
                      ),
                    ),
                  ],
                ),
              )
            else
              ...visibleEntries.map((entry) => _buildCashbookCard(entry)),
          ],
        ),
      ),
    );
  }

  Widget _buildCashbookCard(CashbookEntry entry) {
    final isExpense = entry.isExpense;
    final accent = isExpense ? Colors.red.shade700 : Colors.green.shade700;

    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  radius: 19,
                  backgroundColor: accent.withOpacity(0.12),
                  child: Icon(
                    isExpense ? Icons.arrow_upward : Icons.arrow_downward,
                    color: accent,
                    size: 20,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        entry.category,
                        style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 14.5,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 7,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.blueGrey.shade50,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              '👤 ${entry.personName}',
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: Colors.blueGrey.shade800,
                              ),
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.grey.shade100,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              entry.methodLabel,
                              style: TextStyle(
                                fontSize: 11,
                                color: Colors.grey.shade700,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 6),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '${isExpense ? '-' : '+'}${fmtMoney(entry.amount)}',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                        color: accent,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      fmtDate(entry.date),
                      style: TextStyle(
                        fontSize: 11,
                        color: Colors.grey.shade600,
                      ),
                    ),
                  ],
                ),
              ],
            ),
            if (entry.note.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                entry.note,
                style: TextStyle(
                  fontSize: 12.5,
                  color: Colors.grey.shade800,
                ),
              ),
            ],
            const Divider(height: 16),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton.icon(
                  onPressed: () => _openCashbookForm(editing: entry),
                  style: TextButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                  ),
                  icon: const Icon(Icons.edit_outlined, size: 16),
                  label: const Text('Sửa'),
                ),
                const SizedBox(width: 4),
                TextButton.icon(
                  onPressed: () => _deleteCashbookEntry(entry),
                  style: TextButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    foregroundColor: Colors.red.shade700,
                  ),
                  icon: const Icon(Icons.delete_outline, size: 16),
                  label: const Text('Xóa'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPayrollTab(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final totalFund = _payrolls.fold<int>(0, (s, p) => s + p.totalSalary);
    final totalPaid = _payrolls
        .where((p) => p.isPaid)
        .fold<int>(0, (s, p) => s + p.totalSalary);
    final totalUnpaid = totalFund - totalPaid;

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 32),
        children: [
          // Bộ chọn tháng
          Card(
            margin: EdgeInsets.zero,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              child: Row(
                children: [
                  IconButton(
                    tooltip: 'Tháng trước',
                    onPressed: () => _changeMonth(-1),
                    icon: const Icon(Icons.chevron_left),
                  ),
                  Expanded(
                    child: Column(
                      children: [
                        Text(
                          _monthLabel,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        Text(
                          '${_payrolls.length} nhân viên trong kỳ lương',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: Colors.grey.shade600,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'Tháng sau',
                    onPressed: () => _changeMonth(1),
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),

          // Summary card: Tổng quỹ lương / Đã trả / Chưa trả
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [Colors.teal.shade800, Colors.teal.shade600],
              ),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                Expanded(
                  child: _summaryCol(
                    label: 'Tổng quỹ lương',
                    value: fmtMoney(totalFund),
                    valueColor: Colors.white,
                  ),
                ),
                Expanded(
                  child: _summaryCol(
                    label: 'Đã trả',
                    value: fmtMoney(totalPaid),
                    valueColor: Colors.lightGreenAccent.shade200,
                  ),
                ),
                Expanded(
                  child: _summaryCol(
                    label: 'Chưa trả',
                    value: fmtMoney(totalUnpaid),
                    valueColor: Colors.amber.shade200,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          if (_payrolls.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 40),
              child: Column(
                children: [
                  Icon(
                    Icons.groups_outlined,
                    size: 56,
                    color: Colors.grey.shade400,
                  ),
                  const SizedBox(height: 10),
                  const Text(
                    'Chưa có nhân viên trong kỳ lương này',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Tạo nhân viên bằng SĐT ở mục Quản lý nhân viên, bảng lương sẽ tự động đồng bộ tại đây.',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 12.5,
                      color: Colors.grey.shade600,
                    ),
                  ),
                ],
              ),
            )
          else
            ..._payrolls.map((p) => _buildPayrollCard(p, cs)),
        ],
      ),
    );
  }

  Widget _buildPayrollCard(StaffPayroll p, ColorScheme cs) {
    final isPaid = p.isPaid;

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(
          color: isPaid ? Colors.green.shade300 : cs.outlineVariant,
          width: isPaid ? 1.4 : 1,
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Header: Tên NV, SĐT, Vai trò, Trạng thái
            Row(
              children: [
                CircleAvatar(
                  backgroundColor: isPaid
                      ? Colors.green.shade100
                      : cs.primary.withOpacity(0.14),
                  child: Icon(
                    isPaid ? Icons.verified_user : Icons.person_outline,
                    color: isPaid ? Colors.green.shade800 : cs.primary,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        p.staffName,
                        style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 15.5,
                        ),
                      ),
                      Text(
                        '${p.roleLabel}'
                        '${p.staffPhone.isNotEmpty ? ' • ${p.staffPhone}' : ''}',
                        style: TextStyle(
                          fontSize: 12,
                          color: Colors.grey.shade700,
                        ),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 9,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: isPaid
                        ? Colors.green.shade100
                        : Colors.amber.shade100,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    isPaid ? 'Đã trả' : 'Chưa trả',
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.bold,
                      color: isPaid
                          ? Colors.green.shade900
                          : Colors.amber.shade900,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),

            // Loại lương + Đơn giá + Nút nhanh - / +1 số ca/ngày/giờ
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: Colors.grey.shade50,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: Colors.grey.shade200),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${p.salaryTypeLabel} • ${fmtMoney(p.baseRate)}/${p.unitLabel}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            fontSize: 13,
                          ),
                        ),
                        if (p.salaryType == 'CO_DINH')
                          Text(
                            'Lương cố định theo tháng',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: Colors.grey.shade600,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (p.salaryType != 'CO_DINH') ...[
                    IconButton(
                      tooltip: 'Giảm 1 ${p.unitLabel}',
                      visualDensity: VisualDensity.compact,
                      onPressed: isPaid || p.workUnits <= 0
                          ? null
                          : () => _adjustWorkUnits(p, -1),
                      icon: const Icon(Icons.remove_circle_outline),
                    ),
                    Text(
                      '${p.formattedWorkUnits} ${p.unitLabel}',
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 14,
                      ),
                    ),
                    IconButton(
                      tooltip: 'Cộng 1 ${p.unitLabel}',
                      visualDensity: VisualDensity.compact,
                      onPressed:
                          isPaid ? null : () => _adjustWorkUnits(p, 1),
                      icon: Icon(
                        Icons.add_circle_outline,
                        color: isPaid ? null : cs.primary,
                      ),
                    ),
                  ],
                ],
              ),
            ),

            // Thưởng / Phụ cấp / Tạm ứng / Phạt
            if (p.bonus > 0 ||
                p.allowance > 0 ||
                p.advance > 0 ||
                p.penalty > 0) ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  if (p.bonus > 0)
                    _miniTag(
                      'Thưởng +${fmtNum(p.bonus)}',
                      Colors.green.shade50,
                      Colors.green.shade800,
                    ),
                  if (p.allowance > 0)
                    _miniTag(
                      'Phụ cấp +${fmtNum(p.allowance)}',
                      Colors.teal.shade50,
                      Colors.teal.shade800,
                    ),
                  if (p.advance > 0)
                    _miniTag(
                      'Tạm ứng -${fmtNum(p.advance)}',
                      Colors.orange.shade50,
                      Colors.orange.shade900,
                    ),
                  if (p.penalty > 0)
                    _miniTag(
                      'Phạt -${fmtNum(p.penalty)}',
                      Colors.red.shade50,
                      Colors.red.shade800,
                    ),
                ],
              ),
            ],
            if (p.note.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                'Ghi chú: ${p.note}',
                style: TextStyle(
                  fontSize: 12,
                  color: Colors.grey.shade700,
                  fontStyle: FontStyle.italic,
                ),
              ),
            ],

            const Divider(height: 18),

            // Tổng Thực lĩnh
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Thực lĩnh:',
                  style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
                ),
                Text(
                  fmtMoney(p.totalSalary),
                  style: TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                    color: isPaid ? Colors.green.shade800 : cs.primary,
                  ),
                ),
              ],
            ),
            if (isPaid && p.paidAt != null)
              Padding(
                padding: const EdgeInsets.only(top: 3),
                child: Text(
                  'Đã chi trả lúc ${fmtDate(p.paidAt)}',
                  style: TextStyle(
                    fontSize: 11.5,
                    color: Colors.green.shade700,
                  ),
                ),
              ),
            const SizedBox(height: 10),

            // Nút hành động: ✏️ Chỉnh sửa & 💸 Chi trả lương
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed:
                        isPaid ? null : () => _openEditPayrollSheet(p),
                    icon: const Icon(Icons.edit_outlined, size: 17),
                    label: const Text('✏️ Chỉnh sửa'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: isPaid
                      ? FilledButton.tonalIcon(
                          onPressed: null,
                          icon: const Icon(Icons.check_circle, size: 17),
                          label: const Text('Đã chi trả'),
                        )
                      : FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: Colors.green.shade700,
                          ),
                          onPressed: () => _payStaffSalary(p),
                          icon: const Icon(Icons.payments_outlined, size: 17),
                          label: const Text('💸 Chi trả lương'),
                        ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _summaryCol({
    required String label,
    required String value,
    required Color valueColor,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(color: Colors.white70, fontSize: 11.5),
        ),
        const SizedBox(height: 3),
        Text(
          value,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            color: valueColor,
            fontSize: 14,
            fontWeight: FontWeight.w800,
          ),
        ),
      ],
    );
  }

  Widget _miniTag(String text, Color bg, Color fg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        text,
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w600,
          color: fg,
        ),
      ),
    );
  }
}
