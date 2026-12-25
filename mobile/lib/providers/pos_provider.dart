import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import 'app_providers.dart';

// ---------------- Danh sách bàn POS ----------------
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
  'Sân vườn 01',
  'Sân vườn 02',
  'Sân vườn 03',
  'VIP 01',
  'VIP 02',
  'VIP 03 (Tiệc lớn)',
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

class CartState {
  final List<CartItem> items;
  final Customer? customer;
  final int discount;
  final String note;
  final String tableName;
  final String? activeTableId;
  final int guestCount;

  const CartState({
    this.items = const [],
    this.customer,
    this.discount = 0,
    this.note = '',
    this.tableName = 'Mang về',
    this.activeTableId,
    this.guestCount = 2,
  });

  int get itemCount => items.fold(0, (s, e) => s + e.qty);
  int get subtotal => items.fold(0, (s, e) => s + e.lineTotal);
  int get total {
    final t = subtotal - discount;
    return t < 0 ? 0 : t;
  }

  CartState copyWith({
    List<CartItem>? items,
    Customer? customer,
    bool clearCustomer = false,
    int? discount,
    String? note,
    String? tableName,
    String? activeTableId,
    bool clearActiveTableId = false,
    int? guestCount,
  }) =>
      CartState(
        items: items ?? this.items,
        customer: clearCustomer ? null : (customer ?? this.customer),
        discount: discount ?? this.discount,
        note: note ?? this.note,
        tableName: tableName ?? this.tableName,
        activeTableId: clearActiveTableId
            ? null
            : (activeTableId ?? this.activeTableId),
        guestCount: guestCount ?? this.guestCount,
      );
}

class PosCartNotifier extends StateNotifier<CartState> {
  PosCartNotifier() : super(const CartState());
  static const _uuid = Uuid();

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

  void setDiscount(int v) => state = state.copyWith(discount: v < 0 ? 0 : v);
  void setCustomer(Customer? c) =>
      state = state.copyWith(customer: c, clearCustomer: c == null);
  void setNote(String n) => state = state.copyWith(note: n);

  void setTable(String name, {String? tableId}) {
    state = state.copyWith(
      tableName: name,
      activeTableId: tableId,
      clearActiveTableId: tableId == null,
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
            sentToKitchen: t.sentToKitchen,
            startedAt: t.startedAt,
          ),
        )
        .toList();
    state = CartState(
      items: cartItems,
      customer: table.customer,
      discount: table.discount,
      note: table.note,
      tableName: table.name,
      activeTableId: table.id,
      guestCount: table.guestCount > 0 ? table.guestCount : 2,
    );
  }

  void clear() => state = const CartState();
}

final posCartProvider = StateNotifierProvider<PosCartNotifier, CartState>(
  (_) => PosCartNotifier(),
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
