import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../models/models.dart';
import 'app_providers.dart';
import 'notification_provider.dart';

const String outdoorAreaChip = '🌿 Ngoài sân';
const String takeawayAreaChip = '🛍️ Mang về';

class TablesState {
  final bool loading;
  final List<DiningTable> tables;
  final String selectedArea;
  final int tick;

  const TablesState({
    this.loading = false,
    this.tables = const [],
    this.selectedArea = outdoorAreaChip,
    this.tick = 0,
  });

  List<DiningTable> get filteredTables {
    if (selectedArea == outdoorAreaChip ||
        selectedArea == outdoorAreaName ||
        selectedArea == 'Tất cả') {
      return tables;
    }
    return tables.where((t) => t.area == selectedArea).toList();
  }

  int get occupiedCount => tables.where((t) => t.isOccupied).length;

  int get totalProvisionalRevenue =>
      tables.where((t) => t.isOccupied).fold<int>(0, (s, t) => s + t.provisionalTotal);

  DiningTable? findById(String id) {
    for (final t in tables) {
      if (t.id == id) return t;
    }
    return null;
  }

  DiningTable? findByName(String name) {
    for (final t in tables) {
      if (t.name == name) return t;
    }
    return null;
  }

  TablesState copyWith({
    bool? loading,
    List<DiningTable>? tables,
    String? selectedArea,
    int? tick,
  }) =>
      TablesState(
        loading: loading ?? this.loading,
        tables: tables ?? this.tables,
        selectedArea: selectedArea ?? this.selectedArea,
        tick: tick ?? this.tick,
      );
}

class TablesNotifier extends StateNotifier<TablesState> {
  TablesNotifier(this._ref) : super(const TablesState()) {
    load();
  }

  final Ref _ref;
  static const _uuid = Uuid();

  int _revision = 0;
  bool _hasServerList = false;

  Future<void> load() async {
    final revision = ++_revision;
    state = state.copyWith(loading: true);
    final db = _ref.read(localDbProvider);

    if (!_ref.read(settingsProvider).standaloneMode) {
      try {
        final res = await _ref.read(apiClientProvider).get('/tables');
        if (!mounted || revision != _revision) return;
        final payload = res.data;
        if (payload is List || (payload is Map &&
            (payload['data'] is List || payload['items'] is List))) {
          final remote = unwrapList(payload)
              .map((e) => DiningTable.fromJson(asMap(e)))
              .where((t) => t.id.isNotEmpty)
              .toList();
          _hasServerList = true;
          state = state.copyWith(loading: false, tables: remote);
          if (remote.isNotEmpty) await db.upsertTables(remote);
          return;
        }
      } catch (_) {
        // A failed refresh must not replace live tables with older SQLite rows.
      }
      if (!mounted || revision != _revision) return;
      if (_hasServerList) {
        state = state.copyWith(loading: false);
        return;
      }
    } else {
      _hasServerList = false;
      await db.seedTablesIfEmpty();
    }
    final list = await db.getTables();
    if (!mounted || revision != _revision) return;
    state = state.copyWith(loading: false, tables: list);
  }

  void selectArea(String area) {
    state = state.copyWith(selectedArea: area);
  }

  /// Cập nhật thời gian ngồi thực tế cho các bàn đang phục vụ.
  void refreshTick() {
    state = state.copyWith(tick: state.tick + 1);
  }

  Future<void> _persistAndSync(DiningTable updated, {int? expectedDailyPercent}) async {
    DiningTable persisted = updated;

    // Khi đang ở chế độ Online (!standaloneMode), LUÔN gửi lên máy chủ trước
    // và báo lỗi thực tế nếu mất mạng (không âm thầm chỉ lưu vào SQLite).
    if (!_ref.read(settingsProvider).standaloneMode) {
      try {
        final res =
            await _ref.read(apiClientProvider).patch('/tables/${updated.id}', {
          'name': updated.name,
          'area': updated.area,
          'status': updated.status,
          'guestCount': updated.guestCount,
          if (expectedDailyPercent != null) 'expectedDailyPercent': expectedDailyPercent,
          if (expectedDailyPercent != null) 'expectedOrderId': updated.activeOrderId,
          'discount': updated.discount,
          'note': updated.note,
          'isTimedRoom': updated.isTimedRoom,
          'hourlyRate': updated.hourlyRate,
          'roundingMinutes': updated.roundingMinutes,
          'startedAt': updated.startedAt?.toIso8601String(),
          'items': updated.items.map((e) => e.toJson()).toList(),
          'customer': updated.customer?.toJson(),
        });
        final remoteMap = asMap(res.data);
        if (asStr(remoteMap['id']) != updated.id) {
          throw Exception('Máy chủ chưa xác nhận đúng bàn.');
        }
        persisted = DiningTable.fromJson(remoteMap);
      } catch (e) {
        throw Exception(apiErrorMessage(e));
      }
    }

    final db = _ref.read(localDbProvider);
    await db.upsertTable(persisted);
    final next = state.tables
        .map((t) => t.id == persisted.id ? persisted : t)
        .toList();
    state = state.copyWith(tables: next);
  }

