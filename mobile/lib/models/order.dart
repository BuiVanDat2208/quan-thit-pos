import '../core/utils.dart';

/// Tùy chọn / Topping đi kèm món ăn (VD: Ít cay, Thêm rau +10k, Thêm bún +15k).
class ItemModifier {
  final String name;
  final int extraPrice;

  const ItemModifier({
    required this.name,
    this.extraPrice = 0,
  });

  factory ItemModifier.fromJson(Map<String, dynamic> j) => ItemModifier(
        name: asStr(j['name']) ?? '',
        extraPrice: asInt(j['extraPrice'] ?? j['price']),
      );

  Map<String, dynamic> toJson() => {
        'name': name,
        'extraPrice': extraPrice,
      };

  String get displayLabel =>
      extraPrice > 0 ? '$name (+${fmtNum(extraPrice)}đ)' : name;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ItemModifier &&
          name == other.name &&
          extraPrice == other.extraPrice;

  @override
  int get hashCode => Object.hash(name, extraPrice);
}

/// Danh sách tùy chọn / topping phổ biến tại Quan Thit.
const List<ItemModifier> defaultQuanThitModifiers = [
  ItemModifier(name: 'Ít cay', extraPrice: 0),
  ItemModifier(name: 'Cay vừa', extraPrice: 0),
  ItemModifier(name: 'Cay nhiều', extraPrice: 0),
  ItemModifier(name: 'Thêm rau', extraPrice: 10000),
  ItemModifier(name: 'Thêm bún', extraPrice: 15000),
  ItemModifier(name: 'Thêm phô mai', extraPrice: 20000),
  ItemModifier(name: 'Ít đá', extraPrice: 0),
  ItemModifier(name: 'Không hành', extraPrice: 0),
];

/// Tính số phút làm tròn theo khối (15 / 30 / 60 phút).
int computeRoundedMinutes(int rawMinutes, int roundingMinutes) {
  final block = roundingMinutes <= 0 ? 15 : roundingMinutes;
  final mins = rawMinutes <= 0 ? block : rawMinutes;
  final blocks = ((mins + block - 1) ~/ block);
  return (blocks < 1 ? 1 : blocks) * block;
}

/// Tính tiền món/phòng tính giờ theo đơn giá/giờ và làm tròn phút.
int computeTimedCharge({
  required int hourlyRate,
  required int rawMinutes,
  int roundingMinutes = 15,
}) {
  final rounded = computeRoundedMinutes(rawMinutes, roundingMinutes);
  return ((hourlyRate * rounded) / 60).round();
}

class OrderItem {
  final String productId;
  final String productName;
  final String unit;
  final int qty;
  final int price;
  final int discount;
  final int total;
  final List<ItemModifier> modifiers;
  final String? itemNote;
  final bool isTimed;
  final int timedMinutes;
  final int roundingMinutes;

  const OrderItem({
    required this.productId,
    required this.productName,
    this.unit = 'Đĩa',
    required this.qty,
    required this.price,
    this.discount = 0,
    required this.total,
    this.modifiers = const [],
    this.itemNote,
    this.isTimed = false,
    this.timedMinutes = 0,
    this.roundingMinutes = 15,
  });

  factory OrderItem.fromJson(Map<String, dynamic> j) {
    final prod = j['product'] is Map ? asMap(j['product']) : null;
    final q = asInt(j['qty'] ?? j['quantity']);
    final p = asInt(j['price'] ?? j['unitPrice']);
    final d = asInt(j['discount']);
    final rawMods = unwrapList(j['modifiers']);
    final rounding = asInt(j['roundingMinutes']);
    return OrderItem(
      productId: asStr(j['productId']) ?? asStr(prod?['id']) ?? '',
      productName: asStr(j['productName']) ??
          asStr(j['name']) ??
          asStr(prod?['name']) ??
          'Sản phẩm',
      unit: asStr(j['unit']) ?? asStr(prod?['unit']) ?? 'Đĩa',
      qty: q == 0 ? 1 : q,
      price: p,
      discount: d,
      total: j['total'] != null ? asInt(j['total']) : (q * p - d),
      modifiers: rawMods.map((e) => ItemModifier.fromJson(asMap(e))).toList(),
      itemNote: asStr(j['itemNote'] ?? j['note']),
      isTimed: j['isTimed'] == true,
      timedMinutes: asInt(j['timedMinutes']),
      roundingMinutes: rounding > 0 ? rounding : 15,
    );
  }

