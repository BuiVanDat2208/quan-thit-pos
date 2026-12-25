import '../core/utils.dart';

class Store {
  final String id;
  final String name;
  final String? address;
  final String? phone;
  final String? code;

  const Store({
    required this.id,
    required this.name,
    this.address,
    this.phone,
    this.code,
  });

  factory Store.fromJson(Map<String, dynamic> j) => Store(
        id: asStr(j['id']) ?? '',
        name: asStr(j['name']) ?? 'Cửa hàng',
        address: asStr(j['address']),
        phone: asStr(j['phone']),
        code: asStr(j['code']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'address': address,
        'phone': phone,
        'code': code,
      };
}

class User {
  final String id;
  final String email;
  final String name;
  final String? phone;
  final String role; // OWNER | MANAGER | CASHIER
  final String? tenantId;
  final List<String> storeIds;
  final bool isActive;
  final String? createdAt;

  const User({
    required this.id,
    required this.email,
    required this.name,
    this.phone,
    required this.role,
    this.tenantId,
    this.storeIds = const [],
    this.isActive = true,
    this.createdAt,
  });

  factory User.fromJson(Map<String, dynamic> j) => User(
        id: asStr(j['id']) ?? '',
        email: asStr(j['email']) ?? '',
        name: asStr(j['name']) ?? asStr(j['fullName']) ?? 'Người dùng',
        phone: asStr(j['phone']),
        role: asStr(j['role']) ?? 'CASHIER',
        tenantId: asStr(j['tenantId']),
        storeIds: (j['storeIds'] is List)
            ? (j['storeIds'] as List).map((e) => e.toString()).toList()
            : const [],
        isActive: j.containsKey('isActive')
            ? j['isActive'] != false
            : (j.containsKey('active') ? asInt(j['active']) != 0 : true),
        createdAt: asStr(j['createdAt']),
      );

  bool get isOwner => role == 'OWNER';
  bool get isManagerOrOwner => role == 'OWNER' || role == 'MANAGER';
  bool get isStaff => !isManagerOrOwner;

  String get roleBadgeLabel {
    switch (role) {
      case 'OWNER':
        return 'Chủ sở hữu';
      case 'MANAGER':
        return 'Quản lý';
      default:
        return 'Nhân viên';
    }
  }

  String get roleLabel {
    switch (role) {
      case 'OWNER':
        return 'Chủ sở hữu';
      case 'MANAGER':
        return 'Quản lý';
      default:
        return 'Nhân viên';
    }
  }
}
