import 'dart:async';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/api_client.dart';
import '../core/local_db.dart';
import '../core/printer_service.dart';
import '../core/settings.dart';
import '../core/socket_service.dart';
import '../core/sync_service.dart';
import '../core/tts_service.dart';
import '../core/utils.dart';
import '../models/models.dart';

final tokenStoreProvider = Provider<TokenStore>(
  (_) => throw UnimplementedError('override in main'),
);

final localDbProvider = Provider<LocalDb>((_) => LocalDb());
final ttsServiceProvider = Provider<TtsService>((_) => TtsService());
final printerServiceProvider = Provider<PrinterService>((_) => PrinterService());

final socketServiceProvider = Provider<SocketService>((ref) {
  final svc = SocketService();
  ref.onDispose(svc.dispose);
  return svc;
});

class SelectedStoreIdNotifier extends StateNotifier<String?> {
  SelectedStoreIdNotifier(this._prefs)
      : super(_prefs.getString('selectedStoreId'));
  final SharedPreferences _prefs;

  Future<void> select(String? id) async {
    state = id;
    if (id == null) {
      await _prefs.remove('selectedStoreId');
    } else {
      await _prefs.setString('selectedStoreId', id);
    }
  }
}

final selectedStoreIdProvider =
    StateNotifierProvider<SelectedStoreIdNotifier, String?>(
  (ref) => SelectedStoreIdNotifier(ref.watch(sharedPrefsProvider)),
);

final apiClientProvider = Provider<ApiClient>((ref) {
  final serverUrl = ref.watch(settingsProvider.select((s) => s.serverUrl));
  final tokens = ref.watch(tokenStoreProvider);
  return ApiClient(
    baseUrl: serverUrl,
    tokens: tokens,
    storeIdGetter: () => ref.read(selectedStoreIdProvider),
    onAuthFailed: () {
      ref.read(authProvider.notifier).forceLogout();
    },
  );
});

class AuthState {
  final bool loading;
  final bool initialized;
  final User? user;
  final List<Store> stores;
  final String? error;

  const AuthState({
    this.loading = false,
    this.initialized = false,
    this.user,
    this.stores = const [],
    this.error,
  });

  bool get isAuthenticated => user != null;

  AuthState copyWith({
    bool? loading,
    bool? initialized,
    User? user,
    bool clearUser = false,
    List<Store>? stores,
    String? error,
    bool clearError = false,
  }) =>
      AuthState(
        loading: loading ?? this.loading,
        initialized: initialized ?? this.initialized,
        user: clearUser ? null : (user ?? this.user),
        stores: stores ?? this.stores,
        error: clearError ? null : (error ?? this.error),
      );
}

class AuthNotifier extends StateNotifier<AuthState> {
  AuthNotifier(this._ref) : super(const AuthState());
  final Ref _ref;

  Future<void> bootstrap() async {
    final settings = _ref.read(settingsProvider);
    if (settings.standaloneMode) {
      await _enterStandaloneSession(role: settings.standaloneRole);
      return;
    }
    final tokens = _ref.read(tokenStoreProvider);
    if (tokens.access == null) {
      state = state.copyWith(initialized: true, clearUser: true);
      return;
    }
    state = state.copyWith(loading: true, clearError: true);
    try {
      await _loadProfileAndStores();
      state = state.copyWith(loading: false, initialized: true);
    } catch (e) {
      if (isNetworkError(e)) {
        // Giữ phiên offline nếu mất mạng
        state = state.copyWith(
          loading: false,
          initialized: true,
          user: const User(
            id: 'offline',
            email: 'offline@quanthit.local',
            name: 'Chế độ Offline',
            role: 'CASHIER',
          ),
        );
      } else {
        await tokens.clear();
        state = state.copyWith(
          loading: false,
          initialized: true,
          clearUser: true,
        );
      }
    }
  }

  /// Đăng nhập chế độ Độc lập / Offline 100% không cần máy chủ.
  /// Hỗ trợ 2 vai trò: `OWNER` (Chủ sở hữu) và `CASHIER` (Nhân viên thu ngân).
  Future<void> loginStandalone({String role = 'OWNER'}) async {
    final normalizedRole =
        role.toUpperCase() == 'CASHIER' ? 'CASHIER' : 'OWNER';
    state = state.copyWith(loading: true, clearError: true);
    final cur = _ref.read(settingsProvider);
    await _ref.read(settingsProvider.notifier).update(
          cur.copyWith(
            standaloneMode: true,
            standaloneRole: normalizedRole,
          ),
        );
    await _enterStandaloneSession(role: normalizedRole);
  }

  Future<void> _enterStandaloneSession({String role = 'OWNER'}) async {
    await _ref.read(localDbProvider).seedDemoDataIfEmpty();
    const localStore = Store(
      id: 'local-store-1',
      name: 'Quan Thit — Chi nhánh chính',
      address: 'Chế độ Offline (Độc lập)',
      phone: '0909 652 208',
      code: 'QT01',
    );
    await _ref.read(selectedStoreIdProvider.notifier).select(localStore.id);
    final isCashier = role.toUpperCase() == 'CASHIER';
    final localUser = isCashier
        ? const User(
            id: 'local-cashier',
            email: 'cashier@quanthit.vn',
            name: 'Lê Thu Ngân',
            role: 'CASHIER',
            storeIds: ['local-store-1'],
          )
        : const User(
            id: 'local-owner',
            email: 'owner@quanthit.vn',
            name: 'Bùi Văn Đạt',
            role: 'OWNER',
            storeIds: ['local-store-1'],
          );
    state = AuthState(
      loading: false,
      initialized: true,
      user: localUser,
      stores: const [localStore],
    );
  }

