import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/app_updater_service.dart';
import '../core/bank_notification_bridge.dart';
import '../core/cloud_mirror_service.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';
import '../providers/live_money_provider.dart';
import '../providers/notification_provider.dart';
import '../providers/pos_provider.dart';
import '../providers/tables_provider.dart';
import '../widgets/notification_sheet.dart';
import '../widgets/update_dialog.dart';
import 'dashboard_screen.dart';
import 'einvoice_screen.dart';
import 'finance_payroll_screen.dart';
import 'orders_screen.dart';
import 'pos_screen.dart';
import 'products_screen.dart';
import 'reports_screen.dart';
import 'settings_screen.dart';
import 'shifts_screen.dart';
import 'staff_screen.dart';
import 'tables_screen.dart';

class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});

  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _NavItem {
  final String title;
  final String label;
  final IconData icon;
  final IconData selectedIcon;
  final Widget screen;

  const _NavItem({
    required this.title,
    required this.label,
    required this.icon,
    required this.selectedIcon,
    required this.screen,
  });
}

class _HomeShellState extends ConsumerState<HomeShell> with WidgetsBindingObserver {
  static bool _updateCheckedThisSession = false;

  StreamSubscription<Map<String, dynamic>>? _paymentSub;
  StreamSubscription<Map<String, dynamic>>? _orderCreatedSub;
  StreamSubscription<Map<String, dynamic>>? _tableCreatedSub;
  StreamSubscription<Map<String, dynamic>>? _moneySyncSub;
  StreamSubscription<Map<String, dynamic>>? _notificationPushSub;
  StreamSubscription<Map<String, dynamic>>? _dataChangedSub;
  StreamSubscription<Map<String, dynamic>>? _devicesOnlineSub;
  StreamSubscription<Map<String, dynamic>>? _userPermissionsSub;
  StreamSubscription<bool>? _socketConnSub;
  Timer? _keepAliveTimer;
  Timer? _dataChangedDebounce;
  Timer? _cloudMirrorDebounce;
  bool _socketConnected = false;
  int _onlineDevices = 0;
  final Set<String> _seenPushIds = <String>{};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    Future<void>.delayed(const Duration(seconds: 3), _checkAutoUpdateOnce);
    Future<void>.delayed(
      const Duration(milliseconds: 900),
      _runOwnerCloudMirrorSync,
    );
    Future.microtask(() {
      ref.read(liveMoneyProvider.notifier).refresh();
      ref.read(takeawayOrdersProvider.notifier).load();
      unawaited(_syncDefaultBankAccountFromServer());
    });
    final socket = ref.read(socketServiceProvider);
    _socketConnected = socket.isConnected;
    _onlineDevices = socket.lastOnlineDevicesCount;

    _socketConnSub = socket.connectionStatusStream.listen((connected) {
      if (mounted) {
        setState(() {
          _socketConnected = connected;
          if (!connected) _onlineDevices = 0;
        });
      }
      if (connected) {
        ref.invalidate(dailyOfferProvider);
        _reloadAllSyncedProviders();
        unawaited(_syncDefaultBankAccountFromServer());
        unawaited(_syncNativeBankNotificationBridge());
        _scheduleCloudMirrorSync(const Duration(seconds: 2));
      }
    });

    _devicesOnlineSub = socket.devicesOnlineStream.listen((payload) {
      final rawDevices = payload['devices'];
      final count = rawDevices is List
          ? rawDevices.length
          : asInt(
              payload['count'] ?? payload['onlineCount'] ?? payload['total'],
            );
      if (mounted) {
        setState(() => _onlineDevices = count);
      }
    });

    _dataChangedSub = socket.dataChangedStream.listen((payload) {
      if (payload['resource']=='notifications') {
        unawaited(ref.read(liveMoneyProvider.notifier).refresh());
        return;
      }
      if (payload['resource']=='bank-accounts' || payload['resource']=='all') {
        unawaited(_syncDefaultBankAccountFromServer());
      }
      _scheduleRefresh(full: true);
      _scheduleCloudMirrorSync(const Duration(seconds: 3));
    });

    _userPermissionsSub =
        socket.userPermissionsUpdatedStream.listen((payload) async {
      if (payload['revoked']==true) {
        await ref.read(authProvider.notifier).forceLogout();
        return;
      }
      final currentUser = ref.read(authProvider).user;
      if (currentUser == null) return;

      final targetUserId = asStr(payload['userId'] ?? payload['id'])?.trim();
      final targetPhone = asStr(payload['phone'])?.trim();
      final curPhone = (currentUser.phone ?? '').trim();

      final hasTargetId = targetUserId != null && targetUserId.isNotEmpty;
      final hasTargetPhone = targetPhone != null && targetPhone.isNotEmpty;
      if (hasTargetId || hasTargetPhone) {
        final idMatches = hasTargetId && targetUserId == currentUser.id;
        final phoneMatches = hasTargetPhone &&
            curPhone.isNotEmpty &&
            targetPhone == curPhone;
        if (!idMatches && !phoneMatches) return;
      }

      final isDeleted = payload['deleted'] == true;
      final isLocked =
          payload['active'] == false || payload['isActive'] == false;
      if (isDeleted || isLocked) {
        await SystemNotificationService.instance.showNotification(
          title: 'Quán Thịt',
          body: 'Tài khoản đã bị Chủ sở hữu khóa/xóa',
        );
        await ref.read(authProvider.notifier).logout();
        return;
      }

      final prevRole = currentUser.role;
      await ref.read(authProvider.notifier).refreshProfile();
      final nextRole = ref.read(authProvider).user?.role;
      if (mounted && nextRole != null && nextRole != prevRole) {
        await SystemNotificationService.instance.showNotification(
          title: 'Quán Thịt',
          body: 'Quyền hạn tài khoản vừa được Chủ sở hữu cập nhật',
        );
      }
    });

