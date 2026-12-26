import 'dart:convert';
import '../core/utils.dart';
import 'customer.dart';
import 'order.dart';
import 'product.dart';

/// Khu vực phục vụ tinh gọn của Quán Thịt: chỉ Ngoài sân.
const String outdoorAreaName = 'Ngoài sân';

const List<String> tableAreas = [
  outdoorAreaName,
];

/// Món đang phục vụ tại bàn (lưu offline SQLite + hỗ trợ gửi bếp, tách bàn).
class TableOrderItem {
  final String lineId;
  final Product product;
  final int qty;
  final int discount;
  final List<ItemModifier> modifiers;
  final String note;
  final bool sentToKitchen;
  final bool isTimed;
  final int roundingMinutes;
  final DateTime? startedAt;

  const TableOrderItem({
    required this.lineId,
    required this.product,
    required this.qty,
    this.discount = 0,
    this.modifiers = const [],
    this.note = '',
    this.sentToKitchen = false,
    this.isTimed = false,
    this.roundingMinutes = 15,
    this.startedAt,
  });

  int get modifiersExtra =>
      modifiers.fold<int>(0, (sum, m) => sum + m.extraPrice);

  int get unitPriceWithModifiers => product.price + modifiersExtra;

  int elapsedMinutesAt(DateTime now) {
    if (!isTimed || startedAt == null) return 0;
    final mins = now.difference(startedAt!).inMinutes;
    return mins < 1 ? 1 : mins;
  }

  int lineTotalAt(DateTime now) {
    if (isTimed) {
      final mins = startedAt != null
          ? elapsedMinutesAt(now)
          : (qty > 0 ? qty * roundingMinutes : roundingMinutes);
      final charge = computeTimedCharge(
        hourlyRate: product.price,
        rawMinutes: mins,
        roundingMinutes: roundingMinutes,
      );
      final net = charge - discount;
      return net < 0 ? 0 : net;
    }
    final net = (unitPriceWithModifiers * qty) - discount;
    return net < 0 ? 0 : net;
  }

  int get lineTotal => lineTotalAt(DateTime.now());

  TableOrderItem copyWith({
    String? lineId,
    Product? product,
    int? qty,
    int? discount,
    List<ItemModifier>? modifiers,
    String? note,
    bool? sentToKitchen,
    bool? isTimed,
    int? roundingMinutes,
    DateTime? startedAt,
  }) =>
      TableOrderItem(
        lineId: lineId ?? this.lineId,
        product: product ?? this.product,
        qty: qty ?? this.qty,
        discount: discount ?? this.discount,
        modifiers: modifiers ?? this.modifiers,
        note: note ?? this.note,
        sentToKitchen: sentToKitchen ?? this.sentToKitchen,
        isTimed: isTimed ?? this.isTimed,
        roundingMinutes: roundingMinutes ?? this.roundingMinutes,
        startedAt: startedAt ?? this.startedAt,
      );

  factory TableOrderItem.fromJson(Map<String, dynamic> j) {
    final prodMap = asMap(j['product']);
    final prod = Product.fromJson(prodMap);
    final rawMods = unwrapList(j['modifiers']);
    final rounding = asInt(j['roundingMinutes']);
    return TableOrderItem(
      lineId: asStr(j['lineId']) ?? prod.id,
      product: prod,
      qty: asInt(j['qty']) <= 0 ? 1 : asInt(j['qty']),
      discount: asInt(j['discount']),
      modifiers: rawMods.map((e) => ItemModifier.fromJson(asMap(e))).toList(),
      note: asStr(j['note']) ?? '',
      sentToKitchen: j['sentToKitchen'] == true,
      isTimed: j['isTimed'] == true || prod.isTimed,
      roundingMinutes: rounding > 0 ? rounding : prod.roundingMinutes,
      startedAt: j['startedAt'] != null
          ? DateTime.tryParse(j['startedAt'].toString())
          : null,
    );
  }

  Map<String, dynamic> toJson() => {
        'lineId': lineId,
        'product': product.toJson(),
        'qty': qty,
        'discount': discount,
        'modifiers': modifiers.map((m) => m.toJson()).toList(),
        'note': note,
        'sentToKitchen': sentToKitchen,
        'isTimed': isTimed,
        'roundingMinutes': roundingMinutes,
        if (startedAt != null) 'startedAt': startedAt!.toIso8601String(),
      };