  /// Tạo bàn Ngoài sân mới (Online: gửi máy chủ trước; Offline: lưu SQLite).
  Future<DiningTable> createTable({
    required String name,
    String area = outdoorAreaName,
  }) async {
    final now = DateTime.now();
    final effectiveArea =
        area.trim().isEmpty ? outdoorAreaName : area.trim();
    var newTable = DiningTable(
      id: 'tbl-${now.millisecondsSinceEpoch}',
      name: name.trim(),
      area: effectiveArea,
      status: 'EMPTY',
      isTimedRoom: false,
      hourlyRate: 0,
      roundingMinutes: 15,
      updatedAt: now,
    );

    if (!_ref.read(settingsProvider).standaloneMode) {
      try {
        final res = await _ref.read(apiClientProvider).post('/tables', {
          'id': newTable.id,
          'name': newTable.name,
          'area': newTable.area,
          'isTimedRoom': false,
          'hourlyRate': 0,
        });
        final remoteMap = asMap(res.data);
        if (remoteMap.isNotEmpty && asStr(remoteMap['id']) != null) {
          final parsed = DiningTable.fromJson(remoteMap);
          if (parsed.id.isNotEmpty) {
            newTable = parsed;
          }
        }
      } catch (e) {
        throw Exception(apiErrorMessage(e));
      }
    }

    final db = _ref.read(localDbProvider);
    await db.upsertTable(newTable);
    state = state.copyWith(tables: [...state.tables, newTable]);

    final staffName = _ref.read(authProvider).user?.name;
    await _ref.read(notificationProvider.notifier).notify(
          'Tạo bàn mới — ${newTable.name}',
          'Khu vực ${newTable.area}${staffName != null ? ' • $staffName' : ''}',
          type: 'order',
        );
    await SystemNotificationService.instance.showTableAlert(
      tableName: newTable.name,
      areaName: newTable.area,
      action: 'Tạo bàn mới',
      staffName: staffName,
    );
    return newTable;
  }

  /// Lưu giỏ hàng vào bàn (tự mở bàn nếu bàn đang trống).
  Future<DiningTable?> saveTableOrder({
    required String tableId,
    required List<TableOrderItem> items,
    int discount = 0,
    int? expectedDailyPercent,
    String note = '',
    Customer? customer,
    int? guestCount,
    bool sendToKitchen = false,
  }) async {
    final existing = state.findById(tableId);
    if (existing == null) return null;

    final wasEmpty = !existing.isOccupied;
    final now = DateTime.now();
    final finalItems = sendToKitchen
        ? items.map((e) => e.copyWith(sentToKitchen: true)).toList()
        : items;

    final hasContent = finalItems.isNotEmpty || existing.isTimedRoom;
    final updated = existing.copyWith(
      status: hasContent ? 'OCCUPIED' : 'EMPTY',
      guestCount: guestCount ?? (existing.guestCount > 0 ? existing.guestCount : 2),
      startedAt: existing.startedAt ?? now,
      clearStartedAt: !hasContent,
      items: finalItems,
      discount: discount,
      note: note,
      customer: customer,
      clearCustomer: customer == null,
      updatedAt: now,
    );

    await _persistAndSync(updated, expectedDailyPercent: expectedDailyPercent);
    final confirmed = state.findById(updated.id) ?? updated;
    unawaited(_notifySavedTable(confirmed, wasEmpty, sendToKitchen).catchError((Object _) {}));
    return confirmed;
  }