    _keepAliveTimer = Timer.periodic(const Duration(minutes: 4), (_) {
      if (!mounted) return;
      if (ref.read(settingsProvider).standaloneMode) return;
      unawaited(_pingKeepAlive());
    });

    _moneySyncSub = socket.moneySyncStream.listen((payload) {
      ref.read(liveMoneyProvider.notifier).applyRealtimePayload(payload);
    });

    _notificationPushSub = socket.notificationPushStream.listen((payload) async {
      final pushId = asStr(payload['id'])?.trim() ?? '';
      if (pushId.isNotEmpty) {
        if (_seenPushIds.contains(pushId)) return;
        _seenPushIds.add(pushId);
        if (_seenPushIds.length > 100) {
          _seenPushIds.remove(_seenPushIds.first);
        }
      }

      final type = (asStr(payload['type']) ?? 'info').toLowerCase();
      final title = asStr(payload['title'])?.trim().isNotEmpty == true
          ? asStr(payload['title'])!.trim()
          : 'Thông báo Quan Thit';
      final message = asStr(payload['message']) ??
          asStr(payload['body']) ??
          'Có cập nhật mới từ cửa hàng';
      final amount = asInt(payload['amount']);
      if (['payment', 'payment_received', 'vietqr_confirmed'].contains(type) && amount <= 0) {
        _scheduleRefresh();
        return;
      }
      final orderCode = asStr(payload['orderCode']) ?? asStr(payload['code']) ?? '';
      final tableName = asStr(payload['tableName']);
      final speechText = asStr(payload['speechText'])?.trim() ?? '';
      final settings = ref.read(settingsProvider);

      await ref.read(notificationProvider.notifier).notify(
            title,
            message,
            type: type,
            id: pushId.isEmpty ? null : pushId,
            receipt: asStr(payload['receipt']),
            createdAt: DateTime.tryParse(asStr(payload['createdAt']) ?? ''),
          );

      if (type == 'payment' || type == 'payment_received' || type == 'vietqr_confirmed') {
        final rawAcct = asStr(payload['bankAccountNo'])?.trim() ?? '';
        final rawBank = asStr(payload['bankName'])?.trim() ?? '';
        final rawMethod = asStr(payload['method'])?.trim() ?? '';
        await SystemNotificationService.instance.showPaymentAlert(
          amount: amount,
          orderCode: orderCode,
          tableName: tableName,
          method: rawBank.isNotEmpty
              ? rawBank
              : (rawMethod.isNotEmpty ? rawMethod : settings.bankName),
          accountNo: rawAcct.isNotEmpty ? rawAcct : settings.accountNo,
          deduplicate: true,
        );
      } else if (type == 'order' || type == 'order_created' || type == 'takeaway_created') {
        await SystemNotificationService.instance.showOrderAlert(
          orderCode: orderCode,
          total: amount,
          tableName: tableName,
          staffName: asStr(payload['actorName']),
        );
      } else {
        await SystemNotificationService.instance.showNotification(
          title: title,
          body: message,
          dedupKey: pushId.isNotEmpty ? 'push:$pushId' : null,
        );
      }

      if (settings.speakerEnabled) {
        if (speechText.isNotEmpty) {
          await ref.read(ttsServiceProvider).speak(speechText);
        } else if ((type == 'payment' || type == 'payment_received' || type == 'vietqr_confirmed') && amount > 0) {
          await ref.read(ttsServiceProvider).speakAmount(amount);
        }
      }

      if (type == 'order' || type == 'order_created' || type == 'takeaway_created' || type == 'payment' || type == 'payment_received' || type == 'vietqr_confirmed') {
        _scheduleRefresh();
      }
    });

    _paymentSub = socket.onPaymentReceived.listen((payload) async {
      final settings = ref.read(settingsProvider);
      final speakerOn = settings.speakerEnabled;
      final amount = asInt(payload['amount']);
      _scheduleRefresh();
      if (amount <= 0) return;
      final code = asStr(payload['orderCode']) ?? '';
      final tableName = asStr(payload['tableName']);
      final rawAcct = asStr(payload['bankAccountNo'])?.trim() ?? '';
      final rawBank = asStr(payload['bankName'])?.trim() ?? '';
      final accountNo = rawAcct.isNotEmpty ? rawAcct : settings.accountNo;
      final bankName = rawBank.isNotEmpty ? rawBank : settings.bankName;
      if (speakerOn && amount > 0) {
        await ref.read(ttsServiceProvider).speakPayment(payload);
      }
      await ref.read(notificationProvider.notifier).notify(
            'Ting! Nhận thanh toán ${fmtMoney(amount)}',
            '${tableName ?? 'Đơn hàng'}${code.isNotEmpty ? ' • Đơn #$code' : ''}',
            type: 'payment',
          );
      await SystemNotificationService.instance.showPaymentAlert(
        amount: amount,
        orderCode: code,
        tableName: tableName,
        method: bankName,
        accountNo: accountNo,
        deduplicate: true,
      );
    });

    _orderCreatedSub = socket.orderCreatedStream.listen((payload) async {
      final code = asStr(payload['orderCode']) ?? asStr(payload['code']) ?? '';
      final tableName = asStr(payload['tableName']) ?? 'Mang về';
      final staffName = asStr(payload['staffName']) ??
          asStr(payload['cashierName']) ??
          asStr(payload['createdByName']) ??
          'Nhân viên';
      final total = asInt(payload['total'] ?? payload['amount']);
      final codeLabel = code.isNotEmpty ? ' #$code' : '';
      final title = 'Đơn hàng mới$codeLabel ($tableName)';
      final msg =
          '$staffName vừa tạo đơn$codeLabel ($tableName)${total > 0 ? ' • ${fmtMoney(total)}' : ''}';

      await ref.read(notificationProvider.notifier).notify(
            title,
            msg,
            type: 'order',
          );
      await SystemNotificationService.instance.showOrderAlert(
        orderCode: code,
        total: total,
        tableName: tableName,
        staffName: staffName,
      );

      final speakerOn = ref.read(settingsProvider).speakerEnabled;
      if (speakerOn) {
        final speech = total > 0
            ? '$staffName vừa tạo đơn $tableName, tổng ${numberToVietnameseWords(total)} đồng'
            : '$staffName vừa tạo đơn $tableName';
        await ref.read(ttsServiceProvider).speak(speech);
      }

      _scheduleRefresh();
    });

