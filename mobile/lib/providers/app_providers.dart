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
      await _restoreStandaloneSession(
        userId: settings.standaloneUserId,
        fallbackRole: settings.standaloneRole,
      );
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

  /// Đăng nhập chế độ Độc lập / Offline bằng SĐT hoặc Email + Mật khẩu
  /// (xác thực chặt chẽ với bảng `local_users` trong SQLite).
  Future<void> loginStandalone({
    required String identifier,
    required String password,
  }) async {
    final cleanId = identifier.trim();
    if (cleanId.isEmpty) {
      throw Exception('Vui lòng nhập số điện thoại hoặc email');
    }
    if (password.isEmpty) {
      throw Exception('Vui lòng nhập mật khẩu');
    }

    final db = _ref.read(localDbProvider);
    final found = await db.findLocalUserByPhoneOrEmail(cleanId);
    if (found == null) {
      throw Exception('Không tìm thấy tài khoản "$cleanId" trên thiết bị');
    }
    if (asInt(found['active']) == 0) {
      throw Exception('Tài khoản này đang bị khóa. Liên hệ Chủ sở hữu để mở.');
    }
    if ((found['password'] as String?) != password) {
      throw Exception('Sai mật khẩu. Vui lòng kiểm tra lại.');
    }

    state = state.copyWith(loading: true, clearError: true);
    final role = (found['role'] as String? ?? 'CASHIER').toUpperCase();
    final userId = found['id'] as String? ?? '';
    final cur = _ref.read(settingsProvider);
    await _ref.read(settingsProvider.notifier).update(
          cur.copyWith(
            standaloneMode: true,
            standaloneRole: role,
            standaloneUserId: userId,
          ),
        );
    await _enterStandaloneSessionWithRecord(found);
  }

  /// Đăng nhập Chủ sở hữu Offline — BẮT BUỘC xác thực mật khẩu riêng trong LocalDb.
  Future<void> loginOwnerOffline(String password) async {
    if (password.isEmpty) {
      throw Exception('Vui lòng nhập mật khẩu riêng của Chủ sở hữu');
    }
    final db = _ref.read(localDbProvider);
    final ok = await db.verifyOwnerPassword(password);
    if (!ok) {
      throw Exception('Mật khẩu riêng Chủ sở hữu không đúng!');
    }
    final owner = await db.getLocalOwner();
    if (owner == null) {
      throw Exception('Không tìm thấy tài khoản Chủ sở hữu');
    }

    state = state.copyWith(loading: true, clearError: true);
    final cur = _ref.read(settingsProvider);
    await _ref.read(settingsProvider.notifier).update(
          cur.copyWith(
            standaloneMode: true,
            standaloneRole: 'OWNER',
            standaloneUserId: owner['id'] as String?,
          ),
        );
    await _enterStandaloneSessionWithRecord(owner);
  }

  /// Đổi mật khẩu riêng của Chủ sở hữu (cập nhật Backend `/auth/change-owner-password` khi online & đồng bộ LocalDb).
  Future<void> changeOwnerPassword(
    String currentPassword,
    String newPassword,
  ) async {
    final settings = _ref.read(settingsProvider);
    final db = _ref.read(localDbProvider);

    if (!settings.standaloneMode) {
      try {
        await _ref.read(apiClientProvider).post('/auth/change-owner-password', {
          'currentPassword': currentPassword,
          'newPassword': newPassword,
        });
        final owner = await db.getLocalOwner();
        if (owner != null && owner['id'] is String) {
          await db.updateLocalUserPassword(owner['id'] as String, newPassword);
        }
        return;
      } catch (e) {
        if (!isNetworkError(e)) {
          throw Exception(apiErrorMessage(e));
        }
      }
    }

    await db.changeOwnerPassword(currentPassword, newPassword);
  }

  Future<void> _restoreStandaloneSession({
    String? userId,
    String fallbackRole = 'OWNER',
  }) async {
    final db = _ref.read(localDbProvider);
    await db.seedDemoDataIfEmpty();
    Map<String, dynamic>? record;
    if (userId != null && userId.isNotEmpty) {
      record = await db.getLocalUserById(userId);
    }
    if (record == null && fallbackRole.toUpperCase() == 'OWNER') {
      record = await db.getLocalOwner();
    }
    if (record == null || asInt(record['active']) == 0) {
      final cur = _ref.read(settingsProvider);
      await _ref.read(settingsProvider.notifier).update(
            cur.copyWith(standaloneMode: false, clearStandaloneUserId: true),
          );
      state = const AuthState(initialized: true);
      return;
    }
    await _enterStandaloneSessionWithRecord(record);
  }

  Future<void> _enterStandaloneSessionWithRecord(
    Map<String, dynamic> record,
  ) async {
    await _ref.read(localDbProvider).seedDemoDataIfEmpty();
    const localStore = Store(
      id: 'local-store-1',
      name: 'Quan Thit — Chi nhánh chính',
      address: 'Chế độ Offline (Độc lập)',
      phone: '0909 652 208',
      code: 'QT01',
    );
    await _ref.read(selectedStoreIdProvider.notifier).select(localStore.id);
    final localUser = User(
      id: asStr(record['id']) ?? 'local-user',
      email: asStr(record['email']) ?? '',
      name: asStr(record['name']) ?? 'Người dùng',
      phone: asStr(record['phone']),
      role: (asStr(record['role']) ?? 'CASHIER').toUpperCase(),
      storeIds: const ['local-store-1'],
      isActive: asInt(record['active']) != 0,
      createdAt: asStr(record['createdAt']),
    );
    state = AuthState(
      loading: false,
      initialized: true,
      user: localUser,
      stores: const [localStore],
    );
  }

  Future<bool> login(String identifier, String password,
      {String? newPassword, void Function()? onActivation}) async {
    state = state.copyWith(loading: true, clearError: true);
    final trimmed = identifier.trim();
    final isEmail = trimmed.contains('@');
    final cleanPhone = trimmed.replaceAll(RegExp(r'[\s\-\.\(\)]'), '');
    try {
      final api = _ref.read(apiClientProvider);
      final payload = <String, dynamic>{
        'identifier': trimmed,
        if (newPassword != null) 'newPassword': newPassword,
        'password': password,
        if (isEmail) 'email': trimmed else 'phone': cleanPhone,
      };
      final res = await api.post('/auth/login', payload);
      final data = asMap(res.data);
      if (data['requiresNewPassword'] == true) {
        state = state.copyWith(loading: false);
        onActivation?.call();
        return false;
      }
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
        await _ref.read(settingsProvider.notifier).update(
              cur.copyWith(standaloneMode: false, clearStandaloneUserId: true),
            );
      }
      await _ref.read(tokenStoreProvider).save(access, refresh);
      await _loadProfileAndStores();
      try {
        final prefs = _ref.read(sharedPrefsProvider);
        final key = 'pos.phone:${cur.serverUrl}';
        final phone = cleanPhone.replaceFirst(RegExp(r'^\+84'), '0');
        if (RegExp(r'^0\d{9}$').hasMatch(phone)) {
          await prefs.setString(key, phone);
        } else {
          await prefs.remove(key);
        }
      } catch (_) {}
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
    final tokens = _ref.read(tokenStoreProvider);
    final session = tokens.generation;
    final api = _ref.read(apiClientProvider);
    final meRes = await api.get('/auth/me');
    if (tokens.generation != session) return;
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

    if (tokens.generation != session) return;
    String? storeId = _ref.read(selectedStoreIdProvider);
    if (stores.isNotEmpty &&
        (storeId == null || !stores.any((s) => s.id == storeId))) {
      storeId = stores.first.id;
      await _ref.read(selectedStoreIdProvider.notifier).select(storeId);
    }

    if (tokens.generation != session) return;
    state = state.copyWith(user: user, stores: stores, clearError: true);
    _connectRealtime(storeId);
  }

  /// Tải lại thông tin & quyền hạn tài khoản từ `/auth/me` khi nhận sự kiện
  /// `user.permissions.updated` từ máy chủ.
  Future<void> refreshProfile() async {
    final settings = _ref.read(settingsProvider);
    if (settings.standaloneMode) return;
    final access = _ref.read(tokenStoreProvider).access;
    if (access == null) return;
    try {
      final api = _ref.read(apiClientProvider);
      final meRes = await api.get('/auth/me');
      if (_ref.read(tokenStoreProvider).access != access) return;
      final meMap = asMap(meRes.data);
      final userMap = meMap['user'] is Map ? asMap(meMap['user']) : meMap;
      final user = User.fromJson(userMap);
      if (!user.isActive) {
        await logout();
        return;
      }
      state = state.copyWith(user: user, clearError: true);
    } catch (_) {}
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

  Future<void> logout() {
    final token = _ref.read(tokenStoreProvider).access;
    if (token != null && !_ref.read(settingsProvider).standaloneMode) {
      unawaited(_ref.read(apiClientProvider).revokeSession(token));
    }
    return forceLogout();
  }

  Future<void> forceLogout() async {
    _ref.read(socketServiceProvider).disconnect();
    final clearing = _ref.read(tokenStoreProvider).clear();
    state = const AuthState(initialized: true);
    final cur = _ref.read(settingsProvider);
    if (cur.standaloneMode) {
      await _ref.read(settingsProvider.notifier).update(
            cur.copyWith(standaloneMode: false, clearStandaloneUserId: true),
          );
    }
    await clearing;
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