  Map<String, dynamic> toJson() => {
        'productId': productId,
        'productName': productName,
        'unit': unit,
        'qty': qty,
        'price': price,
        'discount': discount,
        'total': total,
        if (modifiers.isNotEmpty)
          'modifiers': modifiers.map((m) => m.toJson()).toList(),
        if (itemNote != null && itemNote!.isNotEmpty) 'itemNote': itemNote,
        if (isTimed) 'isTimed': true,
        if (isTimed) 'timedMinutes': timedMinutes,
        if (isTimed) 'roundingMinutes': roundingMinutes,
      };

  String get modifiersSummary {
    final parts = <String>[
      ...modifiers.map((m) => m.displayLabel),
      if (isTimed && timedMinutes > 0)
        'Tính giờ: $timedMinutes phút (làm tròn ${roundingMinutes}p)',
      if (itemNote != null && itemNote!.trim().isNotEmpty)
        'Ghi chú: ${itemNote!.trim()}',
    ];
    return parts.join(' • ');
  }
}

class Payment {
  final String id;
  final String method; // CASH | VIETQR | CARD | DEBT
  final int amount;
  final String status;
  final String? createdAt;

  const Payment({
    required this.id,
    required this.method,
    required this.amount,
    this.status = 'COMPLETED',
    this.createdAt,
  });

  factory Payment.fromJson(Map<String, dynamic> j) => Payment(
        id: asStr(j['id']) ?? '',
        method: asStr(j['method']) ?? 'CASH',
        amount: asInt(j['amount']),
        status: asStr(j['status']) ?? 'COMPLETED',
        createdAt: asStr(j['createdAt']),
      );

  String get methodLabel {
    switch (method) {
      case 'VIETQR':
        return 'VietQR';
      case 'CARD':
        return 'Thẻ';
      case 'DEBT':
        return 'Công nợ';
      default:
        return 'Tiền mặt';
    }
  }
}

class Order {
  final String id;
  final String code;
  final String? storeId;
  final String? customerId;
  final String? customerName;
  final String status; // DRAFT | PENDING_PAYMENT | PAID | CANCELLED | REFUNDED
  final String orderType; // DINE_IN | TAKEAWAY
  final String? takeawayCode;
  final String? recipientName;
  final String? recipientPhone;
  final String? packagingNote;
  final int dailyPercent;
  final int subtotal;
  final int discount;
  final int surcharge;
  final String? surchargeNote;
  final int total;
  final int paid;
  final int debt;
  final String? clientId;
  final String? tableName;
  final String? note;
  final String? paymentMethod;
  final String? createdAt;
  final bool isOfflinePending;
  final List<OrderItem> items;
  final List<Payment> payments;

  const Order({
    required this.id,
    required this.code,
    this.storeId,
    this.customerId,
    this.customerName,
    required this.status,
    this.orderType = 'DINE_IN',
    this.takeawayCode,
    this.recipientName,
    this.recipientPhone,
    this.packagingNote,
    this.dailyPercent = 0,
    required this.subtotal,
    this.discount = 0,
    this.surcharge = 0,
    this.surchargeNote,
    required this.total,
    this.paid = 0,
    this.debt = 0,
    this.clientId,
    this.tableName,
    this.note,
    this.paymentMethod,
    this.createdAt,
    this.isOfflinePending = false,
    this.items = const [],
    this.payments = const [],
  });

  bool get isTakeaway => orderType.toUpperCase() == 'TAKEAWAY';

  int get totalItemCount => items.fold<int>(0, (s, e) => s + e.qty);

