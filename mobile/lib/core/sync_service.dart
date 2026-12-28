import 'dart:async';
import 'package:connectivity_plus/connectivity_plus.dart';
import '../models/models.dart';
import 'api_client.dart';
import 'local_db.dart';
import 'utils.dart';

class SyncState {
  final bool isOnline;
  final bool isSyncing;
  final int pendingCount;
  final String? lastSyncAt;
  final String? lastError;

  const SyncState({
    this.isOnline = true,
    this.isSyncing = false,
    this.pendingCount = 0,
    this.lastSyncAt,
    this.lastError,
  });

  SyncState copyWith({
    bool? isOnline,
    bool? isSyncing,
    int? pendingCount,
    String? lastSyncAt,
    String? lastError,
    bool clearError = false,
  }) =>
      SyncState(
        isOnline: isOnline ?? this.isOnline,
        isSyncing: isSyncing ?? this.isSyncing,
        pendingCount: pendingCount ?? this.pendingCount,
        lastSyncAt: lastSyncAt ?? this.lastSyncAt,
        lastError: clearError ? null : (lastError ?? this.lastError),
      );
}

/// Dịch vụ đồng bộ dữ liệu offline <-> server (`/sync/push` và `/sync/pull`).
class SyncService {
  SyncService({required this.localDb, required this.apiGetter});

  final LocalDb localDb;
  final ApiClient Function() apiGetter;

  StreamSubscription<List<ConnectivityResult>>? _connSub;
  final _stateCtrl = StreamController<SyncState>.broadcast();
  SyncState _state = const SyncState();

  SyncState get state => _state;
  Stream<SyncState> get stream => _stateCtrl.stream;

  void _emit(SyncState s) {
    _state = s;
    _stateCtrl.add(s);
  }

  Future<void> startMonitoring() async {
    final initial = await Connectivity().checkConnectivity();
    final online = initial.any((r) => r != ConnectivityResult.none);
    final pending = await localDb.getPendingCount();
    final last = await localDb.getLastSync();
    _emit(_state.copyWith(isOnline: online, pendingCount: pending, lastSyncAt: last));

    _connSub?.cancel();
    _connSub = Connectivity().onConnectivityChanged.listen((results) async {
      final nowOnline = results.any((r) => r != ConnectivityResult.none);
      final wasOffline = !_state.isOnline;
      _emit(_state.copyWith(isOnline: nowOnline));
      if (nowOnline && wasOffline) {
        await syncAll();
      }
    });
  }

  Future<void> refreshPendingCount() async {
    final pending = await localDb.getPendingCount();
    _emit(_state.copyWith(pendingCount: pending));
  }

  Future<bool> syncAll() async {
    if (_state.isSyncing) return false;
    _emit(_state.copyWith(isSyncing: true, clearError: true));
    try {
      final api = apiGetter();

      // 1. Push pending offline orders & customers (idempotent theo clientId)
      final pendingOrders = await localDb.getPendingOrders();
      final pendingCustomers = await localDb.getPendingCustomers();
      if (pendingOrders.isNotEmpty || pendingCustomers.isNotEmpty) {
        final pushed = await api.post('/sync/push', {
          'orders': pendingOrders,
          'customers': pendingCustomers,
        });
        final ack = asMap(pushed.data);
        final orders = pendingOrders.map((e)=>e['clientId'].toString())
            .where((id)=>unwrapList(ack['syncedOrders']).contains(id)).toList();
        final customers = pendingCustomers.map((e)=>e['clientId'].toString())
            .where((id)=>unwrapList(ack['syncedCustomers']).contains(id)).toList();
        await localDb.markOrdersSynced(orders);
        await localDb.markCustomersSynced(customers);
        if (orders.length != pendingOrders.length || customers.length != pendingCustomers.length) {
          await refreshPendingCount();
          throw Exception('Còn dữ liệu cần đối chiếu. Không thu lại tiền.');
        }
      }

      // 2. Pull updates since last sync
      final since = await localDb.getLastSync();
      final res = await api.get(
        '/sync/pull',
        query: since != null ? {'since': since} : null,
      );
      final data = asMap(res.data);

      final rawProducts = unwrapList(data['products']);
      if (rawProducts.isNotEmpty) {
        await localDb.upsertProducts(
          rawProducts.map((e) => Product.fromJson(asMap(e))).toList(),
        );
      }

      final rawCustomers = unwrapList(data['customers']);
      if (rawCustomers.isNotEmpty) {
        await localDb.upsertCustomers(
          rawCustomers.map((e) => Customer.fromJson(asMap(e))).toList(),
        );
      }

      final serverTime =
          asStr(data['serverTime']) ?? DateTime.now().toUtc().toIso8601String();
      await localDb.setLastSync(serverTime);

      final remaining = await localDb.getPendingCount();
      _emit(_state.copyWith(
        isOnline: true,
        isSyncing: false,
        pendingCount: remaining,
        lastSyncAt: serverTime,
        clearError: true,
      ));
      return true;
    } catch (e) {
      final pending = await localDb.getPendingCount();
      _emit(_state.copyWith(
        isOnline: !isNetworkError(e),
        isSyncing: false,
        pendingCount: pending,
        lastError: apiErrorMessage(e),
      ));
      return false;
    }
  }

  void dispose() {
    _connSub?.cancel();
    _stateCtrl.close();
  }
}