  Future<bool> login(String email, String password) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final api = _ref.read(apiClientProvider);
      final res = await api.post('/auth/login', {
        'email': email.trim(),
        'password': password,
      });
      final data = asMap(res.data);
      final access = asStr(data['accessToken']);
      final refresh = asStr(data['refreshToken']);
      if (access == null) {
        state = state.copyWith(
          loading: false,
          error: 'Phản hồi đăng nhập không hợp lệ',
        );
        return false;
      }
      final cur = _ref.read(settingsProvider);
      if (cur.standaloneMode) {
        await _ref
            .read(settingsProvider.notifier)
            .update(cur.copyWith(standaloneMode: false));
      }
      await _ref.read(tokenStoreProvider).save(access, refresh);
      await _loadProfileAndStores();
      state = state.copyWith(loading: false, initialized: true);
      unawaited(_registerFcmDevice());
      unawaited(_ref.read(syncProvider.notifier).syncAll());
      return true;
    } catch (e) {
      state = state.copyWith(loading: false, error: apiErrorMessage(e));
      return false;
    }
  }

  Future<void> _loadProfileAndStores() async {
    final api = _ref.read(apiClientProvider);
    final meRes = await api.get('/auth/me');
    final meMap = asMap(meRes.data);
    final userMap = meMap['user'] is Map ? asMap(meMap['user']) : meMap;
    final user = User.fromJson(userMap);

    List<Store> stores = [];
    try {
      final sRes = await api.get('/stores');
      stores = unwrapList(sRes.data)
          .map((e) => Store.fromJson(asMap(e)))
          .toList();
    } catch (_) {}

    String? storeId = _ref.read(selectedStoreIdProvider);
    if (stores.isNotEmpty &&
        (storeId == null || !stores.any((s) => s.id == storeId))) {
      storeId = stores.first.id;
      await _ref.read(selectedStoreIdProvider.notifier).select(storeId);
    }

    state = state.copyWith(user: user, stores: stores, clearError: true);
    _connectRealtime(storeId);
  }

  void _connectRealtime(String? storeId) {
    final access = _ref.read(tokenStoreProvider).access;
    if (access == null) return;
    final serverUrl = _ref.read(settingsProvider).serverUrl;
    _ref.read(socketServiceProvider).connect(
          serverUrl: serverUrl,
          accessToken: access,
          storeId: storeId,
        );
  }

  Future<void> switchStore(String storeId) async {
    await _ref.read(selectedStoreIdProvider.notifier).select(storeId);
    _ref.read(socketServiceProvider).joinStore(storeId);
  }

  Future<void> _registerFcmDevice() async {
    try {
      final fcm = FirebaseMessaging.instance;
      await fcm.requestPermission();
      final token = await fcm.getToken();
      if (token != null && token.isNotEmpty) {
        final speaker = _ref.read(settingsProvider).speakerEnabled;
        await _ref.read(apiClientProvider).post('/devices', {
          'fcmToken': token,
          'speakerEnabled': speaker,
        });
      }
    } catch (_) {
      // Firebase có thể chưa cấu hình ở môi trường on-prem LAN
    }
  }

  Future<void> logout() async {
    final cur = _ref.read(settingsProvider);
    if (!cur.standaloneMode) {
      try {
        final refresh = _ref.read(tokenStoreProvider).refresh;
        await _ref.read(apiClientProvider).post('/auth/logout', {
          if (refresh != null) 'refreshToken': refresh,
        });
      } catch (_) {}
    }
    await forceLogout();
  }

  Future<void> forceLogout() async {
    _ref.read(socketServiceProvider).disconnect();
    await _ref.read(tokenStoreProvider).clear();
    final cur = _ref.read(settingsProvider);
    if (cur.standaloneMode) {
      await _ref
          .read(settingsProvider.notifier)
          .update(cur.copyWith(standaloneMode: false));
    }
    state = const AuthState(initialized: true);
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>(
  (ref) => AuthNotifier(ref),
);

final currentStoreProvider = Provider<Store?>((ref) {
  final stores = ref.watch(authProvider.select((a) => a.stores));
  final sid = ref.watch(selectedStoreIdProvider);
  if (stores.isEmpty) return null;
  if (sid == null) return stores.first;
  for (final s in stores) {
    if (s.id == sid) return s;
  }
  return stores.first;
});

final syncServiceProvider = Provider<SyncService>((ref) {
  final svc = SyncService(
    localDb: ref.watch(localDbProvider),
    apiGetter: () => ref.read(apiClientProvider),
  );
  ref.onDispose(svc.dispose);
  return svc;
});

class SyncNotifier extends StateNotifier<SyncState> {
  SyncNotifier(this._service) : super(_service.state) {
    _sub = _service.stream.listen((s) => state = s);
    _service.startMonitoring();
  }

  final SyncService _service;
  StreamSubscription<SyncState>? _sub;

  Future<bool> syncAll() => _service.syncAll();
  Future<void> refreshPendingCount() => _service.refreshPendingCount();

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final syncProvider = StateNotifierProvider<SyncNotifier, SyncState>(
  (ref) => SyncNotifier(ref.watch(syncServiceProvider)),
);

/// Tab hiện tại trên thanh điều hướng dưới cùng của HomeShell:
/// 0: Tổng quan, 1: Sơ đồ bàn, 2: Bán hàng, 3: Đơn hàng, 4: Thêm.
final homeTabIndexProvider = StateProvider<int>((_) => 0);
