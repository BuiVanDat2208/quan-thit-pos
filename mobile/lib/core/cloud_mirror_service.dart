import 'dart:convert';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import 'settings.dart';
import 'utils.dart';

/// Trích xuất bản đồ snapshot dữ liệu từ phản hồi `GET /admin/backup`
/// (hỗ trợ cả dạng bọc `{ snapshot: {...} }`, `{ db: {...} }`, `{ data: {...} }`
/// lẫn dạng phẳng trực tiếp).
Map<String, dynamic> extractSnapshotMap(dynamic raw) {
  final map = asMap(raw);
  if (map['snapshot'] is Map) {
    return asMap(map['snapshot']);
  }
  if (map['data'] is Map) {
    final inner = asMap(map['data']);
    if (inner['snapshot'] is Map) return asMap(inner['snapshot']);
    if (inner['db'] is Map) return asMap(inner['db']);
    return inner;
  }
  if (map['db'] is Map) {
    return asMap(map['db']);
  }
  return map;
}

/// Tính điểm dữ liệu để nhận biết máy chủ có dữ liệu thực hay vừa reset trắng:
/// `dataScore = (users.length - 1) + products.length + tables.length + orders.length
///              + cashbook.length + payrolls.length + customers.length`
int computeSnapshotDataScore(Map<String, dynamic> rawSnapshot) {
  final snapshot = extractSnapshotMap(rawSnapshot);
  int countList(String key) {
    final v = snapshot[key];
    return v is List ? v.length : 0;
  }

  final usersLen = countList('users');
  final staffCount = usersLen > 0 ? usersLen - 1 : 0;
  return staffCount +
      countList('products') +
      countList('tables') +
      countList('orders') +
      countList('cashbook') +
      countList('payrolls') +
      countList('customers');
}

/// Kiểm tra phản hồi từ `/admin/backup` hoặc `/health` xem máy chủ cloud có đang
/// lưu dữ liệu trên PostgreSQL bền vững hay không (tránh nhầm với file JSON tạm).
bool isServerUsingPostgres(Map<String, dynamic> payload) {
  if (payload['isPostgres'] == true ||
      payload['postgres'] == true ||
      payload['postgresEnabled'] == true ||
      payload['hasPostgres'] == true ||
      payload['usePostgres'] == true) {
    return true;
  }

  final candidates = <dynamic>[
    payload['storage'],
    payload['storageMode'],
    payload['storageType'],
    payload['persistence'],
    payload['persistenceMode'],
    payload['database'],
    payload['dbEngine'],
    payload['dbType'],
    payload['engine'],
    payload['mode'],
  ];

  for (final item in candidates) {
    if (item is String) {
      final lower = item.trim().toLowerCase();
      if (lower.contains('postgres') || lower == 'pg') {
        return true;
      }
    }
  }

  final meta = payload['meta'];
  if (meta is Map) {
    return isServerUsingPostgres(asMap(meta));
  }
  return false;
}

enum CloudMirrorAction {
  skipped,
  backedUp,
  restored,
  noop,
  error,
}

class CloudMirrorSyncResult {
  final CloudMirrorAction action;
  final int serverDataScore;
  final int localDataScore;
  final bool serverUsesPostgres;
  final String? message;

  const CloudMirrorSyncResult({
    required this.action,
    this.serverDataScore = 0,
    this.localDataScore = 0,
    this.serverUsesPostgres = false,
    this.message,
  });
}

class CloudMirrorStatus {
  final bool syncing;
  final bool checkedServer;
  final bool serverUsesPostgres;
  final int localDataScore;
  final int serverDataScore;
  final String? lastMirrorAt;
  final String? lastRestoredAt;
  final String? lastError;

  const CloudMirrorStatus({
    this.syncing = false,
    this.checkedServer = false,
    this.serverUsesPostgres = false,
    this.localDataScore = 0,
    this.serverDataScore = 0,
    this.lastMirrorAt,
    this.lastRestoredAt,
    this.lastError,
  });

  CloudMirrorStatus copyWith({
    bool? syncing,
    bool? checkedServer,
    bool? serverUsesPostgres,
    int? localDataScore,
    int? serverDataScore,
    String? lastMirrorAt,
    bool clearLastMirrorAt = false,
    String? lastRestoredAt,
    String? lastError,
    bool clearError = false,
  }) =>
      CloudMirrorStatus(
        syncing: syncing ?? this.syncing,
        checkedServer: checkedServer ?? this.checkedServer,
        serverUsesPostgres: serverUsesPostgres ?? this.serverUsesPostgres,
        localDataScore: localDataScore ?? this.localDataScore,
        serverDataScore: serverDataScore ?? this.serverDataScore,
        lastMirrorAt:
            clearLastMirrorAt ? null : (lastMirrorAt ?? this.lastMirrorAt),
        lastRestoredAt: lastRestoredAt ?? this.lastRestoredAt,
        lastError: clearError ? null : (lastError ?? this.lastError),
      );
}

