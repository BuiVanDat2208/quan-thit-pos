import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import 'app_providers.dart';
import 'notification_provider.dart';

/// Trạng thái dòng tiền trực tiếp đồng bộ giữa Chủ quán, Quản lý và Nhân viên.
class LiveMoneyState {
  final bool loading;
  final bool isLiveSynced;
  final int todayRevenue;
  final int cashTotal;
  final int vietqrTotal;
  final int cardTotal;
  final int debtTotal;
  final int ordersCount;
  final int occupiedTables;
  final int activeTakeawayCount;
  final DateTime? updatedAt;

  const LiveMoneyState({
    this.loading = false,
    this.isLiveSynced = false,
    this.todayRevenue = 0,
    this.cashTotal = 0,
    this.vietqrTotal = 0,
    this.cardTotal = 0,
    this.debtTotal = 0,
    this.ordersCount = 0,
    this.occupiedTables = 0,
    this.activeTakeawayCount = 0,
    this.updatedAt,
  });

  LiveMoneyState copyWith({
    bool? loading,
    bool? isLiveSynced,
    int? todayRevenue,
    int? cashTotal,
    int? vietqrTotal,
    int? cardTotal,
    int? debtTotal,
    int? ordersCount,
    int? occupiedTables,
    int? activeTakeawayCount,
    DateTime? updatedAt,
  }) =>
      LiveMoneyState(
        loading: loading ?? this.loading,
        isLiveSynced: isLiveSynced ?? this.isLiveSynced,
        todayRevenue: todayRevenue ?? this.todayRevenue,
        cashTotal: cashTotal ?? this.cashTotal,
        vietqrTotal: vietqrTotal ?? this.vietqrTotal,
        cardTotal: cardTotal ?? this.cardTotal,
        debtTotal: debtTotal ?? this.debtTotal,
        ordersCount: ordersCount ?? this.ordersCount,
        occupiedTables: occupiedTables ?? this.occupiedTables,
        activeTakeawayCount: activeTakeawayCount ?? this.activeTakeawayCount,
        updatedAt: updatedAt ?? this.updatedAt,
      );
}

class LiveMoneyNotifier extends StateNotifier<LiveMoneyState> {
  LiveMoneyNotifier(this._ref) : super(const LiveMoneyState());
  final Ref _ref;

  /// Tải lại số liệu tiền thu trực tiếp:
  /// - Khi trực tuyến: gọi `GET /sync/realtime-state` và đồng bộ cả lịch sử thông báo chung.
  /// - Khi ngoại tuyến hoặc chế độ Độc lập: tính toán trực tiếp từ SQLite (`LocalDb`).
  Future<void> refresh() async {
    state = state.copyWith(loading: true);
    final settings = _ref.read(settingsProvider);

    if (!settings.standaloneMode) {
      try {
        final inbox = _ref.read(notificationProvider.notifier);
        final res = await _ref.read(apiClientProvider).get('/sync/realtime-state');
        final data = asMap(res.data);
        if (data.isNotEmpty) {
          applyRealtimePayload(data, markLive: true);
          final rawNotifs = data['notifications'];
          if (rawNotifs is List) {
            await inbox.hydrateFromServer(rawNotifs, data['hiddenIds'] as List? ?? const []);
          }
          state = state.copyWith(loading: false);
          return;
        }
      } catch (_) {
        // Keep the most recent online totals on a transient network failure.
      }
      if (!mounted) return;
      if (state.isLiveSynced) {
        state = state.copyWith(loading: false);
        return;
      }
    }

    await _computeFromLocalDb();
  }

  Future<void> _computeFromLocalDb() async {
    try {
      final db = _ref.read(localDbProvider);
      final rawOrders = await db.getAllLocalOrders();
      final tables = await db.getTables();
      final takeaways = await db.getTakeawayOrders();

      final now = DateTime.now();
      int revenue = 0;
      int cash = 0;
      int vietqr = 0;
      int card = 0;
      int debt = 0;
      int ordersCount = 0;

      for (final raw in rawOrders) {
        final o = Order.fromJson(raw, offlinePending: true);
        if (o.status == 'CANCELLED' || o.status == 'REFUNDED') continue;
        final dt = DateTime.tryParse(o.createdAt ?? '')?.toLocal();
        if (dt != null &&
            (dt.year != now.year ||
                dt.month != now.month ||
                dt.day != now.day)) {
          continue;
        }
        ordersCount++;
        revenue += o.total;
        switch (o.effectivePaymentMethod.toUpperCase()) {
          case 'VIETQR':
            vietqr += o.total;
            break;
          case 'CARD':
            card += o.total;
            break;
          case 'DEBT':
            debt += o.total;
            break;
          default:
            cash += o.total;
            break;
        }
      }

      final occupied = tables.where((t) => t.isOccupied).length;
      state = state.copyWith(
        loading: false,
        isLiveSynced: false,
        todayRevenue: revenue,
        cashTotal: cash,
        vietqrTotal: vietqr,
        cardTotal: card,
        debtTotal: debt,
        ordersCount: ordersCount,
        occupiedTables: occupied,
        activeTakeawayCount: takeaways.length,
        updatedAt: DateTime.now(),
      );
    } catch (_) {
      state = state.copyWith(loading: false);
    }
  }

