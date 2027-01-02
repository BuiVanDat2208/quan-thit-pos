import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../models/models.dart';
import 'app_providers.dart';
import 'live_money_provider.dart';
import 'notification_provider.dart';

/// Các ghi chú đóng gói nhanh cho đơn Mang về.
const List<String> quickPackagingTags = [
  'Đóng hộp riêng',
  'Nhiều rau',
  'Ít cay',
  'Kèm đũa thìa',
];

// ---------------- Danh sách bàn POS (Ngoài sân + Mang về) ----------------
const List<String> posTableOptions = [
  'Mang về',
  'Bàn 01',
  'Bàn 02',
  'Bàn 03',
  'Bàn 04',
  'Bàn 05',
  'Bàn 06',
  'Bàn 07',
  'Bàn 08',
  'Bàn 09',
  'Bàn 10',
  'Bàn 11',
  'Bàn 12',
  'Bàn 13',
  'Bàn 14',
  'Bàn 15',
];

// ---------------- Giỏ hàng POS (hỗ trợ Modifiers / Toppings & Món tính giờ) ----------------
class CartItem {
  final String lineId;
  final Product product;
  final int qty;
  final int discount;
  final List<ItemModifier> modifiers;
  final String note;
  final bool isTimed;
  final int timedMinutes;
  final int roundingMinutes;
  final bool sentToKitchen;
  final DateTime? startedAt;

  const CartItem({
    required this.lineId,
    required this.product,
    required this.qty,
    this.discount = 0,
    this.modifiers = const [],
    this.note = '',
    this.isTimed = false,
    this.timedMinutes = 60,
    this.roundingMinutes = 15,
    this.sentToKitchen = false,
    this.startedAt,
  });

  int get modifiersExtra =>
      modifiers.fold<int>(0, (s, m) => s + m.extraPrice);

  int get unitPriceWithModifiers => product.price + modifiersExtra;

