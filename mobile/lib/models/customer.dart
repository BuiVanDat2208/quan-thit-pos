import '../core/utils.dart';

class Customer {
  final String id;
  final String name;
  final String? phone;
  final String? address;
  final int points;
  final int debt;

  const Customer({
    required this.id,
    required this.name,
    this.phone,
    this.address,
    this.points = 0,
    this.debt = 0,
  });

  factory Customer.fromJson(Map<String, dynamic> j) => Customer(
        id: asStr(j['id']) ?? '',
        name: asStr(j['name']) ?? 'Khách lẻ',
        phone: asStr(j['phone']),
        address: asStr(j['address']),
        points: asInt(j['points']),
        debt: asInt(j['debt']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'phone': phone,
        'address': address,
        'points': points,
        'debt': debt,
      };
}

class DebtRecord {
  final String id;
  final String targetType; // CUSTOMER | SUPPLIER
  final String targetId;
  final String targetName;
  final String? phone;
  final int amount;
  final String? note;
  final String? updatedAt;

  const DebtRecord({
    required this.id,
    required this.targetType,
    required this.targetId,
    required this.targetName,
    this.phone,
    required this.amount,
    this.note,
    this.updatedAt,
  });

  factory DebtRecord.fromJson(Map<String, dynamic> j) {
    final cust = j['customer'] is Map ? asMap(j['customer']) : null;
    final sup = j['supplier'] is Map ? asMap(j['supplier']) : null;
    final isSup = j['supplierId'] != null || j['targetType'] == 'SUPPLIER';
    return DebtRecord(
      id: asStr(j['id']) ?? '',
      targetType: asStr(j['targetType']) ?? (isSup ? 'SUPPLIER' : 'CUSTOMER'),
      targetId: asStr(j['customerId']) ??
          asStr(j['supplierId']) ??
          asStr(j['targetId']) ??
          asStr(j['id']) ??
          '',
      targetName: asStr(j['targetName']) ??
          asStr(cust?['name']) ??
          asStr(sup?['name']) ??
          asStr(j['name']) ??
          'Không rõ',
      phone: asStr(j['phone']) ?? asStr(cust?['phone']) ?? asStr(sup?['phone']),
      amount: asInt(j['debt'] ?? j['amount'] ?? j['balance']),
      note: asStr(j['note']),
      updatedAt: asStr(j['updatedAt']) ?? asStr(j['createdAt']),
    );
  }
}
