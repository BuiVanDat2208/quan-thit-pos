import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/local_db.dart';
import 'app_providers.dart';

class AppNotification {
  final String id;
  final String title;
  final String message;
  final String type; // order | payment | product | customer | info
  final bool isRead;
  final DateTime createdAt;

  const AppNotification({
    required this.id,
    required this.title,
    required this.message,
    this.type = 'info',
    this.isRead = false,
    required this.createdAt,
  });

  AppNotification copyWith({
    String? title,
    String? message,
    String? type,
    bool? isRead,
  }) =>
      AppNotification(
        id: id,
        title: title ?? this.title,
        message: message ?? this.message,
        type: type ?? this.type,
        isRead: isRead ?? this.isRead,
        createdAt: createdAt,
      );

  factory AppNotification.fromMap(Map<String, dynamic> m) => AppNotification(
        id: m['id'] as String? ?? '',
        title: m['title'] as String? ?? '',
        message: m['message'] as String? ?? '',
        type: m['type'] as String? ?? 'info',
        isRead: (m['isRead'] as int? ?? 0) == 1,
        createdAt:
            DateTime.tryParse(m['createdAt'] as String? ?? '') ?? DateTime.now(),
      );
}

class NotificationState {
  final List<AppNotification> items;
  final bool loaded;

  const NotificationState({
    this.items = const [],
    this.loaded = false,
  });

  int get unreadCount => items.where((n) => !n.isRead).length;

  NotificationState copyWith({
    List<AppNotification>? items,
    bool? loaded,
  }) =>
      NotificationState(
        items: items ?? this.items,
        loaded: loaded ?? this.loaded,
      );
}

class NotificationNotifier extends StateNotifier<NotificationState> {
  NotificationNotifier(this._db) : super(const NotificationState()) {
    load();
  }

  final LocalDb _db;
  static const _uuid = Uuid();

  Future<void> load() async {
    try {
      final rows = await _db.getNotifications();
      final list = rows.map(AppNotification.fromMap).toList();
      state = NotificationState(items: list, loaded: true);
    } catch (_) {
      state = state.copyWith(loaded: true);
    }
  }

  Future<void> notify(
    String title,
    String message, {
    String type = 'info',
  }) async {
    final now = DateTime.now();
    final item = AppNotification(
      id: _uuid.v4(),
      title: title,
      message: message,
      type: type,
      isRead: false,
      createdAt: now,
    );
    state = state.copyWith(items: [item, ...state.items]);
    try {
      await _db.insertNotification(
        id: item.id,
        title: item.title,
        message: item.message,
        type: item.type,
        isRead: false,
        createdAt: now.toIso8601String(),
      );
    } catch (_) {}
  }

  Future<void> markRead(String id) async {
    state = state.copyWith(
      items: state.items
          .map((n) => n.id == id ? n.copyWith(isRead: true) : n)
          .toList(),
    );
    try {
      await _db.markNotificationRead(id);
    } catch (_) {}
  }

  Future<void> markAllRead() async {
    state = state.copyWith(
      items: state.items.map((n) => n.copyWith(isRead: true)).toList(),
    );
    try {
      await _db.markAllNotificationsRead();
    } catch (_) {}
  }

  Future<void> clearAll() async {
    state = state.copyWith(items: const []);
    try {
      await _db.clearNotifications();
    } catch (_) {}
  }
}

final notificationProvider =
    StateNotifierProvider<NotificationNotifier, NotificationState>(
  (ref) => NotificationNotifier(ref.watch(localDbProvider)),
);