  int get lineTotal {
    if (isTimed) {
      final mins = startedAt != null
          ? DateTime.now().difference(startedAt!).inMinutes.clamp(1, 1440).toInt()
          : timedMinutes;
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

  CartItem copyWith({
    String? lineId,
    Product? product,
    int? qty,
    int? discount,
    List<ItemModifier>? modifiers,
    String? note,
    bool? isTimed,
    int? timedMinutes,
    int? roundingMinutes,
    bool? sentToKitchen,
    DateTime? startedAt,
  }) =>
      CartItem(
        lineId: lineId ?? this.lineId,
        product: product ?? this.product,
        qty: qty ?? this.qty,
        discount: discount ?? this.discount,
        modifiers: modifiers ?? this.modifiers,
        note: note ?? this.note,
        isTimed: isTimed ?? this.isTimed,
        timedMinutes: timedMinutes ?? this.timedMinutes,
        roundingMinutes: roundingMinutes ?? this.roundingMinutes,
        sentToKitchen: sentToKitchen ?? this.sentToKitchen,
        startedAt: startedAt ?? this.startedAt,
      );

  TableOrderItem toTableOrderItem() => TableOrderItem(
        lineId: lineId,
        product: product,
        qty: qty,
        discount: discount,
        modifiers: modifiers,
        note: note,
        sentToKitchen: sentToKitchen,
        isTimed: isTimed,
        roundingMinutes: roundingMinutes,
        startedAt: startedAt ?? (isTimed ? DateTime.now() : null),
      );

  OrderItem toOrderItem() => OrderItem(
        productId: product.id,
        productName: product.name,
        unit: product.unit,
        qty: qty,
        price: isTimed ? product.price : unitPriceWithModifiers,
        discount: discount,
        total: lineTotal,
        modifiers: modifiers,
        itemNote: note.trim().isEmpty ? null : note.trim(),
        isTimed: isTimed,
        timedMinutes: isTimed ? timedMinutes : 0,
        roundingMinutes: roundingMinutes,
      );
}

// The server owns the clock. Reconnect and store changes refresh this preview.
final dailyOfferProvider = FutureProvider<Map<String, dynamic>>((ref) async {
  final store = ref.watch(selectedStoreIdProvider);
  if (ref.watch(settingsProvider.select((s) => s.standaloneMode)) || store == null) return {};
  final api = ref.watch(apiClientProvider);
  final subscription = ref.watch(socketServiceProvider).dataChangedStream.listen((event) {
    if (event['resource'] == 'promotions') ref.invalidateSelf();
  });
  Timer? timer;
  var disposed = false;
  ref.onDispose(() { disposed = true; timer?.cancel(); subscription.cancel(); });
  var delay = 30000;
  try {
    final data = asMap((await api.get('/daily-offer')).data);
    if (data['storeId'] != store) throw StateError('Kiểm tra lại cửa hàng.');
    delay = (asInt(data['expiresAt']) - asInt(data['serverTime']) + 50).clamp(500,30000).toInt();
    return data;
  } finally {
    if (!disposed) timer = Timer(Duration(milliseconds: delay), () => ref.invalidateSelf());
  }
});

class CartState {
  final int dailyPercent;
  final bool savedBill;
  final String? savedTableOrderId;
  final List<CartItem> items;
  final Customer? customer;
  final String discountType; // AMOUNT | PERCENT
  final int discountValue; // raw input (% or VND)
  final int discount;
  final int surcharge;
  final String surchargeNote;
  final String note;
  final String tableName;
  final String? activeTableId;
  final int guestCount;
  final String orderType; // DINE_IN | TAKEAWAY
  final String? takeawayCode;
  final String recipientName;
  final String recipientPhone;
  final String packagingNote;
  final String? activeTakeawayOrderId;

  const CartState({
    this.dailyPercent = 0,
    this.savedBill = false,
    this.savedTableOrderId,
    this.items = const [],
    this.customer,
    this.discountType = 'AMOUNT',
    this.discountValue = 0,
    this.discount = 0,
    this.surcharge = 0,
    this.surchargeNote = '',
    this.note = '',
    this.tableName = 'Bàn 01',
    this.activeTableId,
    this.guestCount = 2,
    this.orderType = 'DINE_IN',
    this.takeawayCode,
    this.recipientName = '',
    this.recipientPhone = '',
    this.packagingNote = '',
    this.activeTakeawayOrderId,
  });

  bool get isTakeaway => orderType == 'TAKEAWAY';
  bool get isPercentDiscount => discountType == 'PERCENT';

  int get itemCount => items.fold(0, (s, e) => s + e.qty);
  int get subtotal => items.fold(0, (s, e) => s + e.lineTotal);
  int get effectiveDiscount {
    final sub = subtotal;
    if (dailyPercent > 0) return (sub * dailyPercent + 50) ~/ 100;
    if (isPercentDiscount) {
      final pct = discountValue.clamp(0, 100).toInt();
      return ((sub * pct) / 100).round().clamp(0, sub).toInt();
    }
    return discount.clamp(0, sub).toInt();
  }

  int get total {
    final t = subtotal - effectiveDiscount + (surcharge < 0 ? 0 : surcharge);
    return t < 0 ? 0 : t;
  }

  String get effectiveTableName {
    if (isTakeaway) {
      final code = takeawayCode?.trim() ?? '';
      return code.isNotEmpty ? 'Mang về ($code)' : 'Mang về';
    }
    return tableName;
  }

  CartState copyWith({
    int? dailyPercent,
    bool? savedBill,
    List<CartItem>? items,
    Customer? customer,
    bool clearCustomer = false,
    String? discountType,
    int? discountValue,
    int? discount,
    int? surcharge,
    String? surchargeNote,
    String? note,
    String? tableName,
    String? activeTableId,
    bool clearActiveTableId = false,
    int? guestCount,
    String? orderType,
    String? takeawayCode,
    bool clearTakeawayCode = false,
    String? recipientName,
    String? recipientPhone,
    String? packagingNote,
    String? activeTakeawayOrderId,
    bool clearActiveTakeawayOrderId = false,
  }) =>
      CartState(
        dailyPercent: dailyPercent ?? this.dailyPercent,
        savedBill: savedBill ?? this.savedBill,
        savedTableOrderId: savedTableOrderId,
        items: items ?? this.items,
        customer: clearCustomer ? null : (customer ?? this.customer),
        discountType: discountType ?? this.discountType,
        discountValue: discountValue ?? this.discountValue,
        discount: discount ?? this.discount,
        surcharge: surcharge ?? this.surcharge,
        surchargeNote: surchargeNote ?? this.surchargeNote,
        note: note ?? this.note,
        tableName: tableName ?? this.tableName,
        activeTableId: clearActiveTableId
            ? null
            : (activeTableId ?? this.activeTableId),
        guestCount: guestCount ?? this.guestCount,
        orderType: orderType ?? this.orderType,
        takeawayCode: clearTakeawayCode
            ? null
            : (takeawayCode ?? this.takeawayCode),
        recipientName: recipientName ?? this.recipientName,
        recipientPhone: recipientPhone ?? this.recipientPhone,
        packagingNote: packagingNote ?? this.packagingNote,
        activeTakeawayOrderId: clearActiveTakeawayOrderId
            ? null
            : (activeTakeawayOrderId ?? this.activeTakeawayOrderId),
      );
}

class PosCartNotifier extends StateNotifier<CartState> {
  PosCartNotifier() : super(const CartState());
  int _today = 0;
  void previewDaily(int percent) {
    _today = percent;
    if (!state.savedBill && state.dailyPercent != percent) {
      state = state.copyWith(dailyPercent: percent, discount: 0, discountValue: 0);
    }
  }
  static const _uuid = Uuid();

  static String generateTakeawayCode() {
    final ms = DateTime.now().millisecondsSinceEpoch.toString();
    return 'MV-${ms.substring(ms.length - 4)}';
  }

  void addProduct(
    Product product, {
    int qty = 1,
    List<ItemModifier> modifiers = const [],
    String note = '',
    int? timedMinutes,
    int? roundingMinutes,
  }) {
    final list = [...state.items];
    final trimmedNote = note.trim();
    final idx = product.isTimed
        ? -1
        : list.indexWhere(
            (e) =>
                e.product.id == product.id &&
                !e.sentToKitchen &&
                e.note == trimmedNote &&
                e.modifiers.length == modifiers.length &&
                e.modifiers.every((m) => modifiers.contains(m)),
          );
    if (idx >= 0) {
      list[idx] = list[idx].copyWith(qty: list[idx].qty + qty);
    } else {
      list.add(
        CartItem(
          lineId: _uuid.v4(),
          product: product,
          qty: qty,
          modifiers: modifiers,
          note: trimmedNote,
          isTimed: product.isTimed,
          timedMinutes: timedMinutes ?? 60,
          roundingMinutes: roundingMinutes ?? product.roundingMinutes,
        ),
      );
    }
    state = state.copyWith(items: list);
  }

  /// Giảm 1 phần trực tiếp trên thẻ món (nút `-` ngay trên lưới POS).
  void decrementProduct(String productId) {
    final idx = state.items.lastIndexWhere((e) => e.product.id == productId && !e.sentToKitchen);
    if (idx < 0) return;
    final target = state.items[idx];
    if (target.qty <= 1) {
      removeItem(target.lineId);
    } else {
      updateQty(target.lineId, target.qty - 1);
    }
  }

  void updateItemCustomization({
    required String lineId,
    required List<ItemModifier> modifiers,
    required String note,
    int? timedMinutes,
    int? roundingMinutes,
  }) {
    final list = state.items.map((e) {
      if (e.lineId != lineId) return e;
      return e.copyWith(
        modifiers: modifiers,
        note: note.trim(),
        timedMinutes: timedMinutes ?? e.timedMinutes,
        roundingMinutes: roundingMinutes ?? e.roundingMinutes,
      );
    }).toList();
    state = state.copyWith(items: list);
  }

  void updateQty(String lineId, int qty) {
    if (qty <= 0) {
      removeItem(lineId);
      return;
    }
    final list = state.items
        .map((e) => e.lineId == lineId ? e.copyWith(qty: qty) : e)
        .toList();
    state = state.copyWith(items: list);
  }

  void removeItem(String lineId) {
    state = state.copyWith(
      items: state.items.where((e) => e.lineId != lineId).toList(),
    );
  }

  void setDiscount(int v) => state = state.copyWith(
        discountType: 'AMOUNT',
        discountValue: v < 0 ? 0 : v,
        discount: v < 0 ? 0 : v,
      );

  void setDiscountType(String type) {
    final nextType = type.toUpperCase() == 'PERCENT' ? 'PERCENT' : 'AMOUNT';
    if (nextType == 'PERCENT') {
      final pct = state.discountValue.clamp(0, 100).toInt();
      final discAmt = ((state.subtotal * pct) / 100).round();
      state = state.copyWith(
        discountType: 'PERCENT',
        discountValue: pct,
        discount: discAmt,
      );
    } else {
      state = state.copyWith(
        discountType: 'AMOUNT',
        discountValue: 0,
        discount: 0,
      );
    }
  }

  void setDiscountInput(int rawVal) {
    final safe = rawVal < 0 ? 0 : rawVal;
    if (state.isPercentDiscount) {
      final pct = safe.clamp(0, 100).toInt();
      final discAmt = ((state.subtotal * pct) / 100).round();
      state = state.copyWith(
        discountType: 'PERCENT',
        discountValue: pct,
        discount: discAmt,
      );
    } else {
      state = state.copyWith(
        discountType: 'AMOUNT',
        discountValue: safe,
        discount: safe,
      );
    }
  }
  void setSurcharge(int v) => state = state.copyWith(surcharge: v < 0 ? 0 : v);
  void setSurchargeNote(String n) => state = state.copyWith(surchargeNote: n);
  void setCustomer(Customer? c) =>
      state = state.copyWith(customer: c, clearCustomer: c == null);
  void setNote(String n) => state = state.copyWith(note: n);

  void setOrderType(String type) {
    if (state.savedBill) return;
    final normalized = type.toUpperCase() == 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN';
    if (normalized == 'TAKEAWAY') {
      state = state.copyWith(
        orderType: 'TAKEAWAY',
        tableName: 'Mang về',
        clearActiveTableId: true,
        takeawayCode: (state.takeawayCode != null &&
                state.takeawayCode!.trim().isNotEmpty)
            ? state.takeawayCode
            : generateTakeawayCode(),
      );
    } else {
      final nextTable = state.tableName == 'Mang về' ? 'Bàn 01' : state.tableName;
      state = state.copyWith(
        orderType: 'DINE_IN',
        tableName: nextTable,
        clearActiveTakeawayOrderId: true,
      );
    }
  }

  void setTakeawayInfo({
    String? takeawayCode,
    String? recipientName,
    String? recipientPhone,
    String? packagingNote,
  }) {
    state = state.copyWith(
      takeawayCode: takeawayCode,
      recipientName: recipientName,
      recipientPhone: recipientPhone,
      packagingNote: packagingNote,
    );
  }

  void togglePackagingTag(String tag) {
    final parts = state.packagingNote
        .split('•')
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toList();
    if (parts.contains(tag)) {
      parts.remove(tag);
    } else {
      parts.add(tag);
    }
    state = state.copyWith(packagingNote: parts.join(' • '));
  }

  /// Khởi tạo nhanh một đơn Mang về mới (dùng từ nút "+ Đặt Mang về").
  void startNewTakeaway() {
    state = CartState(
      dailyPercent: _today,
      orderType: 'TAKEAWAY',
      tableName: 'Mang về',
      takeawayCode: generateTakeawayCode(),
    );
  }

  /// Nạp đơn Mang về đang chờ lên POS để thêm món hoặc thanh toán.
  void bindTakeawayOrder(String id) {
    state = state.copyWith(activeTakeawayOrderId: id);
  }

  void loadFromTakeawayOrder(Order order) {
    final cartItems = order.items
        .map(
          (it) => CartItem(
            lineId: _uuid.v4(),
            product: Product(
              id: it.productId.isEmpty ? 'custom-${_uuid.v4()}' : it.productId,
              name: it.productName,
              unit: it.unit,
              price: it.price - it.modifiers.fold<int>(0, (sum, m) => sum + m.extraPrice),
              trackStock: false,
              isTimed: it.isTimed,
              roundingMinutes: it.roundingMinutes,
            ),
            qty: it.qty,
            sentToKitchen: true,
            discount: it.discount,
            modifiers: it.modifiers,
            note: it.itemNote ?? '',
            isTimed: it.isTimed,
            timedMinutes: it.timedMinutes > 0 ? it.timedMinutes : 60,
            roundingMinutes: it.roundingMinutes,
          ),
        )
        .toList();
    state = CartState(
      items: cartItems,
      savedBill: true,
      dailyPercent: order.dailyPercent,
      discount: order.discount,
      discountValue: order.discount,
      note: order.note ?? '',
      tableName: 'Mang về',
      orderType: 'TAKEAWAY',
      takeawayCode: order.takeawayCode ?? generateTakeawayCode(),
      recipientName: order.recipientName ?? '',
      recipientPhone: order.recipientPhone ?? '',
      packagingNote: order.packagingNote ?? '',
      activeTakeawayOrderId: order.id,
    );
  }

  void setTable(String name, {String? tableId}) {
    if (state.savedBill) return;
    final isTa = searchKey(name).contains('mang ve');
    state = state.copyWith(
      tableName: name,
      activeTableId: isTa ? null : tableId,
      clearActiveTableId: isTa || tableId == null,
      orderType: isTa ? 'TAKEAWAY' : 'DINE_IN',
      takeawayCode: isTa
          ? ((state.takeawayCode != null && state.takeawayCode!.isNotEmpty)
              ? state.takeawayCode
              : generateTakeawayCode())
          : state.takeawayCode,
    );
  }

  void setTableName(String name) => setTable(name);

  /// Nạp toàn bộ món đang ngồi của 1 bàn lên POS để gọi thêm món hoặc thanh toán.
  void loadFromTable(DiningTable table) {
    final now = DateTime.now();
    final cartItems = table.items
        .map(
          (t) => CartItem(
            lineId: t.lineId,
            product: t.product,
            qty: t.qty,
            discount: t.discount,
            modifiers: t.modifiers,
            note: t.note,
            isTimed: t.isTimed,
            timedMinutes: t.isTimed ? t.elapsedMinutesAt(now) : 60,
            roundingMinutes: t.roundingMinutes,
            sentToKitchen: table.activeOrderId != null || t.sentToKitchen,
            startedAt: t.startedAt,
          ),
        )
        .toList();
    state = CartState(
      items: cartItems,
      customer: table.customer,
      savedBill: table.isOccupied,
      savedTableOrderId: table.activeOrderId,
      dailyPercent: table.isOccupied ? table.dailyPercent : _today,
      discount: table.discount,
      note: table.note,
      tableName: table.name,
      activeTableId: table.id,
      guestCount: table.guestCount > 0 ? table.guestCount : 2,
      orderType: 'DINE_IN',
    );
  }

  void clear() => state = CartState(dailyPercent: _today);
}

final posCartProvider = StateNotifierProvider<PosCartNotifier, CartState>(
  (ref) {
    final cart = PosCartNotifier();
    ref.listen(dailyOfferProvider, (_, next) {
      if (next.hasValue) cart.previewDaily(asInt(next.valueOrNull?['percent']));
    }, fireImmediately: true);
    return cart;
  },
);

// ---------------- Danh sách đơn Mang về đang hoạt động (SQLite + Online) ----------------
class TakeawayOrdersState {
  final bool loading;
  final List<Order> orders;

  const TakeawayOrdersState({
    this.loading = false,
    this.orders = const [],
  });

  int get totalPendingRevenue =>
      orders.fold<int>(0, (sum, o) => sum + o.total);

  TakeawayOrdersState copyWith({
    bool? loading,
    List<Order>? orders,
  }) =>
      TakeawayOrdersState(
        loading: loading ?? this.loading,
        orders: orders ?? this.orders,
      );
}

class TakeawayOrdersNotifier extends StateNotifier<TakeawayOrdersState> {
  TakeawayOrdersNotifier(this._ref) : super(const TakeawayOrdersState()) {
    load();
  }

  final Ref _ref;
  static const _uuid = Uuid();

  int _listRevision = 0;
  bool _hasServerList = false;

  Future<void> load() async {
    final revision = ++_listRevision;
    state = state.copyWith(loading: true);
    final db = _ref.read(localDbProvider);
    final localList = await db.getTakeawayOrders();

    final merged = <String, Order>{
      for (final o in localList)
        if (o.status == 'PENDING_PAYMENT' && (o.total == 0 || o.total > o.paid))
          o.id: o,
    };

    if (!_ref.read(settingsProvider).standaloneMode) {
      try {
        final res = await _ref.read(apiClientProvider).get('/orders/takeaway',
            query: {'page': 1, 'limit': 500});
        if (!mounted || revision != _listRevision) return;
        final payload = res.data;
        if (payload is! List && (payload is! Map ||
            (payload['data'] is! List && payload['items'] is! List))) {
          throw const FormatException('Danh sách mang về không hợp lệ');
        }
        final remote = unwrapList(payload).map((e) => Order.fromJson(asMap(e))).toList();
        _hasServerList = true;
        // Only local drafts are authoritative when the server is reachable.
        merged.removeWhere((id, _) => !id.startsWith('ta-'));
        for (final r in remote) {
          if ((r.status == 'PENDING_PAYMENT' || r.status == 'DRAFT') &&
              (r.total == 0 || r.total > r.paid)) {
            merged[r.id] = r;
          }
        }
      } catch (_) {
        if (!mounted || revision != _listRevision) return;
        if (_hasServerList) {
          state = state.copyWith(loading: false);
          return;
        }
      }
    } else {
      _hasServerList = false;
    }

    if (!mounted || revision != _listRevision) return;
    final list = merged.values.toList()
      ..sort((a, b) => (b.createdAt ?? '').compareTo(a.createdAt ?? ''));
    state = TakeawayOrdersState(loading: false, orders: list);
  }

  /// Lưu đơn Mang về (Gửi bếp) — lưu chắc chắn xuống SQLite & đồng bộ online khi có mạng.
  Future<Order> saveTakeawayOrder({
    required CartState cart,
    required String orderNote,
  }) async {
    final nowIso = DateTime.now().toIso8601String();
    final suffix = DateTime.now().millisecondsSinceEpoch.toString();
    final takeawayCode = (cart.takeawayCode != null &&
            cart.takeawayCode!.trim().isNotEmpty)
        ? cart.takeawayCode!.trim()
        : PosCartNotifier.generateTakeawayCode();
    final existingId = cart.activeTakeawayOrderId;
    final id = existingId ?? 'ta-${_uuid.v4()}';
    final code = 'QT${suffix.substring(suffix.length - 6)}';
    final storeId = _ref.read(selectedStoreIdProvider);
    final orderItems = cart.items.map((e) => e.toOrderItem()).toList();

    var order = Order(
      id: id,
      code: code,
      storeId: storeId,
      customerId: cart.customer?.id,
      customerName: cart.customer?.name,
      status: 'PENDING_PAYMENT',
      orderType: 'TAKEAWAY',
      takeawayCode: takeawayCode,
      recipientName: cart.recipientName.trim().isEmpty
          ? null
          : cart.recipientName.trim(),
      recipientPhone: cart.recipientPhone.trim().isEmpty
          ? null
          : cart.recipientPhone.trim(),
      packagingNote: cart.packagingNote.trim().isEmpty
          ? null
          : cart.packagingNote.trim(),
      subtotal: cart.subtotal,
      discount: cart.effectiveDiscount,
      total: cart.total,
      paid: 0,
      debt: cart.total,
      clientId: id,
      tableName: 'Mang về ($takeawayCode)',
      note: orderNote.trim().isEmpty ? null : orderNote.trim(),
      createdAt: nowIso,
      isOfflinePending: true,
      items: orderItems,
    );

    final online = !_ref.read(settingsProvider).standaloneMode;
    Map<String, dynamic> toApiItem(OrderItem item) => {
      ...item.toJson(),
      'note': item.itemNote ?? '',
      'price': item.price - item.modifiers.fold<int>(0, (sum, m) => sum + m.extraPrice),
      'modifiers': item.modifiers.map((m) => {'name': m.name, 'price': m.extraPrice}).toList(),
    };
    if (existingId != null && !existingId.startsWith('ta-')) {
      if (!online) throw StateError('Hãy kết nối máy chủ để thêm món cho đơn này.');
      final added = cart.items.where((item) => !item.sentToKitchen).toList();
      if (added.isEmpty) throw StateError('Chọn món cần thêm trước khi lưu.');
      final response = await _ref.read(apiClientProvider).post('/orders/$existingId/items', {
        'items': added.map((e) => toApiItem(e.toOrderItem())).toList(),
        'sendToKitchen': true,
        'note': orderNote.trim(),
      });
      order = Order.fromJson(asMap(response.data));
      if (order.id != existingId || order.status == 'PAID') {
        throw StateError('Kiểm tra lại đơn mang về trên máy chủ.');
      }
    } else if (online && existingId == null) {
      final payload = {
        'clientId': id,
        'expectedDailyPercent': cart.dailyPercent,
        'sendToKitchen': true,
        if (storeId != null) 'storeId': storeId,
        if (cart.customer != null) 'customerId': cart.customer!.id,
        'orderType': 'TAKEAWAY',
        'takeawayCode': takeawayCode,
        if (order.recipientName != null) 'recipientName': order.recipientName,
        if (order.recipientPhone != null)
          'recipientPhone': order.recipientPhone,
        if (order.packagingNote != null) 'packagingNote': order.packagingNote,
        'tableName': order.tableName,
        'status': 'PENDING_PAYMENT',
        'discount': cart.effectiveDiscount,
        'note': orderNote.trim(),
        'items': orderItems.map(toApiItem).toList(),
      };
      final res = await _ref.read(apiClientProvider).post('/orders', payload);
      final remote = Order.fromJson(asMap(res.data));
      if (remote.id.isNotEmpty) {
        order = remote.copyWith(
          orderType: 'TAKEAWAY',
          takeawayCode: remote.takeawayCode ?? takeawayCode,
          recipientName: remote.recipientName ?? order.recipientName,
          recipientPhone: remote.recipientPhone ?? order.recipientPhone,
          packagingNote: remote.packagingNote ?? order.packagingNote,
          items: remote.items.isNotEmpty ? remote.items : orderItems,
        );
      } else {
        throw StateError('Chưa nhận được mã đơn từ máy chủ.');
      }
    }

    try {
      await _ref.read(localDbProvider).upsertTakeawayOrder(order);
    } catch (_) {
      if (order.id.startsWith('ta-')) rethrow;
    }
    _listRevision++;
    final next = [
      order,
      ...state.orders.where((o) => o.id != order.id && o.id != existingId),
    ];
    state = state.copyWith(loading: false, orders: next);

    // A notification failure must not turn a confirmed save into a retry.
    try {
      final staffName = _ref.read(authProvider).user?.name ?? 'Nhân viên';
      final recipientLabel = (order.recipientName ?? '').isNotEmpty
          ? ' • ${order.recipientName}'
          : '';
      await _ref.read(notificationProvider.notifier).notify(
            'Đơn Mang về $takeawayCode',
            '$staffName gửi bếp ${order.totalItemCount} món$recipientLabel • ${fmtMoney(order.total)}',
            type: 'order',
          );
      await SystemNotificationService.instance.showOrderAlert(
        orderCode: takeawayCode,
        total: order.total,
        tableName: 'Đơn Mang về$recipientLabel',
        staffName: staffName,
      );
      await _ref.read(liveMoneyProvider.notifier).refresh();
    } catch (_) {}
    return order;
  }

  Future<void> removeTakeawayOrder(String id) async {
    await _ref.read(localDbProvider).deleteTakeawayOrder(id);
    _listRevision++;
    state = state.copyWith(
      loading: false,
      orders: state.orders.where((o) => o.id != id).toList(),
    );
    await _ref.read(liveMoneyProvider.notifier).refresh();
  }
}

final takeawayOrdersProvider =
    StateNotifierProvider<TakeawayOrdersNotifier, TakeawayOrdersState>(
  (ref) => TakeawayOrdersNotifier(ref),
);

// ---------------- Danh sách sản phẩm (Online + Offline cache) ----------------
class ProductsState {
  final bool loading;
  final List<Product> items;
  final String? error;
  final bool fromCache;

  const ProductsState({
    this.loading = false,
    this.items = const [],
    this.error,
    this.fromCache = false,
  });

  ProductsState copyWith({
    bool? loading,
    List<Product>? items,
    String? error,
    bool clearError = false,
    bool? fromCache,
  }) =>
      ProductsState(
        loading: loading ?? this.loading,
        items: items ?? this.items,
        error: clearError ? null : (error ?? this.error),
        fromCache: fromCache ?? this.fromCache,
      );
}

class ProductsNotifier extends StateNotifier<ProductsState> {
  ProductsNotifier(this._ref) : super(const ProductsState());
  final Ref _ref;

  Future<void> load({String query = ''}) async {
    state = state.copyWith(loading: true, clearError: true);
    final db = _ref.read(localDbProvider);
    if (_ref.read(settingsProvider).standaloneMode) {
      await db.seedDemoDataIfEmpty();
      final cached = await db.getProducts(query: query);
      state = state.copyWith(loading: false, items: cached, fromCache: true);
      return;
    }
    try {
      final api = _ref.read(apiClientProvider);
      final res = await api.get('/products', query: {
        'page': 1,
        'limit': 100,
        if (query.trim().isNotEmpty) 'q': query.trim(),
      });
      final list = unwrapList(res.data)
          .map((e) => Product.fromJson(asMap(e)))
          .toList();
      if (query.trim().isEmpty && list.isNotEmpty) {
        await db.upsertProducts(list);
      }
      state = state.copyWith(loading: false, items: list, fromCache: false);
    } catch (e) {
      await db.seedDemoDataIfEmpty();
      final cached = await db.getProducts(query: query);
      state = state.copyWith(
        loading: false,
        items: cached,
        fromCache: true,
        error: cached.isEmpty ? apiErrorMessage(e) : null,
      );
    }
  }

  Future<Product?> findByBarcode(String barcode) async {
    final code = barcode.trim();
    if (code.isEmpty) return null;
    if (_ref.read(settingsProvider).standaloneMode) {
      return await _ref.read(localDbProvider).findProductByBarcode(code);
    }
    try {
      final api = _ref.read(apiClientProvider);
      final res = await api.get('/products/barcode/$code');
      final map = asMap(res.data);
      if (map.isNotEmpty && map['id'] != null) {
        final p = Product.fromJson(map);
        await _ref.read(localDbProvider).upsertProducts([p]);
        return p;
      }
    } catch (_) {
      // Fallback sang SQLite offline
    }
    return await _ref.read(localDbProvider).findProductByBarcode(code);
  }
}

final productsProvider =
    StateNotifierProvider<ProductsNotifier, ProductsState>(
  (ref) => ProductsNotifier(ref),
);

// ---------------- Danh sách khách hàng (Online + Offline cache) ----------------
class CustomersState {
  final bool loading;
  final List<Customer> items;
  final String? error;

  const CustomersState({
    this.loading = false,
    this.items = const [],
    this.error,
  });

  CustomersState copyWith({
    bool? loading,
    List<Customer>? items,
    String? error,
    bool clearError = false,
  }) =>
      CustomersState(
        loading: loading ?? this.loading,
        items: items ?? this.items,
        error: clearError ? null : (error ?? this.error),
      );
}

class CustomersNotifier extends StateNotifier<CustomersState> {
  CustomersNotifier(this._ref) : super(const CustomersState());
  final Ref _ref;

  Future<void> load({String query = ''}) async {
    state = state.copyWith(loading: true, clearError: true);
    final db = _ref.read(localDbProvider);
    if (_ref.read(settingsProvider).standaloneMode) {
      final cached = await db.getCustomers(query: query);
      state = state.copyWith(loading: false, items: cached);
      return;
    }
    try {
      final api = _ref.read(apiClientProvider);
      final res = await api.get('/customers', query: {
        'page': 1,
        'limit': 100,
        if (query.trim().isNotEmpty) 'q': query.trim(),
      });
      final list = unwrapList(res.data)
          .map((e) => Customer.fromJson(asMap(e)))
          .toList();
      if (query.trim().isEmpty && list.isNotEmpty) {
        await db.upsertCustomers(list);
      }
      state = state.copyWith(loading: false, items: list);
    } catch (e) {
      final cached = await db.getCustomers(query: query);
      state = state.copyWith(
        loading: false,
        items: cached,
        error: cached.isEmpty ? apiErrorMessage(e) : null,
      );
    }
  }
}

final customersProvider =
    StateNotifierProvider<CustomersNotifier, CustomersState>(
  (ref) => CustomersNotifier(ref),
);