  /// Cập nhật tức thời từ sự kiện Socket.IO `sync.money` hoặc `/sync/realtime-state`.
  void applyRealtimePayload(
    Map<String, dynamic> data, {
    bool markLive = true,
  }) {
    final nestedMoney = data['money'] is Map
        ? asMap(data['money'])
        : (data['summary'] is Map ? asMap(data['summary']) : data);

    final hasSnapshot = nestedMoney.containsKey('todayRevenue') ||
        nestedMoney.containsKey('revenue') ||
        nestedMoney.containsKey('cashTotal') ||
        nestedMoney.containsKey('vietqrTotal') ||
        nestedMoney.containsKey('ordersCount');

    final parsedUpdated = DateTime.tryParse(
          asStr(
                data['updatedAt'] ??
                    nestedMoney['updatedAt'] ??
                    data['serverTime'] ??
                    data['at'],
              ) ??
              '',
        )?.toLocal() ??
        DateTime.now();

    if (hasSnapshot) {
      if (state.isLiveSynced && state.updatedAt != null &&
          parsedUpdated.isBefore(state.updatedAt!)) return;
      final cash = asInt(nestedMoney['cashTotal'] ?? nestedMoney['cash']);
      final vietqr =
          asInt(nestedMoney['vietqrTotal'] ?? nestedMoney['vietqr']);
      final card = asInt(nestedMoney['cardTotal'] ?? nestedMoney['card']);
      final debt = asInt(nestedMoney['debtTotal'] ?? nestedMoney['debt']);
      final rawRevenue = nestedMoney['todayRevenue'] ?? nestedMoney['revenue'];
      final revenue = rawRevenue != null
          ? asInt(rawRevenue)
          : (cash + vietqr + card + debt);

      final rawOrdersCount =
          nestedMoney['ordersCount'] ?? nestedMoney['orderCount'];
      final rawOccupied =
          data['occupiedTables'] ?? nestedMoney['occupiedTables'];
      final rawTakeaway = data['activeTakeawayCount'] ??
          nestedMoney['activeTakeawayCount'] ??
          data['takeawayCount'] ??
          nestedMoney['takeawayCount'];

      state = state.copyWith(
        isLiveSynced: markLive,
        todayRevenue: revenue,
        cashTotal: cash,
        vietqrTotal: vietqr,
        cardTotal: card,
        debtTotal: debt,
        ordersCount:
            rawOrdersCount != null ? asInt(rawOrdersCount) : state.ordersCount,
        occupiedTables:
            rawOccupied != null ? asInt(rawOccupied) : state.occupiedTables,
        activeTakeawayCount: rawTakeaway != null
            ? asInt(rawTakeaway)
            : state.activeTakeawayCount,
        updatedAt: parsedUpdated,
      );
      return;
    }

    // Trường hợp payload delta đơn lẻ (amount + method)
    final deltaAmount = asInt(data['amount'] ?? data['total']);
    if (deltaAmount > 0) {
      final method =
          (asStr(data['method'] ?? data['paymentMethod']) ?? 'CASH')
              .toUpperCase();
      state = state.copyWith(
        isLiveSynced: markLive,
        todayRevenue: state.todayRevenue + deltaAmount,
        cashTotal:
            method == 'CASH' ? state.cashTotal + deltaAmount : state.cashTotal,
        vietqrTotal: method == 'VIETQR'
            ? state.vietqrTotal + deltaAmount
            : state.vietqrTotal,
        cardTotal:
            method == 'CARD' ? state.cardTotal + deltaAmount : state.cardTotal,
        debtTotal:
            method == 'DEBT' ? state.debtTotal + deltaAmount : state.debtTotal,
        ordersCount: state.ordersCount + 1,
        updatedAt: parsedUpdated,
      );
    }
  }
}

final liveMoneyProvider =
    StateNotifierProvider<LiveMoneyNotifier, LiveMoneyState>(
  (ref) => LiveMoneyNotifier(ref),
);