class CloudMirrorNotifier extends StateNotifier<CloudMirrorStatus> {
  CloudMirrorNotifier(this._ref) : super(const CloudMirrorStatus());
  final Ref _ref;
  bool _inFlight = false;

  /// Đọc nhanh trạng thái bản sao lưu trong SQLite và (tùy chọn) kiểm tra máy chủ.
  Future<void> loadLocalStatus({bool probeServer = false}) async {
    final db = _ref.read(localDbProvider);
    final meta = await db.loadCloudMirrorMeta();
    int localScore = 0;
    String? updatedAt;
    if (meta != null) {
      updatedAt = meta['updatedAt'];
      final parsed = _decodeSnapshot(meta['payload']);
      if (parsed != null) {
        localScore = computeSnapshotDataScore(parsed);
      }
    }
    state = state.copyWith(
      localDataScore: localScore,
      lastMirrorAt: updatedAt,
      clearLastMirrorAt: updatedAt == null || updatedAt.isEmpty,
    );

    if (probeServer) {
      await syncOrAutoRestore(manual: false);
    }
  }

  /// Xóa trạng thái mirror cục bộ sau khi Chủ sở hữu chủ động xóa sạch dữ liệu.
  Future<void> clearLocalMirror() async {
    await _ref.read(localDbProvider).clearCloudMirror();
    state = state.copyWith(
      localDataScore: 0,
      serverDataScore: 0,
      clearLastMirrorAt: true,
      clearError: true,
    );
  }