    _tableCreatedSub = socket.tableCreatedStream.listen((payload) async {
      final tableName = asStr(payload['tableName']) ??
          asStr(payload['name']) ??
          'Bàn mới';
      final areaName = asStr(payload['areaName']) ??
          asStr(payload['area']) ??
          'Ngoài sân';
      final action = asStr(payload['action']) ?? 'Tạo bàn mới';
      final staffName = asStr(payload['staffName']) ??
          asStr(payload['createdByName']);
      final msg =
          '$action $tableName • Khu vực $areaName${staffName != null ? ' • NV $staffName' : ''}';

      await ref.read(notificationProvider.notifier).notify(
            'Cập nhật sơ đồ bàn',
            msg,
            type: 'order',
          );
      await SystemNotificationService.instance.showTableAlert(
        tableName: tableName,
        areaName: areaName,
        action: action,
        staffName: staffName,
      );
    });
  }

  Future<void> _checkAutoUpdateOnce() async {
    if (_updateCheckedThisSession || !mounted) return;
    _updateCheckedThisSession = true;
    try {
      // 1) Ưu tiên kiểm tra tệp APK đã được Android tải ngầm hoàn tất khi tắt màn hình
      final preDownloaded =
          await AppUpdaterService.instance.getPreDownloadedUpdate();
      if (preDownloaded != null && mounted) {
        final current =
            await AppUpdaterService.instance.getCurrentVersionInfo();
        if (preDownloaded.buildNumber > current.buildNumber && mounted) {
          final readyResult = AppUpdateCheckResult(
            currentVersion: current.version,
            currentBuildNumber: current.buildNumber,
            remote: AppUpdateInfo(
              version: preDownloaded.version,
              buildNumber: preDownloaded.buildNumber,
              apkUrl: '',
              notes: preDownloaded.notes,
              publishedAt: '',
            ),
          );
          await showUpdateDialog(
            context,
            readyResult,
            preDownloadedApkPath: preDownloaded.path,
          );
          return;
        }
      }

      // 2) Nếu chưa có tệp tải sẵn, kiểm tra version.json trực tuyến
      final result = await AppUpdaterService.instance.checkForUpdate();
      if (!mounted || !result.hasUpdate || result.remote == null) return;
      final remote = result.remote!;
      await SystemNotificationService.instance.showNotification(
        title: 'Quan Thit có bản cập nhật mới v${remote.version}',
        body: remote.notes.isNotEmpty
            ? remote.notes
            : 'Phiên bản v${remote.version} (Build ${remote.buildNumber}) đã sẵn sàng để cập nhật ngay.',
      );
      if (!mounted) return;
      await showUpdateDialog(context, result);
    } catch (_) {
      // Kiểm tra cập nhật âm thầm: bỏ qua nếu đang offline hoặc chưa có bản phát hành
    }
  }

  Future<void> _syncDefaultBankAccountFromServer() async {
    if (!mounted) return;
    final settings = ref.read(settingsProvider);
    if (settings.standaloneMode) return;
    try {
      final res = await ref.read(apiClientProvider).get(
        '/bank-accounts',
        query: {'limit': 20},
      );
      final list = unwrapList(res.data)
          .map((e) => asMap(e))
          .where((m) => m['active'] != false)
          .toList();
      if (list.isEmpty) return;
      final picked = list.firstWhere(
        (m) => m['isDefault'] == true,
        orElse: () => list.first,
      );
      final bin = (asStr(picked['bankBin']) ?? '').trim();
      final bankName = (asStr(picked['bankName']) ?? '').trim();
      final accountNo = (asStr(picked['accountNo']) ?? '').trim();
      final accountName = (asStr(picked['accountName']) ?? '').trim();
      if (accountNo.isEmpty) return;
      if (bin != settings.bankBin ||
          bankName != settings.bankName ||
          accountNo != settings.accountNo ||
          accountName != settings.accountName) {
        await ref.read(settingsProvider.notifier).update(
          settings.copyWith(
            bankBin: bin.isNotEmpty ? bin : settings.bankBin,
            bankName: bankName.isNotEmpty ? bankName : settings.bankName,
            accountNo: accountNo,
            accountName: accountName.isNotEmpty ? accountName : settings.accountName,
          ),
        );
      }
    } catch (_) {
      // Giữ cấu hình hiện tại nếu tạm mất mạng
    }
  }

  void _scheduleCloudMirrorSync(Duration delay) {
    final settings = ref.read(settingsProvider);
    final user = ref.read(authProvider).user;
    if (settings.standaloneMode || user == null || !user.isManagerOrOwner) return;
    _cloudMirrorDebounce?.cancel();
    _cloudMirrorDebounce = Timer(delay, () {
      if (!mounted) return;
      unawaited(_runOwnerCloudMirrorSync());
    });
  }

  Future<void> _runOwnerCloudMirrorSync() async {
    if (!mounted) return;
    final settings = ref.read(settingsProvider);
    final user = ref.read(authProvider).user;
    if (settings.standaloneMode || user == null || !user.isManagerOrOwner) return;

    final result = await ref
        .read(cloudMirrorProvider.notifier)
        .syncOrAutoRestore(manual: false);
    if (!mounted) return;
    if (result.action == CloudMirrorAction.restored) {
      _reloadAllSyncedProviders();
      unawaited(ref.read(syncProvider.notifier).refreshPendingCount());
      unawaited(SystemNotificationService.instance.showNotification(
        title: 'Quán Thịt',
        body: 'Đã tự động khôi phục dữ liệu cũ sau khi cập nhật.',
      ));
    }
  }

  bool _needsFullRefresh = false;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) _scheduleRefresh();
  }

  // Coalesce payment, notification and data.changed events without delaying
  // updates indefinitely when the kitchen is busy.
  void _scheduleRefresh({bool full = false}) {
    if (!mounted) return;
    _needsFullRefresh = _needsFullRefresh || full;
    if (_dataChangedDebounce?.isActive == true) return;
    _dataChangedDebounce = Timer(const Duration(milliseconds: 100), () {
      if (!mounted) return;
      if (_needsFullRefresh) {
        _needsFullRefresh = false;
        _reloadAllSyncedProviders();
      } else {
        unawaited(ref.read(tablesProvider.notifier).load());
        unawaited(ref.read(takeawayOrdersProvider.notifier).load());
        unawaited(ref.read(liveMoneyProvider.notifier).refresh());
      }
    });
  }

  void _reloadAllSyncedProviders() {
    unawaited(ref.read(productsProvider.notifier).load());
    unawaited(ref.read(tablesProvider.notifier).load());
    unawaited(ref.read(takeawayOrdersProvider.notifier).load());
    unawaited(ref.read(customersProvider.notifier).load());
    unawaited(ref.read(liveMoneyProvider.notifier).refresh());
    unawaited(ref.read(notificationProvider.notifier).load());
    unawaited(ref.read(einvoiceProvider.notifier).loadRecords());
  }

  Future<void> _pingKeepAlive() async {
    try {
      final api = ref.read(apiClientProvider);
      await api.dio.get('/ping');
    } catch (_) {
      // Giữ ấm Render âm thầm khi đang online
    }
  }

  Future<void> _showSwitchToOnlineDialog() async {
    final goOnline = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Row(
          children: [
            Icon(Icons.cloud_sync_rounded, color: Colors.green),
            SizedBox(width: 8),
            Expanded(
              child: Text(
                'Chuyển sang đồng bộ Online',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
              ),
            ),
          ],
        ),
        content: const Text(
          'Thiết bị đang chạy ở chế độ Offline (chỉ lưu riêng máy này, không đồng bộ với các điện thoại khác).\n\n'
          'Chuyển sang đăng nhập Online trên máy chủ chung:\n'
          '$defaultCloudUrl\n\n'
          'Tất cả máy dùng SĐT + Mật khẩu sẽ tự động đồng bộ tức thời!',
          style: TextStyle(fontSize: 13.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Để sau'),
          ),
          FilledButton.icon(
            onPressed: () => Navigator.of(ctx).pop(true),
            icon: const Icon(Icons.login_rounded, size: 18),
            label: const Text('Đăng nhập Online'),
          ),
        ],
      ),
    );
    if (goOnline != true) return;
    final cur = ref.read(settingsProvider);
    await ref.read(settingsProvider.notifier).update(
          cur.copyWith(
            mode: DeployMode.cloud,
            cloudUrl: defaultCloudUrl,
            standaloneMode: false,
            clearStandaloneUserId: true,
          ),
        );
    await ref.read(authProvider.notifier).logout();
  }

  Widget _buildSyncStatusBadge(AppSettings settings) {
    if (settings.standaloneMode) {
      return GestureDetector(
        onTap: _showSwitchToOnlineDialog,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
          decoration: BoxDecoration(
            color: Colors.orange.shade100,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: Colors.orange.shade300),
          ),
          child: Text(
            '🟠 Offline (chỉ máy này)',
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w700,
              color: Colors.orange.shade900,
            ),
          ),
        ),
      );
    }

    if (_socketConnected) {
      final count = _onlineDevices > 0 ? _onlineDevices : 1;
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
        decoration: BoxDecoration(
          color: Colors.green.shade100,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: Colors.green.shade300),
        ),
        child: Text(
          '🟢 Đồng bộ • $count máy',
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 10,
            fontWeight: FontWeight.w700,
            color: Colors.green.shade900,
          ),
        ),
      );
    }

    return GestureDetector(
      onTap: () {
        final access = ref.read(tokenStoreProvider).access;
        if (access != null) {
          ref.read(socketServiceProvider).connect(
                serverUrl: settings.serverUrl,
                accessToken: access,
                storeId: ref.read(selectedStoreIdProvider),
              );
        }
        _reloadAllSyncedProviders();
      },
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
        decoration: BoxDecoration(
          color: Colors.amber.shade100,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: Colors.amber.shade400),
        ),
        child: Text(
          '🟡 Đang kết nối...',
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 10,
            fontWeight: FontWeight.w700,
            color: Colors.amber.shade900,
          ),
        ),
      ),
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _keepAliveTimer?.cancel();
    _dataChangedDebounce?.cancel();
    _cloudMirrorDebounce?.cancel();
    _paymentSub?.cancel();
    _orderCreatedSub?.cancel();
    _tableCreatedSub?.cancel();
    _moneySyncSub?.cancel();
    _notificationPushSub?.cancel();
    _dataChangedSub?.cancel();
    _devicesOnlineSub?.cancel();
    _userPermissionsSub?.cancel();
    _socketConnSub?.cancel();
    super.dispose();
  }

  void _openExtraScreen(Widget screen, {bool closeDrawer = true}) {
    if (closeDrawer) Navigator.of(context).pop();
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
  }

  Widget _buildRoleBadge(
      BuildContext context, bool isManagerOrOwner, String label) {
    final bg = isManagerOrOwner
        ? const Color(0xFFFFE5DF)
        : Colors.teal.shade100;
    final fg = isManagerOrOwner
        ? const Color(0xFFB7240E)
        : Colors.teal.shade900;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w700,
          color: fg,
        ),
      ),
    );
  }

  String _lastSyncedBridgeKey = '';

  Future<void> _syncNativeBankNotificationBridge() async {
    if (!BankNotificationBridge.instance.isSupported) return;
    final settings = ref.read(settingsProvider);
    final user = ref.read(authProvider).user;
    final token = ref.read(tokenStoreProvider).access;
    final isOwnerOrMgr = user?.isManagerOrOwner ?? false;
    final apiBase =
        '${settings.serverUrl.trim().replaceAll(RegExp(r'/+$'), '')}/api/v1';
    final key = '$apiBase|${token ?? ''}|$isOwnerOrMgr|${settings.standaloneMode}';
    if (key == _lastSyncedBridgeKey) return;
    _lastSyncedBridgeKey = key;
    await BankNotificationBridge.instance.syncConfig(
      apiBaseUrl: apiBase,
      accessToken: token,
      isOwnerOrManager: isOwnerOrMgr,
      enabled: !settings.standaloneMode,
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final currentStore = ref.watch(currentStoreProvider);
    final sync = ref.watch(syncProvider);
    final settings = ref.watch(settingsProvider);
    final notif = ref.watch(notificationProvider);
    final tables = ref.watch(tablesProvider);
    final tabIndex = ref.watch(homeTabIndexProvider);

    final user = auth.user;
    final isManagerOrOwner = user?.isManagerOrOwner ?? false;
    final roleBadgeText = user?.roleBadgeLabel ?? 'Nhân viên';

    // Tự động đồng bộ cấu hình & JWT của Chủ quán xuống dịch vụ đọc thông báo MB Bank gốc trên Android
    unawaited(_syncNativeBankNotificationBridge());

    final navItems = <_NavItem>[
      const _NavItem(
        title: 'Quán Thịt',
        label: 'Tổng quan',
        icon: Icons.dashboard_outlined,
        selectedIcon: Icons.dashboard_rounded,
        screen: DashboardScreen(),
      ),
      const _NavItem(
        title: 'Sơ đồ bàn',
        label: 'Sơ đồ bàn',
        icon: Icons.table_restaurant_outlined,
        selectedIcon: Icons.table_restaurant_rounded,
        screen: TablesScreen(),
      ),
      const _NavItem(
        title: 'Gọi món',
        label: 'Gọi món',
        icon: Icons.point_of_sale_outlined,
        selectedIcon: Icons.point_of_sale_rounded,
        screen: PosScreen(),
      ),
      const _NavItem(
        title: 'Đơn hàng',
        label: 'Đơn hàng',
        icon: Icons.receipt_long_outlined,
        selectedIcon: Icons.receipt_long_rounded,
        screen: OrdersScreen(),
      ),
      _NavItem(
        title: 'Quản lý',
        label: 'Thêm',
        icon: Icons.grid_view_outlined,
        selectedIcon: Icons.grid_view_rounded,
        screen: _MoreMenuTab(isManagerOrOwner: isManagerOrOwner),
      ),
    ];

    final safeIndex = tabIndex < navItems.length ? tabIndex : 0;

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 4,
        title: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              padding: const EdgeInsets.all(2),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(9),
                border: Border.all(
                  color: Theme.of(context).colorScheme.primary.withOpacity(0.25),
                ),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(7),
                child: Image.asset(
                  'assets/images/logo.jpg',
                  fit: BoxFit.contain,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          navItems[safeIndex].title,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      _buildRoleBadge(context, isManagerOrOwner, roleBadgeText),
                    ],
                  ),
                  const SizedBox(height: 2),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: _buildSyncStatusBadge(settings),
                      ),
                      if (currentStore != null && auth.stores.length > 1) ...[
                        const SizedBox(width: 6),
                        GestureDetector(
                          onTap: () => _showStoreSwitcher(context),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                currentStore.name,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                              const Icon(Icons.arrow_drop_down, size: 16),
                            ],
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          // Chuông thông báo + badge số chưa đọc
          IconButton(
            tooltip: notif.unreadCount > 0
                ? 'Thông báo (${notif.unreadCount} chưa đọc)'
                : 'Thông báo',
            onPressed: () => NotificationSheet.show(context),
            icon: Badge(
              isLabelVisible: notif.unreadCount > 0,
              backgroundColor: Colors.red.shade600,
              label: Text(
                notif.unreadCount > 99 ? '99+' : '${notif.unreadCount}',
              ),
              child: const Icon(Icons.notifications_outlined),
            ),
          ),
          // Trạng thái đồng bộ
          IconButton(
            tooltip: sync.isOnline
                ? 'Đang trực tuyến (Nhấn để đồng bộ)'
                : 'Ngoại tuyến — ${sync.pendingCount} mục chờ đồng bộ',
            onPressed: sync.isSyncing
                ? null
                : () => ref.read(syncProvider.notifier).syncAll(),
            icon: Badge(
              isLabelVisible: sync.pendingCount > 0,
              label: Text('${sync.pendingCount}'),
              child: sync.isSyncing
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Icon(
                      sync.isOnline
                          ? Icons.cloud_done_outlined
                          : Icons.cloud_off,
                      color: sync.isOnline
                          ? Colors.green.shade700
                          : Colors.orange.shade800,
                    ),
            ),
          ),
          // Bật/tắt Loa Heo Vàng nhanh
          IconButton(
            tooltip: settings.speakerEnabled
                ? 'Loa Heo Vàng: Đang bật'
                : 'Loa Heo Vàng: Đang tắt',
            onPressed: () {
              ref.read(settingsProvider.notifier).update(
                    settings.copyWith(speakerEnabled: !settings.speakerEnabled),
                  );
            },
            icon: Icon(
              settings.speakerEnabled ? Icons.volume_up : Icons.volume_off,
              color: settings.speakerEnabled
                  ? Colors.amber.shade800
                  : Colors.grey,
            ),
          ),
        ],
      ),
      drawer: Drawer(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            UserAccountsDrawerHeader(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    Theme.of(context).colorScheme.primary,
                    const Color(0xFF8E1418),
                  ],
                ),
              ),
              accountName: Row(
                children: [
                  Flexible(
                    child: Text(
                      user?.name ?? 'Nhân viên',
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                  const SizedBox(width: 8),
                  _buildRoleBadge(context, isManagerOrOwner, roleBadgeText),
                ],
              ),
              accountEmail: Text(
                'QUÁN THỊT — SINCE 2020 • ${user?.email ?? ''}',
                overflow: TextOverflow.ellipsis,
              ),
              currentAccountPicture: Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withOpacity(0.18),
                      blurRadius: 8,
                      offset: const Offset(0, 3),
                    ),
                  ],
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: Image.asset(
                    'assets/images/logo.jpg',
                    fit: BoxFit.contain,
                  ),
                ),
              ),
            ),
            if (auth.stores.length > 1)
              ListTile(
                leading: const Icon(Icons.swap_horiz),
                title: const Text('Đổi chi nhánh'),
                subtitle: Text(currentStore?.name ?? ''),
                onTap: () {
                  Navigator.of(context).pop();
                  _showStoreSwitcher(context);
                },
              ),
            if (isManagerOrOwner)
              ListTile(
                leading: const Icon(Icons.restaurant_menu_outlined),
                title: const Text('Sản phẩm & Thực đơn'),
                onTap: () => _openExtraScreen(
                  Scaffold(
                    appBar: AppBar(title: const Text('Sản phẩm & Thực đơn')),
                    body: const ProductsScreen(),
                  ),
                ),
              ),
            if (user?.role == 'OWNER')
              ListTile(
                leading: const Icon(Icons.local_offer_outlined),
                title: const Text('Khuyến mại hôm nay'),
                onTap: () => _openExtraScreen(const DailyOfferScreen()),
              ),
            if (isManagerOrOwner)
              ListTile(
                leading: const Icon(Icons.account_balance_wallet_outlined),
                title: const Text('💰 Thu chi & Lương'),
                subtitle: const Text('Sổ mua đồ theo người & tính lương NV'),
                onTap: () => _openExtraScreen(const FinancePayrollScreen()),
              ),
            if (isManagerOrOwner)
              ListTile(
                leading: const Icon(Icons.manage_accounts_outlined),
                title: const Text('Nhân viên'),
                subtitle: const Text('Tạo & quản lý tài khoản bằng SĐT'),
                onTap: () => _openExtraScreen(const StaffScreen()),
              ),
            if (isManagerOrOwner)
              ListTile(
                leading: const Icon(Icons.schedule_outlined),
                title: const Text('Ca làm việc (Mở / Đóng ca)'),
                onTap: () => _openExtraScreen(const ShiftsScreen()),
              ),
            if (isManagerOrOwner)
              ListTile(
                leading: const Icon(Icons.description_outlined),
                title: const Text('Hóa đơn điện tử (NĐ70)'),
                onTap: () => _openExtraScreen(const EInvoiceScreen()),
              ),
            if (isManagerOrOwner)
              ListTile(
                leading: const Icon(Icons.bar_chart_outlined),
                title: const Text('Báo cáo doanh thu'),
                onTap: () => _openExtraScreen(
                  Scaffold(
                    appBar: AppBar(title: const Text('Báo cáo doanh thu')),
                    body: const ReportsScreen(),
                  ),
                ),
              ),
            ListTile(
              leading: const Icon(Icons.settings_outlined),
              title: const Text('Cài đặt (Loa Heo Vàng / VietQR / Máy in)'),
              onTap: () => _openExtraScreen(
                Scaffold(
                  appBar: AppBar(title: const Text('Cài đặt Quan Thit')),
                  body: const SettingsScreen(),
                ),
              ),
            ),
            const Divider(),
            ListTile(
              leading: const Icon(Icons.sync),
              title: const Text('Đồng bộ dữ liệu ngay'),
              subtitle: Text(
                sync.pendingCount > 0
                    ? '${sync.pendingCount} đơn chờ đẩy lên máy chủ'
                    : (sync.lastSyncAt != null
                        ? 'Lần cuối: ${fmtDate(sync.lastSyncAt)}'
                        : 'Sẵn sàng Offline SQLite'),
              ),
              onTap: () {
                Navigator.of(context).pop();
                ref.read(syncProvider.notifier).syncAll();
              },
            ),
            ListTile(
              leading: const Icon(Icons.logout, color: Colors.red),
              title: const Text(
                'Đăng xuất',
                style: TextStyle(color: Colors.red),
              ),
              onTap: () {
                Navigator.of(context).pop();
                ref.read(authProvider.notifier).logout();
              },
            ),
          ],
        ),
      ),
      body: navItems[safeIndex].screen,
      bottomNavigationBar: NavigationBar(
        height: 66,
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        selectedIndex: safeIndex == 0
            ? 0
            : (safeIndex == 1 || safeIndex == 2)
                ? 1
                : safeIndex == 3
                    ? 2
                    : 3,
        onDestinationSelected: (i) {
          const visibleToTab = [0, 1, 3, 4];
          ref.read(homeTabIndexProvider.notifier).state = visibleToTab[i];
        },
        destinations: [
          NavigationDestination(
            icon: Icon(navItems[0].icon),
            selectedIcon: Icon(navItems[0].selectedIcon),
            label: navItems[0].label,
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: tables.occupiedCount > 0,
              label: Text('${tables.occupiedCount}'),
              child: Icon(navItems[1].icon),
            ),
            selectedIcon: Badge(
              isLabelVisible: tables.occupiedCount > 0,
              label: Text('${tables.occupiedCount}'),
              child: Icon(navItems[1].selectedIcon),
            ),
            label: navItems[1].label,
          ),
          NavigationDestination(
            icon: Icon(navItems[3].icon),
            selectedIcon: Icon(navItems[3].selectedIcon),
            label: navItems[3].label,
          ),
          NavigationDestination(
            icon: Icon(navItems[4].icon),
            selectedIcon: Icon(navItems[4].selectedIcon),
            label: navItems[4].label,
          ),
        ],
      ),
    );
  }

  void _showStoreSwitcher(BuildContext context) {
    final stores = ref.read(authProvider).stores;
    final currentId = ref.read(selectedStoreIdProvider);
    showModalBottomSheet<void>(
      context: context,
      builder: (_) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(
              title: Text(
                'Chọn chi nhánh Quan Thit',
                style: TextStyle(fontWeight: FontWeight.bold),
              ),
            ),
            ...stores.map(
              (s) => ListTile(
                leading: const Icon(Icons.store),
                title: Text(s.name),
                subtitle: s.address != null ? Text(s.address!) : null,
                trailing: s.id == currentId
                    ? const Icon(Icons.check_circle, color: Colors.green)
                    : null,
                onTap: () async {
                  await ref.read(authProvider.notifier).switchStore(s.id);
                  if (context.mounted) Navigator.of(context).pop();
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Tab "Thêm" của Quan Thit, phân quyền gọn gàng theo OWNER vs CASHIER.
class _MoreMenuTab extends ConsumerWidget {
  const _MoreMenuTab({required this.isManagerOrOwner});
  final bool isManagerOrOwner;

  void _push(BuildContext context, Widget screen) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(authProvider).user;
    final cs = Theme.of(context).colorScheme;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: ListTile(
            leading: CircleAvatar(
              backgroundColor: cs.primary.withOpacity(0.14),
              child: Icon(
                isManagerOrOwner
                    ? Icons.admin_panel_settings_rounded
                    : Icons.badge_rounded,
                color: cs.primary,
              ),
            ),
            title: Text(
              user?.name ?? 'Nhân viên Quan Thit',
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
            subtitle: Text('${user?.roleBadgeLabel ?? ''} • ${user?.email ?? ''}'),
          ),
        ),
        const SizedBox(height: 12),
        const Padding(
          padding: EdgeInsets.only(left: 4, bottom: 8),
          child: Text(
            'Nghiệp vụ quản lý',
            style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
          ),
        ),
        Card(
          child: Column(
            children: [
              if (isManagerOrOwner) ...[
                ListTile(
                  leading: Icon(Icons.restaurant_menu_outlined, color: cs.primary),
                  title: const Text('Sản phẩm & Thực đơn'),
                  subtitle: const Text('Quản lý món nướng, đồ uống & giá bán'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _push(
                    context,
                    Scaffold(
                      appBar: AppBar(title: const Text('Sản phẩm & Thực đơn')),
                      body: const ProductsScreen(),
                    ),
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: Icon(
                    Icons.account_balance_wallet_outlined,
                    color: Colors.green.shade700,
                  ),
                  title: const Text('💰 Thu chi & Lương'),
                  subtitle: const Text('Sổ mua đồ theo người & tính lương nhân viên'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _push(context, const FinancePayrollScreen()),
                ),
                const Divider(height: 1),
                if (user?.role == 'OWNER') ...[
                  ListTile(
                    leading: Icon(Icons.local_offer_outlined, color: cs.primary),
                    title: const Text('Khuyến mại hôm nay'),
                    subtitle: const Text('Tự động giảm cho bill mới đến hết ngày'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => _push(context, const DailyOfferScreen()),
                  ),
                  const Divider(height: 1),
                ],
                ListTile(
                  leading: Icon(Icons.manage_accounts_outlined, color: Colors.deepOrange.shade700),
                  title: const Text('Quản lý nhân viên (SĐT)'),
                  subtitle: const Text('Tạo nhân viên bằng SĐT, đổi mật khẩu, phân quyền'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _push(context, const StaffScreen()),
                ),
                const Divider(height: 1),
              ],
              if (isManagerOrOwner) ...[
                ListTile(
                  leading: Icon(Icons.schedule_outlined, color: Colors.teal.shade700),
                  title: const Text('Ca làm việc (Mở / Đóng ca)'),
                  subtitle: const Text('Kiểm đếm tiền mặt đầu ca và kết ca'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _push(context, const ShiftsScreen()),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: Icon(Icons.description_outlined, color: Colors.indigo.shade700),
                  title: const Text('Hóa đơn điện tử & Chữ ký số (NĐ70)'),
                  subtitle: const Text('MobiFone, Cyber Lotus, XCyber, VNPT, Viettel'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _push(context, const EInvoiceScreen()),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: Icon(Icons.bar_chart_outlined, color: Colors.purple.shade700),
                  title: const Text('Báo cáo doanh thu'),
                  subtitle: const Text('Biểu đồ doanh thu, lợi nhuận & món bán chạy'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _push(
                    context,
                    Scaffold(
                      appBar: AppBar(title: const Text('Báo cáo doanh thu')),
                      body: const ReportsScreen(),
                    ),
                  ),
                ),
                const Divider(height: 1),
              ],
              ListTile(
                leading: Icon(Icons.settings_outlined, color: Colors.grey.shade800),
                title: const Text('Cài đặt hệ thống'),
                subtitle: Text(
                  isManagerOrOwner
                      ? 'Loa Heo Vàng, MB Bank VietQR, Máy in Bluetooth'
                      : 'Chỉ xem (Nhân viên không được chỉnh sửa)',
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => _push(
                  context,
                  Scaffold(
                    appBar: AppBar(title: const Text('Cài đặt Quan Thit')),
                    body: const SettingsScreen(),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: () => ref.read(authProvider.notifier).logout(),
          icon: const Icon(Icons.logout, color: Colors.red),
          label: const Text(
            'Đăng xuất tài khoản',
            style: TextStyle(color: Colors.red),
          ),
        ),
      ],
    );
  }
}


class DailyOfferScreen extends ConsumerStatefulWidget {
  const DailyOfferScreen({super.key});
  @override
  ConsumerState<DailyOfferScreen> createState() => _DailyOfferScreenState();
}

class _DailyOfferScreenState extends ConsumerState<DailyOfferScreen> {
  final password = TextEditingController();
  final amount = TextEditingController();
  String input = '';
  String message = '';
  bool busy = false;

  @override
  void dispose() {
    amount.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> save(Map<String, dynamic> offer, int rate, {bool remove=false}) async {
    if (busy || password.text.isEmpty) return;
    final confirmed = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      scrollable: true,
      title: const Text('Xác nhận khuyến mại'),
      content: Text(remove ? 'Xóa chương trình hôm nay? Bill đã lưu giữ nguyên mức giảm.' : rate == 0 ? 'Dừng giảm cho các bill mới?' :
        'Giảm $rate% cho bill mới đến hết ngày ${offer["day"]} theo giờ Việt Nam?'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Hủy')),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Xác nhận')),
      ],
    ));
    if (!mounted || confirmed != true) return;
    setState(() => busy = true);
    try {
      await ref.read(apiClientProvider).post('/daily-offer', {
        'day': offer['day'], 'revision': offer['revision'], 'percent': rate,
        'password': password.text, if (remove) 'action':'delete',
      });
      if (!mounted) return;
      input='';
      amount.clear();
      message = remove ? 'Đã xóa. Bill đã lưu giữ nguyên mức giảm.' : 'Đã lưu. Bill đã mở giữ nguyên mức giảm.';
    } catch (e) {
      message = apiErrorMessage(e);
    } finally {
      if (mounted) {
        password.clear();
        ref.invalidate(dailyOfferProvider);
        setState(() => busy = false);
      }
    }
  }

  String _lastSyncedBridgeKey = '';

  Future<void> _syncNativeBankNotificationBridge() async {
    if (!BankNotificationBridge.instance.isSupported) return;
    final settings = ref.read(settingsProvider);
    final user = ref.read(authProvider).user;
    final token = ref.read(tokenStoreProvider).access;
    final isOwnerOrMgr = user?.isManagerOrOwner ?? false;
    final apiBase =
        '${settings.serverUrl.trim().replaceAll(RegExp(r'/+$'), '')}/api/v1';
    final key = '$apiBase|${token ?? ''}|$isOwnerOrMgr|${settings.standaloneMode}';
    if (key == _lastSyncedBridgeKey) return;
    _lastSyncedBridgeKey = key;
    await BankNotificationBridge.instance.syncConfig(
      apiBaseUrl: apiBase,
      accessToken: token,
      isOwnerOrManager: isOwnerOrMgr,
      enabled: !settings.standaloneMode,
    );
  }

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(dailyOfferProvider).valueOrNull;
    final rate = int.tryParse(input) ?? 0;
    final valid = rate >= 1 && rate <= 99;
    return Scaffold(
      appBar: AppBar(title: const Text('Khuyến mại hôm nay')),
      body: SafeArea(child: SingleChildScrollView(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (data == null || data.isEmpty) const Text('Cần kết nối máy chủ của quán.')
        else ...[
          Container(padding:const EdgeInsets.all(20),
            decoration:BoxDecoration(color:const Color(0xff831c28),borderRadius:BorderRadius.circular(22)),
            child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
              Text(asInt(data['percent'])>0?'Đang giảm ${data["percent"]}%':data['canDelete']==true?'Đã dừng':'Chưa áp dụng',
                style:const TextStyle(color:Colors.white,fontSize:26,fontWeight:FontWeight.w800)),
              const SizedBox(height:8),
              Text('${data["day"].toString().split("-").reversed.join("/")} · Đến 0 giờ Việt Nam',style:const TextStyle(color:Color(0xffffe4e6))),
            ])),
          const SizedBox(height: 16),
          const Text('Áp dụng cho bill mới tại bàn và mang về. Không cộng dồn. Bill đã lưu giữ nguyên mức giảm khi thêm món.'),
          const SizedBox(height: 12),
          Wrap(spacing:8,runSpacing:6,children:[
            for (final v in ['5','10','15','20'])
              ChoiceChip(label:Text('$v%'),selected:input==v,showCheckmark:false,
                onSelected:busy?null:(_)=>setState((){amount.text=v;input=v;})),
          ]),
          const SizedBox(height: 12),
          TextField(controller:amount,enabled:!busy,keyboardType: TextInputType.number, maxLength: 2,
            decoration: const InputDecoration(labelText: 'Mức giảm từ 1 đến 99', suffixText: '%', border: OutlineInputBorder()),
            onChanged: (v) => setState(() => input = v)),
          if (valid) Container(padding:const EdgeInsets.all(12),decoration:BoxDecoration(color:const Color(0xffecfdf5),borderRadius:BorderRadius.circular(12)),child:Text('Bill 100.000 đ còn ${fmtMoney(100000 - 1000 * rate)}',style:const TextStyle(color:Color(0xff065f46),fontWeight:FontWeight.bold))),
          const SizedBox(height: 12),
          TextField(controller: password, obscureText: true, enableSuggestions: false, autocorrect: false,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: 'Mật khẩu chủ quán', border: OutlineInputBorder())),
          const SizedBox(height: 16),
          FilledButton(onPressed: !busy && valid && password.text.isNotEmpty ? () => save(data, rate) : null,
            style:FilledButton.styleFrom(backgroundColor:const Color(0xff831c28),minimumSize:const Size(0,48)),
            child: const Text('Áp dụng hôm nay')),
          if (asInt(data['percent']) > 0)
            OutlinedButton(onPressed: !busy && password.text.isNotEmpty ? () => save(data, 0) : null,
              child: const Text('Dừng khuyến mại')),
          if (data['canDelete']==true || asInt(data['percent'])>0)
            OutlinedButton.icon(style:OutlinedButton.styleFrom(foregroundColor:Colors.red.shade800),
              onPressed:!busy && password.text.isNotEmpty ? ()=>save(data,0,remove:true):null,
              icon:const Icon(Icons.delete_outline),label:const Text('Xóa khuyến mại')),
        ],
        if (message.isNotEmpty) Text(message),
      ]))),
    );
  }
}