  Future<void> _notifySavedTable(DiningTable updated, bool wasEmpty, bool sendToKitchen) async {
    final staffName = _ref.read(authProvider).user?.name;
    await _ref.read(notificationProvider.notifier).notify(
          sendToKitchen
              ? 'Đã gửi bếp — ${updated.name}'
              : 'Đã lưu đơn bàn — ${updated.name}',
          '${updated.totalItemCount} món • Tạm tính ${updated.provisionalTotal} đ',
          type: 'order',
        );
    if (wasEmpty && updated.isOccupied) {
      await SystemNotificationService.instance.showTableAlert(
        tableName: updated.name,
        areaName: updated.area,
        action: 'Mở bàn',
        staffName: staffName,
      );
    } else if (updated.isOccupied) {
      await SystemNotificationService.instance.showOrderAlert(
        orderCode: updated.name,
        total: updated.provisionalTotal,
        tableName: updated.name,
        staffName: staffName,
      );
    }
  }

  /// Mở phòng VIP tính giờ ngay (kể cả chưa gọi món).
  Future<DiningTable?> openTimedRoom(String tableId, {int guestCount = 4}) async {
    final existing = state.findById(tableId);
    if (existing == null) return null;
    final now = DateTime.now();
    final updated = existing.copyWith(
      status: 'OCCUPIED',
      guestCount: guestCount,
      startedAt: existing.startedAt ?? now,
      updatedAt: now,
    );
    await _persistAndSync(updated);
    final staffName = _ref.read(authProvider).user?.name;
    await _ref.read(notificationProvider.notifier).notify(
          'Mở phòng tính giờ — ${updated.name}',
          'Bắt đầu tính giờ (${updated.hourlyRate}đ/giờ • làm tròn ${updated.roundingMinutes}p)',
          type: 'order',
        );
    await SystemNotificationService.instance.showTableAlert(
      tableName: updated.name,
      areaName: updated.area,
      action: 'Mở bàn',
      staffName: staffName,
    );
    return updated;
  }

  /// Đổi khối làm tròn phút (15 / 30 / 60 phút) cho phòng VIP.
  Future<void> updateTimedRounding(String tableId, int roundingMinutes) async {
    final existing = state.findById(tableId);
    if (existing == null) return;
    final updated = existing.copyWith(
      roundingMinutes: roundingMinutes,
      updatedAt: DateTime.now(),
    );
    await _persistAndSync(updated);
  }

  /// Gửi các món chưa chế biến xuống bếp.
  Future<List<TableOrderItem>> sendToKitchen(String tableId) async {
    final existing = state.findById(tableId);
    if (existing == null) return const [];
    final unsent = existing.items.where((e) => !e.sentToKitchen).toList();
    final toPrint = unsent.isNotEmpty ? unsent : existing.items;
    final updated = existing.copyWith(
      items: existing.items.map((e) => e.copyWith(sentToKitchen: true)).toList(),
      updatedAt: DateTime.now(),
    );
    await _persistAndSync(updated);
    await _ref.read(notificationProvider.notifier).notify(
          'Gửi bếp — ${existing.name}',
          'Đã gửi ${toPrint.fold<int>(0, (s, e) => s + e.qty)} phần món xuống bếp',
          type: 'order',
        );
    return toPrint;
  }

  /// Chuyển toàn bộ món & giờ ngồi sang bàn trống khác.
  Future<bool> transferTable(String fromTableId, String toTableId) async {
    if (fromTableId == toTableId) return false;
    final from = state.findById(fromTableId);
    final to = state.findById(toTableId);
    if (from == null || to == null || !from.isOccupied || to.isOccupied) {
      return false;
    }

    final now = DateTime.now();
    final updatedTo = to.copyWith(
      status: 'OCCUPIED',
      guestCount: from.guestCount,
      startedAt: from.startedAt ?? now,
      items: from.items,
      discount: from.discount,
      note: from.note,
      customer: from.customer,
      clearCustomer: from.customer == null,
      updatedAt: now,
    );
    final updatedFrom = from.copyWith(
      status: 'EMPTY',
      guestCount: 0,
      clearStartedAt: true,
      items: const [],
      discount: 0,
      note: '',
      clearCustomer: true,
      updatedAt: now,
    );

    await _persistAndSync(updatedTo);
    await _persistAndSync(updatedFrom);
    await _ref.read(notificationProvider.notifier).notify(
          'Chuyển bàn thành công',
          'Đã chuyển ${from.name} → ${to.name}',
          type: 'order',
        );
    return true;
  }