  /// Tự động sao lưu snapshot máy chủ vào SQLite `cloud_mirror` (khi server có dữ liệu)
  /// hoặc tự động khôi phục từ `cloud_mirror` lên máy chủ bằng `POST /admin/restore`
  /// `{ mode: 'merge', snapshot }` nếu máy chủ vừa khởi động lại bị trống dữ liệu.
  Future<CloudMirrorSyncResult> syncOrAutoRestore({bool manual = false}) async {
    final settings = _ref.read(settingsProvider);
    final user = _ref.read(authProvider).user;
    if (settings.standaloneMode || user == null || !user.isOwner) {
      return const CloudMirrorSyncResult(action: CloudMirrorAction.skipped);
    }
    if (_inFlight) {
      return CloudMirrorSyncResult(
        action: CloudMirrorAction.skipped,
        serverDataScore: state.serverDataScore,
        localDataScore: state.localDataScore,
        serverUsesPostgres: state.serverUsesPostgres,
      );
    }

    _inFlight = true;
    state = state.copyWith(syncing: true, clearError: true);

    try {
      final api = _ref.read(apiClientProvider);
      final db = _ref.read(localDbProvider);

      final res = await api.get('/admin/backup');
      final raw = asMap(res.data);
      bool usesPg = isServerUsingPostgres(raw);

      if (!usesPg && !state.checkedServer) {
        try {
          final healthRes = await api.get('/health');
          usesPg = isServerUsingPostgres(asMap(healthRes.data));
        } catch (_) {
          // Bỏ qua nếu /health không phản hồi
        }
      }

      final serverSnapshot = extractSnapshotMap(raw);
      final serverScore = computeSnapshotDataScore(serverSnapshot);

      final localMeta = await db.loadCloudMirrorMeta();
      final localSnapshot = _decodeSnapshot(localMeta?['payload']);
      final localScore =
          localSnapshot != null ? computeSnapshotDataScore(localSnapshot) : 0;
      final String? lastMirrorAt = localMeta?['updatedAt'];

      // 1) Máy chủ trống dữ liệu (score == 0) nhưng máy Chủ sở hữu đang giữ bản sao lưu
      //    -> tự động khôi phục lên máy chủ ở chế độ merge!
      if (!usesPg && serverScore == 0 && localScore > 0 && localSnapshot != null) {
        await api.post('/admin/restore', <String, dynamic>{
          'mode': 'merge',
          'snapshot': localSnapshot,
        });
        final nowIso = DateTime.now().toIso8601String();
        state = state.copyWith(
          syncing: false,
          checkedServer: true,
          serverUsesPostgres: usesPg,
          localDataScore: localScore,
          serverDataScore: localScore,
          lastMirrorAt: lastMirrorAt,
          lastRestoredAt: nowIso,
          clearError: true,
        );
        return CloudMirrorSyncResult(
          action: CloudMirrorAction.restored,
          serverDataScore: localScore,
          localDataScore: localScore,
          serverUsesPostgres: usesPg,
          message:
              '♻️ Đã tự động khôi phục dữ liệu cũ sau khi máy chủ cập nhật!',
        );
      }

      // 2) Chủ sở hữu bấm nút thủ công và bản sao lưu cục bộ có nhiều mục hơn máy chủ
      //    -> merge đẩy bổ sung các mục còn thiếu lên máy chủ rồi lưu lại snapshot mới nhất.
      if (!usesPg && manual &&
          localScore > serverScore &&
          localScore > 0 &&
          localSnapshot != null) {
        await api.post('/admin/restore', <String, dynamic>{
          'mode': 'merge',
          'snapshot': localSnapshot,
        });
        Map<String, dynamic> refreshedSnapshot = localSnapshot;
        int refreshedScore = localScore;
        try {
          final afterRes = await api.get('/admin/backup');
          final afterMap = extractSnapshotMap(afterRes.data);
          final afterScore = computeSnapshotDataScore(afterMap);
          if (afterScore > 0) {
            refreshedSnapshot = afterMap;
            refreshedScore = afterScore;
          }
        } catch (_) {}

        await db.saveCloudMirror(jsonEncode(refreshedSnapshot));
        final nowIso = DateTime.now().toIso8601String();
        state = state.copyWith(
          syncing: false,
          checkedServer: true,
          serverUsesPostgres: usesPg,
          localDataScore: refreshedScore,
          serverDataScore: refreshedScore,
          lastMirrorAt: nowIso,
          lastRestoredAt: nowIso,
          clearError: true,
        );
        return CloudMirrorSyncResult(
          action: CloudMirrorAction.restored,
          serverDataScore: refreshedScore,
          localDataScore: refreshedScore,
          serverUsesPostgres: usesPg,
          message:
              '♻️ Đã đồng bộ & khôi phục dữ liệu sao lưu lên máy chủ ($refreshedScore mục)!',
        );
      }

      // 3) Máy chủ có dữ liệu (score > 0) -> cập nhật bản sao lưu vào SQLite cloud_mirror.
      if (serverScore > 0) {
        await db.saveCloudMirror(jsonEncode(serverSnapshot));
        final nowIso = DateTime.now().toIso8601String();
        state = state.copyWith(
          syncing: false,
          checkedServer: true,
          serverUsesPostgres: usesPg,
          localDataScore: serverScore,
          serverDataScore: serverScore,
          lastMirrorAt: nowIso,
          clearError: true,
        );
        return CloudMirrorSyncResult(
          action: CloudMirrorAction.backedUp,
          serverDataScore: serverScore,
          localDataScore: serverScore,
          serverUsesPostgres: usesPg,
          message:
              '✅ Đã sao lưu đồng bộ $serverScore mục dữ liệu vào máy Chủ sở hữu!',
        );
      }

      // 4) Cả máy chủ và máy cục bộ đều chưa có dữ liệu mới
      state = state.copyWith(
        syncing: false,
        checkedServer: true,
        serverUsesPostgres: usesPg,
        localDataScore: localScore,
        serverDataScore: serverScore,
        lastMirrorAt: lastMirrorAt,
        clearError: true,
      );
      return CloudMirrorSyncResult(
        action: CloudMirrorAction.noop,
        serverDataScore: serverScore,
        localDataScore: localScore,
        serverUsesPostgres: usesPg,
        message: 'Chưa có dữ liệu sao lưu mới để đồng bộ.',
      );
    } catch (e) {
      final errMsg = apiErrorMessage(e);
      state = state.copyWith(
        syncing: false,
        lastError: errMsg,
      );
      return CloudMirrorSyncResult(
        action: CloudMirrorAction.error,
        serverDataScore: state.serverDataScore,
        localDataScore: state.localDataScore,
        serverUsesPostgres: state.serverUsesPostgres,
        message: errMsg,
      );
    } finally {
      _inFlight = false;
    }
  }

  Map<String, dynamic>? _decodeSnapshot(String? rawJson) {
    if (rawJson == null || rawJson.trim().isEmpty) return null;
    try {
      final decoded = jsonDecode(rawJson);
      if (decoded is Map) {
        return Map<String, dynamic>.from(decoded);
      }
    } catch (_) {}
    return null;
  }
}

final cloudMirrorProvider =
    StateNotifierProvider<CloudMirrorNotifier, CloudMirrorStatus>(
  (ref) => CloudMirrorNotifier(ref),
);