  OrderItem toOrderItem(DateTime now) {
    final mins = isTimed ? elapsedMinutesAt(now) : 0;
    return OrderItem(
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      qty: qty,
      price: isTimed ? product.price : unitPriceWithModifiers,
      discount: discount,
      total: lineTotalAt(now),
      modifiers: modifiers,
      itemNote: note.trim().isEmpty ? null : note.trim(),
      isTimed: isTimed,
      timedMinutes: mins,
      roundingMinutes: roundingMinutes,
    );
  }
}

/// Bàn phục vụ Ngoài sân của Quan Thit.
class DiningTable {
  final String id;
  final String name;
  final String area; // Ngoài sân
  final String status; // EMPTY | OCCUPIED
  final int dailyPercent;
  final String? activeOrderId;
  final int guestCount;
  final bool isTimedRoom;
  final int hourlyRate;
  final int roundingMinutes; // 15 | 30 | 60
  final DateTime? startedAt;
  final List<TableOrderItem> items;
  final int discount;
  final String note;
  final Customer? customer;
  final DateTime? updatedAt;

  const DiningTable({
    required this.id,
    required this.name,
    required this.area,
    this.status = 'EMPTY',
    this.dailyPercent = 0,
    this.activeOrderId,
    this.guestCount = 0,
    this.isTimedRoom = false,
    this.hourlyRate = 0,
    this.roundingMinutes = 15,
    this.startedAt,
    this.items = const [],
    this.discount = 0,
    this.note = '',
    this.customer,
    this.updatedAt,
  });

  bool get isOccupied => status == 'OCCUPIED';

  int get totalItemCount => items.fold<int>(0, (s, e) => s + e.qty);

  int get unsentKitchenCount =>
      items.where((e) => !e.sentToKitchen).fold<int>(0, (s, e) => s + e.qty);

  int elapsedMinutesAt(DateTime now) {
    if (!isOccupied || startedAt == null) return 0;
    final mins = now.difference(startedAt!).inMinutes;
    return mins < 1 ? 1 : mins;
  }

  int get elapsedMinutes => elapsedMinutesAt(DateTime.now());

  int roomFeeAt(DateTime now) {
    if (!isTimedRoom || !isOccupied || hourlyRate <= 0 || startedAt == null) {
      return 0;
    }
    return computeTimedCharge(
      hourlyRate: hourlyRate,
      rawMinutes: elapsedMinutesAt(now),
      roundingMinutes: roundingMinutes,
    );
  }

  int get roomFee => roomFeeAt(DateTime.now());

  int itemsSubtotalAt(DateTime now) =>
      items.fold<int>(0, (s, e) => s + e.lineTotalAt(now));

  int provisionalTotalAt(DateTime now) {
    final t = itemsSubtotalAt(now) + roomFeeAt(now) - discount;
    return t < 0 ? 0 : t;
  }

  int get provisionalTotal => provisionalTotalAt(DateTime.now());

  /// Chuyển toàn bộ món + tiền giờ phòng VIP (nếu có) thành danh sách OrderItem để in/thanh toán.
  List<OrderItem> buildAllOrderItems(DateTime now) {
    final list = items.map((e) => e.toOrderItem(now)).toList();
    final fee = roomFeeAt(now);
    if (isTimedRoom && fee > 0) {
      final mins = elapsedMinutesAt(now);
      final rounded = computeRoundedMinutes(mins, roundingMinutes);
      list.add(
        OrderItem(
          productId: 'room-fee-$id',
          productName: 'Tiền giờ $name ($mins phút -> làm tròn ${rounded}p)',
          unit: 'Giờ',
          qty: 1,
          price: hourlyRate,
          total: fee,
          isTimed: true,
          timedMinutes: mins,
          roundingMinutes: roundingMinutes,
        ),
      );
    }
    return list;
  }

  DiningTable copyWith({
    String? id,
    String? name,
    String? area,
    String? status,
    int? guestCount,
    bool? isTimedRoom,
    int? hourlyRate,
    int? roundingMinutes,
    DateTime? startedAt,
    bool clearStartedAt = false,
    List<TableOrderItem>? items,
    int? discount,
    String? note,
    Customer? customer,
    bool clearCustomer = false,
    DateTime? updatedAt,
  }) =>
      DiningTable(
        id: id ?? this.id,
        name: name ?? this.name,
        area: area ?? this.area,
        status: status ?? this.status,
        dailyPercent: status == 'EMPTY' ? 0 : dailyPercent,
        activeOrderId: status == 'EMPTY' ? null : activeOrderId,
        guestCount: guestCount ?? this.guestCount,
        isTimedRoom: isTimedRoom ?? this.isTimedRoom,
        hourlyRate: hourlyRate ?? this.hourlyRate,
        roundingMinutes: roundingMinutes ?? this.roundingMinutes,
        startedAt: clearStartedAt ? null : (startedAt ?? this.startedAt),
        items: items ?? this.items,
        discount: discount ?? this.discount,
        note: note ?? this.note,
        customer: clearCustomer ? null : (customer ?? this.customer),
        updatedAt: updatedAt ?? this.updatedAt,
      );