  /// Gộp bàn nguồn vào bàn đích.
  Future<bool> mergeTables(String sourceTableId, String targetTableId) async {
    if (sourceTableId == targetTableId) return false;
    final src = state.findById(sourceTableId);
    final dst = state.findById(targetTableId);
    if (src == null || dst == null || !src.isOccupied) return false;

    final now = DateTime.now();
    final mergedItems = [...dst.items];
    for (final sItem in src.items) {
      final idx = mergedItems.indexWhere(
        (m) =>
            m.product.id == sItem.product.id &&
            m.note == sItem.note &&
            m.modifiers.length == sItem.modifiers.length &&
            m.modifiers.every((mod) => sItem.modifiers.contains(mod)),
      );
      if (idx >= 0 && !sItem.isTimed) {
        mergedItems[idx] = mergedItems[idx].copyWith(
          qty: mergedItems[idx].qty + sItem.qty,
        );
      } else {
        mergedItems.add(sItem.copyWith(lineId: _uuid.v4()));
      }
    }

    final mergedNote = [dst.note, src.note]
        .where((s) => s.trim().isNotEmpty)
        .join(' | ');

    final updatedDst = dst.copyWith(
      status: 'OCCUPIED',
      guestCount: dst.guestCount + src.guestCount,
      startedAt: dst.startedAt ?? src.startedAt ?? now,
      items: mergedItems,
      discount: dst.discount + src.discount,
      note: mergedNote,
      customer: dst.customer ?? src.customer,
      updatedAt: now,
    );
    final updatedSrc = src.copyWith(
      status: 'EMPTY',
      guestCount: 0,
      clearStartedAt: true,
      items: const [],
      discount: 0,
      note: '',
      clearCustomer: true,
      updatedAt: now,
    );

    await _persistAndSync(updatedDst);
    await _persistAndSync(updatedSrc);
    await _ref.read(notificationProvider.notifier).notify(
          'Gộp bàn thành công',
          'Đã gộp ${src.name} vào ${dst.name}',
          type: 'order',
        );
    return true;
  }

  /// Tách các món đã chọn từ bàn nguồn sang bàn đích (hoặc trả về danh sách món đã tách để chia bill thanh toán).
  Future<List<TableOrderItem>> splitTable({
    required String sourceTableId,
    String? targetTableId,
    required Map<String, int> splitQuantities,
  }) async {
    final src = state.findById(sourceTableId);
    if (src == null || !src.isOccupied) return const [];

    final remaining = <TableOrderItem>[];
    final moved = <TableOrderItem>[];

    for (final item in src.items) {
      final moveQty =
          (splitQuantities[item.lineId] ?? 0).clamp(0, item.qty).toInt();
      if (moveQty > 0) {
        moved.add(item.copyWith(lineId: _uuid.v4(), qty: moveQty));
      }
      final leftQty = item.qty - moveQty;
      if (leftQty > 0) {
        remaining.add(item.copyWith(qty: leftQty));
      }
    }

    if (moved.isEmpty) return const [];
    final now = DateTime.now();

    final srcStillOccupied = remaining.isNotEmpty || src.isTimedRoom;
    final updatedSrc = src.copyWith(
      status: srcStillOccupied ? 'OCCUPIED' : 'EMPTY',
      guestCount: srcStillOccupied ? src.guestCount : 0,
      clearStartedAt: !srcStillOccupied,
      items: remaining,
      discount: srcStillOccupied ? src.discount : 0,
      note: srcStillOccupied ? src.note : '',
      clearCustomer: !srcStillOccupied,
      updatedAt: now,
    );
    await _persistAndSync(updatedSrc);

    if (targetTableId != null) {
      final dst = state.findById(targetTableId);
      if (dst != null) {
        final updatedDst = dst.copyWith(
          status: 'OCCUPIED',
          guestCount: dst.guestCount > 0 ? dst.guestCount : 2,
          startedAt: dst.startedAt ?? now,
          items: [...dst.items, ...moved],
          updatedAt: now,
        );
        await _persistAndSync(updatedDst);
        await _ref.read(notificationProvider.notifier).notify(
              'Tách bàn thành công',
              'Đã tách ${moved.fold<int>(0, (s, e) => s + e.qty)} món từ ${src.name} sang ${dst.name}',
              type: 'order',
            );
      }
    }
    return moved;
  }

  /// Trả bàn về trạng thái trống sau khi thanh toán.
  Future<void> clearTable(String tableId) async {
    final existing = state.findById(tableId);
    if (existing == null) return;
    final cleared = existing.copyWith(
      status: 'EMPTY',
      guestCount: 0,
      clearStartedAt: true,
      items: const [],
      discount: 0,
      note: '',
      clearCustomer: true,
      updatedAt: DateTime.now(),
    );
    await _persistAndSync(cleared);
  }
}

final tablesProvider = StateNotifierProvider<TablesNotifier, TablesState>(
  (ref) => TablesNotifier(ref),
);
