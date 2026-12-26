import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import 'dart:convert';
import '../core/settings.dart';
import 'app_providers.dart';

class AppNotification {
  final String id;
  final String title;
  final String message;
  final String? receipt;
  final String type; // order | payment | product | customer | info
  final bool isRead;
  final DateTime createdAt;

  const AppNotification({
    required this.id,
    required this.title,
    required this.message,
    this.receipt,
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
        receipt: receipt,
        type: type ?? this.type,
        isRead: isRead ?? this.isRead,
        createdAt: createdAt,
      );

  factory AppNotification.fromMap(Map<String, dynamic> m) => AppNotification(
        id: m['id'] as String? ?? '',
        receipt: m['receipt'] as String?,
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
  NotificationNotifier(this.ref, this.key, this.local) : super(const NotificationState()) {
    load();
  }

  final Ref ref;
  final String key;
  final bool local;
  final _hidden = <String>{};
  static const _uuid = Uuid();

  Future<void> load() async {
    if (state.loaded) return;
    try {
      if (local) {
        final rows = await ref.read(localDbProvider).getNotifications();
        if (mounted) state = NotificationState(items:rows.map(AppNotification.fromMap).toList(), loaded:true);
        return;
      }
      final saved = jsonDecode(ref.read(sharedPrefsProvider).getString(key) ?? '{}') as Map;
      _hidden.addAll((saved['hidden'] as List? ?? []).cast<String>());
      final rows = (saved['items'] as List? ?? []).cast<Map<String,dynamic>>();
      state = NotificationState(items:rows.map(AppNotification.fromMap).toList(),loaded:true);
    } catch (_) {
      if (mounted) state = state.copyWith(loaded:true);
    }
  }

  Future<void> _save() async {
    if (local || !mounted) return;
    try {
      await ref.read(sharedPrefsProvider).setString(key,jsonEncode({
        'hidden':_hidden.toList(),
        'items':state.items.map((n)=>{
          'id':n.id,'title':n.title,'message':n.message,'type':n.type,
          'isRead':n.isRead?1:0,'createdAt':n.createdAt.toIso8601String(),'receipt':n.receipt,
        }).toList(),
      }));
    } catch (_) {}
  }

  Future<void> notify(String title, String message, {
    String type='info', String? id, DateTime? createdAt, bool isRead=false, String? receipt,
  }) async {
    // Only the server event has a stable payment ID and the original receipt.
    if (!local && type=='payment' && id==null) return;
    final item = {'id':id??_uuid.v4(),'title':title,'message':message,'type':type,
      'isRead':isRead,'createdAt':(createdAt??DateTime.now()).toIso8601String(),'receipt':receipt};
    await hydrateFromServer([item]);
    if (local && mounted) {
      try {
        await ref.read(localDbProvider).insertNotification(id:item['id'] as String,title:title,
          message:message,type:type,isRead:isRead,createdAt:item['createdAt'] as String);
      } catch (_) {}
    }
  }

  Future<void> hydrateFromServer(List<dynamic> rawList, [List<dynamic> hiddenIds=const []]) async {
    if (!mounted) return;
    _hide(hiddenIds.whereType<String>());
    final map = {for (final n in state.items) if (!_hidden.contains(n.id)) n.id:n};
    for (final m in rawList.whereType<Map>()) {
      final id = m['id']?.toString() ?? '';
      if (id.isEmpty || _hidden.contains(id)) continue;
      final previous = map[id];
      final type = (m['type'] ?? 'info').toString().toLowerCase();
      map[id] = AppNotification(
        id:id,title:(m['title']??'Thông báo').toString(),message:(m['message']??m['body']??'').toString(),
        receipt:m['receipt']?.toString() ?? previous?.receipt,
        type:type.contains('payment') || type.contains('vietqr') ? 'payment' : type.startsWith('order') ? 'order' : type,
        isRead:previous?.isRead==true || m['isRead']==true || m['isRead']==1 || m['read']==true,
        createdAt:DateTime.tryParse((m['createdAt']??m['at']??'').toString()) ?? DateTime.now(),
      );
    }
    final merged = map.values.toList()..sort((a,b)=>b.createdAt.compareTo(a.createdAt));
    state = NotificationState(items:merged.take(120).toList(),loaded:true);
    await _save();
  }

  void _hide(Iterable<String> ids) {
    _hidden.addAll(ids);
    while (_hidden.length>500) { _hidden.remove(_hidden.first); }
  }

  Future<bool> _change(String action,[String? id]) async {
    final ids = state.items.where((n)=>id!=null?n.id==id:action=='clear'||!n.isRead).map((n)=>n.id).toList();
    if (ids.isEmpty) return true;
    if (action=='clear') {
      _hide(ids);
      state=state.copyWith(items:const []);
    } else {
      state=state.copyWith(items:state.items.map((n)=>ids.contains(n.id)?n.copyWith(isRead:true):n).toList());
    }
    try {
      if (local) {
        final db=ref.read(localDbProvider);
        if (action=='clear') { await db.clearNotifications(); }
        else if (id==null) { await db.markAllNotificationsRead(); }
        else { await db.markNotificationRead(id); }
      } else {
        await _save();
        if (!mounted) return false;
        await ref.read(apiClientProvider).post('/notifications/state',{'action':action,'ids':ids});
      }
      return true;
    } catch (_) { return false; }
  }

  Future<bool> markRead(String id)=>_change('read',id);
  Future<bool> markAllRead()=>_change('read');
  Future<bool> clearAll()=>_change('clear');
}

final notificationProvider = StateNotifierProvider<NotificationNotifier,NotificationState>((ref) {
  final user = ref.watch(authProvider.select((s)=>s.user?.id));
  final store = ref.watch(selectedStoreIdProvider);
  final server = ref.watch(settingsProvider.select((s)=>s.serverUrl));
  final local = ref.watch(settingsProvider.select((s)=>s.standaloneMode));
  return NotificationNotifier(ref,'pos.inbox:${jsonEncode([server,user,store])}',local);
});