  Map<String, dynamic> toDbMap() => {
        'id': id,
        'name': name,
        'area': area,
        'status': status,
        'guestCount': guestCount,
        'isTimedRoom': isTimedRoom ? 1 : 0,
        'hourlyRate': hourlyRate,
        'roundingMinutes': roundingMinutes,
        'startedAt': startedAt?.toIso8601String(),
        'itemsJson': jsonEncode(items.map((e) => e.toJson()).toList()),
        'discount': discount,
        'note': note,
        'customerJson': customer != null ? jsonEncode(customer!.toJson()) : null,
        'updatedAt': (updatedAt ?? DateTime.now()).toIso8601String(),
      };

  factory DiningTable.fromDbMap(Map<String, dynamic> m) {
    final itemsStr = m['itemsJson'] as String? ?? '[]';
    final rawItems = (jsonDecode(itemsStr) as List<dynamic>? ?? const []);
    final custStr = m['customerJson'] as String?;
    Customer? cust;
    if (custStr != null && custStr.isNotEmpty) {
      try {
        cust = Customer.fromJson(asMap(jsonDecode(custStr)));
      } catch (_) {}
    }
    final rounding = asInt(m['roundingMinutes']);
    return DiningTable(
      id: m['id'] as String? ?? '',
      name: m['name'] as String? ?? '',
      area: m['area'] as String? ?? outdoorAreaName,
      status: m['status'] as String? ?? 'EMPTY',
      guestCount: asInt(m['guestCount']),
      isTimedRoom: asInt(m['isTimedRoom']) == 1,
      hourlyRate: asInt(m['hourlyRate']),
      roundingMinutes: rounding > 0 ? rounding : 15,
      startedAt: m['startedAt'] != null
          ? DateTime.tryParse(m['startedAt'].toString())
          : null,
      items: rawItems.map((e) => TableOrderItem.fromJson(asMap(e))).toList(),
      discount: asInt(m['discount']),
      note: m['note'] as String? ?? '',
      customer: cust,
      updatedAt: m['updatedAt'] != null
          ? DateTime.tryParse(m['updatedAt'].toString())
          : null,
    );
  }

  factory DiningTable.fromJson(Map<String, dynamic> j) {
    List<dynamic> rawItems = const [];
    if (j['items'] is List) {
      rawItems = j['items'] as List<dynamic>;
    } else if (j['itemsJson'] is String && (j['itemsJson'] as String).isNotEmpty) {
      try {
        final decoded = jsonDecode(j['itemsJson'] as String);
        if (decoded is List) rawItems = decoded;
      } catch (_) {}
    }

    Customer? cust;
    if (j['customer'] is Map) {
      cust = Customer.fromJson(asMap(j['customer']));
    } else if (j['customerJson'] is String &&
        (j['customerJson'] as String).isNotEmpty) {
      try {
        cust = Customer.fromJson(asMap(jsonDecode(j['customerJson'] as String)));
      } catch (_) {}
    }

    final rounding = asInt(j['roundingMinutes']);
    final isTimed = j['isTimedRoom'] == true || asInt(j['isTimedRoom']) == 1;
    return DiningTable(
      id: asStr(j['id']) ?? '',
      name: asStr(j['name']) ?? '',
      area: asStr(j['area']) ?? outdoorAreaName,
      status: (asStr(j['status']) ?? 'EMPTY').toUpperCase(),
      dailyPercent: asInt(j['dailyPercent']),
      activeOrderId: asStr(j['activeOrderId']),
      guestCount: asInt(j['guestCount']),
      isTimedRoom: isTimed,
      hourlyRate: asInt(j['hourlyRate']),
      roundingMinutes: rounding > 0 ? rounding : 15,
      startedAt: j['startedAt'] != null
          ? DateTime.tryParse(j['startedAt'].toString())
          : null,
      items: rawItems.map((e) => TableOrderItem.fromJson(asMap(e))).toList(),
      discount: asInt(j['discount']),
      note: asStr(j['note']) ?? '',
      customer: cust,
      updatedAt: j['updatedAt'] != null
          ? DateTime.tryParse(j['updatedAt'].toString())
          : null,
    );
  }
}
