import '../core/utils.dart';

/// Danh mục thu chi nhanh cho Quán Thịt (Món nướng ngoài sân).
const List<String> cashbookQuickCategories = [
  'Mua thịt & nguyên liệu',
  'Mua than/gas/đá',
  'Mua rau/gia vị',
  'Mặt bằng/điện nước',
  'Trả lương NV',
  'Thu khác',
  'Chi khác',
];

const List<String> payrollSalaryTypes = [
  'THEO_CA',
  'THEO_NGAY',
  'THEO_GIO',
  'CO_DINH',
];

double _asDouble(dynamic v) {
  if (v == null) return 0.0;
  if (v is double) return v;
  if (v is int) return v.toDouble();
  if (v is num) return v.toDouble();
  final s = v.toString().replaceAll(',', '.').replaceAll(RegExp(r'[^0-9\-.]'), '');
  return double.tryParse(s) ?? 0.0;
}

/// Bản ghi sổ Thu / Chi (mua đồ theo từng người, chi phí quán, trả lương...).
class CashbookEntry {
  final String id;
  final String type; // INCOME | EXPENSE
  final String category;
  final int amount;
  final String method; // CASH | TRANSFER
  final String? personId;
  final String personName;
  final String note;
  final DateTime date;

  const CashbookEntry({
    required this.id,
    required this.type,
    required this.category,
    required this.amount,
    this.method = 'CASH',
    this.personId,
    required this.personName,
    this.note = '',
    required this.date,
  });

  bool get isIncome => type.toUpperCase() == 'INCOME';
  bool get isExpense => !isIncome;

  String get methodLabel =>
      method.toUpperCase() == 'CASH' ? 'Tiền mặt' : 'Chuyển khoản';

  CashbookEntry copyWith({
    String? id,
    String? type,
    String? category,
    int? amount,
    String? method,
    String? personId,
    bool clearPersonId = false,
    String? personName,
    String? note,
    DateTime? date,
  }) =>
      CashbookEntry(
        id: id ?? this.id,
        type: type ?? this.type,
        category: category ?? this.category,
        amount: amount ?? this.amount,
        method: method ?? this.method,
        personId: clearPersonId ? null : (personId ?? this.personId),
        personName: personName ?? this.personName,
        note: note ?? this.note,
        date: date ?? this.date,
      );