  String get displayTarget {
    if (isTakeaway) {
      final tag = (takeawayCode != null && takeawayCode!.trim().isNotEmpty)
          ? takeawayCode!.trim()
          : code;
      return 'Mang về • $tag';
    }
    return (tableName != null && tableName!.trim().isNotEmpty)
        ? tableName!.trim()
        : 'Tại bàn';
  }

  factory Order.fromJson(Map<String, dynamic> j, {bool offlinePending = false}) {
    final cust = j['customer'] is Map ? asMap(j['customer']) : null;
    final rawItems = unwrapList(j['items']);
    final rawPayments = unwrapList(j['payments']);
    final parsedPayments =
        rawPayments.map((e) => Payment.fromJson(asMap(e))).toList();
    final inferredMethod = asStr(j['paymentMethod']) ??
        (parsedPayments.isNotEmpty ? parsedPayments.first.method : null);
    final rawTableName = asStr(j['tableName']);
    final rawTakeawayCode = asStr(j['takeawayCode']);
    final rawOrderType = asStr(j['orderType'])?.toUpperCase();
    final normalizedOrderType = (rawOrderType == 'TAKEAWAY' ||
            (rawOrderType == null &&
                ((rawTakeawayCode != null && rawTakeawayCode.isNotEmpty) ||
                    (rawTableName != null &&
                        searchKey(rawTableName).contains('mang ve')))))
        ? 'TAKEAWAY'
        : 'DINE_IN';
    return Order(
      id: asStr(j['id']) ?? asStr(j['clientId']) ?? '',
      code: asStr(j['code']) ?? 'QT-${(asStr(j['clientId']) ?? '').take(6)}',
      storeId: asStr(j['storeId']),
      customerId: asStr(j['customerId']) ?? asStr(cust?['id']),
      customerName: asStr(j['customerName']) ?? asStr(cust?['name']),
      status: asStr(j['status']) ?? (offlinePending ? 'PAID' : 'DRAFT'),
      orderType: normalizedOrderType,
      takeawayCode: rawTakeawayCode,
      recipientName: asStr(j['recipientName']),
      recipientPhone: asStr(j['recipientPhone']),
      packagingNote: asStr(j['packagingNote']),
      dailyPercent: asInt(j['dailyPercent']),
      subtotal: asInt(j['subtotal']),
      discount: asInt(j['discount']),
      surcharge: asInt(j['surcharge']),
      surchargeNote: asStr(j['surchargeNote']),
      total: asInt(j['total']),
      paid: asInt(j['paid']),
      debt: asInt(j['debt']),
      clientId: asStr(j['clientId']),
      tableName: rawTableName,
      note: asStr(j['note']),
      paymentMethod: inferredMethod,
      createdAt: asStr(j['createdAt']),
      isOfflinePending: offlinePending,
      items: rawItems.map((e) => OrderItem.fromJson(asMap(e))).toList(),
      payments: parsedPayments,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'code': code,
        if (storeId != null) 'storeId': storeId,
        if (customerId != null) 'customerId': customerId,
        if (customerName != null) 'customerName': customerName,
        'status': status,
        'orderType': orderType,
        if (takeawayCode != null && takeawayCode!.isNotEmpty)
          'takeawayCode': takeawayCode,
        if (recipientName != null && recipientName!.isNotEmpty)
          'recipientName': recipientName,
        if (recipientPhone != null && recipientPhone!.isNotEmpty)
          'recipientPhone': recipientPhone,
        if (packagingNote != null && packagingNote!.isNotEmpty)
          'packagingNote': packagingNote,
        'dailyPercent': dailyPercent,
        'subtotal': subtotal,
        'discount': discount,
        if (surcharge > 0) 'surcharge': surcharge,
        if (surchargeNote != null && surchargeNote!.isNotEmpty)
          'surchargeNote': surchargeNote,
        'total': total,
        'paid': paid,
        'debt': debt,
        if (clientId != null) 'clientId': clientId,
        if (tableName != null) 'tableName': tableName,
        if (note != null) 'note': note,
        if (paymentMethod != null) 'paymentMethod': paymentMethod,
        if (createdAt != null) 'createdAt': createdAt,
        'items': items.map((e) => e.toJson()).toList(),
      };

  Order copyWith({
    String? id,
    String? code,
    String? storeId,
    String? customerId,
    String? customerName,
    String? status,
    String? orderType,
    String? takeawayCode,
    String? recipientName,
    String? recipientPhone,
    String? packagingNote,
    int? subtotal,
    int? discount,
    int? surcharge,
    String? surchargeNote,
    int? total,
    int? paid,
    int? debt,
    String? clientId,
    String? tableName,
    String? note,
    String? paymentMethod,
    String? createdAt,
    bool? isOfflinePending,
    List<OrderItem>? items,
    List<Payment>? payments,
  }) =>
      Order(
        id: id ?? this.id,
        code: code ?? this.code,
        storeId: storeId ?? this.storeId,
        customerId: customerId ?? this.customerId,
        customerName: customerName ?? this.customerName,
        status: status ?? this.status,
        orderType: orderType ?? this.orderType,
        takeawayCode: takeawayCode ?? this.takeawayCode,
        recipientName: recipientName ?? this.recipientName,
        recipientPhone: recipientPhone ?? this.recipientPhone,
        packagingNote: packagingNote ?? this.packagingNote,
        dailyPercent: dailyPercent,
        subtotal: subtotal ?? this.subtotal,
        discount: discount ?? this.discount,
        surcharge: surcharge ?? this.surcharge,
        surchargeNote: surchargeNote ?? this.surchargeNote,
        total: total ?? this.total,
        paid: paid ?? this.paid,
        debt: debt ?? this.debt,
        clientId: clientId ?? this.clientId,
        tableName: tableName ?? this.tableName,
        note: note ?? this.note,
        paymentMethod: paymentMethod ?? this.paymentMethod,
        createdAt: createdAt ?? this.createdAt,
        isOfflinePending: isOfflinePending ?? this.isOfflinePending,
        items: items ?? this.items,
        payments: payments ?? this.payments,
      );

  String get effectivePaymentMethod {
    if (paymentMethod != null && paymentMethod!.isNotEmpty) {
      return paymentMethod!;
    }
    if (payments.isNotEmpty) return payments.first.method;
    return 'CASH';
  }

  String get statusLabel {
    switch (status) {
      case 'PAID':
        return 'Đã thanh toán';
      case 'PENDING_PAYMENT':
        return 'Chờ thanh toán';
      case 'CANCELLED':
        return 'Đã hủy';
      case 'REFUNDED':
        return 'Đã hoàn tiền';
      default:
        return 'Nháp';
    }
  }
}

class VietQrResult {
  final String qrString;
  final String? qrDataUrl;
  final int amount;
  final String content;
  final String? bankBin;
  final String? bankName;
  final String? accountNo;
  final String? accountName;
  final bool isStatic;

  const VietQrResult({
    required this.qrString,
    this.qrDataUrl,
    required this.amount,
    required this.content,
    this.bankBin,
    this.bankName,
    this.accountNo,
    this.accountName,
    this.isStatic = false,
  });

  factory VietQrResult.fromJson(Map<String, dynamic> j) {
    final ba = j['bankAccount'] is Map ? asMap(j['bankAccount']) : null;
    return VietQrResult(
      qrString: asStr(j['qrString']) ?? '',
      qrDataUrl: asStr(j['qrDataUrl']),
      amount: asInt(j['amount']),
      content: asStr(j['content']) ?? '',
      bankBin: asStr(ba?['bankBin']),
      bankName: asStr(ba?['bankName']),
      accountNo: asStr(ba?['accountNo']),
      accountName: asStr(ba?['accountName']),
      isStatic: j['isStatic'] == true,
    );
  }
}

extension _StringTake on String {
  String take(int n) => length <= n ? this : substring(0, n);
}