  factory CashbookEntry.fromJson(Map<String, dynamic> j) {
    final rawType = (asStr(j['type']) ?? 'EXPENSE').toUpperCase();
    final rawMethod = (asStr(j['method']) ??
            asStr(j['paymentMethod']) ??
            'CASH')
        .toUpperCase();
    final dateStr = asStr(j['date']) ?? asStr(j['createdAt']) ?? '';
    return CashbookEntry(
      id: asStr(j['id']) ?? '',
      type: rawType == 'INCOME' ? 'INCOME' : 'EXPENSE',
      category: asStr(j['category']) ?? 'Chi khác',
      amount: asInt(j['amount']),
      method: rawMethod == 'CASH' ? 'CASH' : 'TRANSFER',
      personId: asStr(j['personId']),
      personName: asStr(j['personName']) ?? 'Chưa ghi tên',
      note: asStr(j['note']) ?? '',
      date: DateTime.tryParse(dateStr) ?? DateTime.now(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'type': type,
        'category': category,
        'amount': amount,
        'method': method,
        if (personId != null && personId!.isNotEmpty) 'personId': personId,
        'personName': personName,
        'note': note,
        'date': date.toIso8601String(),
      };

  factory CashbookEntry.fromDbMap(Map<String, dynamic> m) =>
      CashbookEntry.fromJson(m);

  Map<String, dynamic> toDbMap() => {
        'id': id,
        'type': type,
        'category': category,
        'amount': amount,
        'method': method,
        'personId': personId,
        'personName': personName,
        'note': note,
        'date': date.toIso8601String(),
        'updatedAt': DateTime.now().toIso8601String(),
      };
}

/// Bảng tính lương nhân viên theo tháng (Theo ca / ngày / giờ / cố định).
class StaffPayroll {
  final String id;
  final String userId;
  final String staffName;
  final String staffPhone;
  final String role; // MANAGER | CASHIER | OWNER
  final String month; // YYYY-MM
  final String salaryType; // THEO_CA | THEO_NGAY | THEO_GIO | CO_DINH
  final int baseRate;
  final double workUnits;
  final int bonus;
  final int allowance;
  final int advance;
  final int penalty;
  final int totalSalary;
  final String status; // DRAFT | PAID
  final DateTime? paidAt;
  final String note;

  const StaffPayroll({
    required this.id,
    required this.userId,
    required this.staffName,
    this.staffPhone = '',
    this.role = 'CASHIER',
    required this.month,
    this.salaryType = 'THEO_CA',
    this.baseRate = 250000,
    this.workUnits = 0,
    this.bonus = 0,
    this.allowance = 0,
    this.advance = 0,
    this.penalty = 0,
    required this.totalSalary,
    this.status = 'DRAFT',
    this.paidAt,
    this.note = '',
  });

  bool get isPaid => status.toUpperCase() == 'PAID';

  static int computeTotalSalary({
    required String salaryType,
    required int baseRate,
    required double workUnits,
    int bonus = 0,
    int allowance = 0,
    int advance = 0,
    int penalty = 0,
  }) {
    final normalized = salaryType.toUpperCase();
    final baseAmount = normalized == 'CO_DINH'
        ? baseRate
        : (baseRate * workUnits).round();
    final net = baseAmount + bonus + allowance - advance - penalty;
    return net < 0 ? 0 : net;
  }

  static String labelForSalaryType(String salaryType) {
    switch (salaryType.toUpperCase()) {
      case 'THEO_NGAY':
        return 'Theo ngày';
      case 'THEO_GIO':
        return 'Theo giờ';
      case 'CO_DINH':
        return 'Cố định';
      default:
        return 'Theo ca';
    }
  }

  static String unitForSalaryType(String salaryType) {
    switch (salaryType.toUpperCase()) {
      case 'THEO_NGAY':
        return 'ngày';
      case 'THEO_GIO':
        return 'giờ';
      case 'CO_DINH':
        return 'tháng';
      default:
        return 'ca';
    }
  }

  String get salaryTypeLabel => labelForSalaryType(salaryType);
  String get unitLabel => unitForSalaryType(salaryType);

  String get roleLabel {
    switch (role.toUpperCase()) {
      case 'OWNER':
        return 'Chủ quán';
      case 'MANAGER':
        return 'Quản lý';
      default:
        return 'Nhân viên';
    }
  }

  String get formattedWorkUnits {
    if (workUnits == workUnits.roundToDouble()) {
      return workUnits.round().toString();
    }
    return workUnits.toStringAsFixed(1);
  }

  StaffPayroll copyWith({
    String? id,
    String? userId,
    String? staffName,
    String? staffPhone,
    String? role,
    String? month,
    String? salaryType,
    int? baseRate,
    double? workUnits,
    int? bonus,
    int? allowance,
    int? advance,
    int? penalty,
    int? totalSalary,
    String? status,
    DateTime? paidAt,
    bool clearPaidAt = false,
    String? note,
  }) {
    final nextType = salaryType ?? this.salaryType;
    final nextRate = baseRate ?? this.baseRate;
    final nextUnits = workUnits ?? this.workUnits;
    final nextBonus = bonus ?? this.bonus;
    final nextAllowance = allowance ?? this.allowance;
    final nextAdvance = advance ?? this.advance;
    final nextPenalty = penalty ?? this.penalty;
    return StaffPayroll(
      id: id ?? this.id,
      userId: userId ?? this.userId,
      staffName: staffName ?? this.staffName,
      staffPhone: staffPhone ?? this.staffPhone,
      role: role ?? this.role,
      month: month ?? this.month,
      salaryType: nextType,
      baseRate: nextRate,
      workUnits: nextUnits,
      bonus: nextBonus,
      allowance: nextAllowance,
      advance: nextAdvance,
      penalty: nextPenalty,
      totalSalary: totalSalary ??
          computeTotalSalary(
            salaryType: nextType,
            baseRate: nextRate,
            workUnits: nextUnits,
            bonus: nextBonus,
            allowance: nextAllowance,
            advance: nextAdvance,
            penalty: nextPenalty,
          ),
      status: status ?? this.status,
      paidAt: clearPaidAt ? null : (paidAt ?? this.paidAt),
      note: note ?? this.note,
    );
  }

  factory StaffPayroll.fromJson(Map<String, dynamic> j) {
    final type = (asStr(j['salaryType']) ?? 'THEO_CA').toUpperCase();
    final rate = asInt(j['baseRate']);
    final units = _asDouble(j['workUnits']);
    final bonus = asInt(j['bonus']);
    final allowance = asInt(j['allowance']);
    final advance = asInt(j['advance']);
    final penalty = asInt(j['penalty']);
    final computed = computeTotalSalary(
      salaryType: type,
      baseRate: rate,
      workUnits: units,
      bonus: bonus,
      allowance: allowance,
      advance: advance,
      penalty: penalty,
    );
    final rawTotal = j.containsKey('totalSalary') ? asInt(j['totalSalary']) : computed;
    final userObj = j['user'] is Map ? asMap(j['user']) : null;
    final paidStr = asStr(j['paidAt']);
    return StaffPayroll(
      id: asStr(j['id']) ?? '',
      userId: asStr(j['userId']) ?? asStr(userObj?['id']) ?? '',
      staffName: asStr(j['staffName']) ??
          asStr(userObj?['fullName']) ??
          asStr(userObj?['name']) ??
          'Nhân viên',
      staffPhone: asStr(j['staffPhone']) ?? asStr(userObj?['phone']) ?? '',
      role: (asStr(j['role']) ?? asStr(userObj?['role']) ?? 'CASHIER')
          .toUpperCase(),
      month: asStr(j['month']) ?? '',
      salaryType: payrollSalaryTypes.contains(type) ? type : 'THEO_CA',
      baseRate: rate,
      workUnits: units,
      bonus: bonus,
      allowance: allowance,
      advance: advance,
      penalty: penalty,
      totalSalary: rawTotal > 0 ? rawTotal : computed,
      status: (asStr(j['status']) ?? 'DRAFT').toUpperCase() == 'PAID'
          ? 'PAID'
          : 'DRAFT',
      paidAt: paidStr != null && paidStr.isNotEmpty
          ? DateTime.tryParse(paidStr)
          : null,
      note: asStr(j['note']) ?? '',
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'userId': userId,
        'staffName': staffName,
        'staffPhone': staffPhone,
        'role': role,
        'month': month,
        'salaryType': salaryType,
        'baseRate': baseRate,
        'workUnits': workUnits,
        'bonus': bonus,
        'allowance': allowance,
        'advance': advance,
        'penalty': penalty,
        'totalSalary': totalSalary,
        'status': status,
        if (paidAt != null) 'paidAt': paidAt!.toIso8601String(),
        'note': note,
      };

  factory StaffPayroll.fromDbMap(Map<String, dynamic> m) =>
      StaffPayroll.fromJson(m);

  Map<String, dynamic> toDbMap() => {
        'id': id,
        'userId': userId,
        'staffName': staffName,
        'staffPhone': staffPhone,
        'role': role,
        'month': month,
        'salaryType': salaryType,
        'baseRate': baseRate,
        'workUnits': workUnits,
        'bonus': bonus,
        'allowance': allowance,
        'advance': advance,
        'penalty': penalty,
        'totalSalary': totalSalary,
        'status': status,
        'paidAt': paidAt?.toIso8601String(),
        'note': note,
        'updatedAt': DateTime.now().toIso8601String(),
      };
}
