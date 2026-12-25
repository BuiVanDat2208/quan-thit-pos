import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'utils.dart';

/// Dịch vụ thông báo hệ thống dạng Heads-Up Banner (như VietinBank iPay)
/// trên thanh trạng thái Android & iOS cho Quan Thit POS.
class SystemNotificationService {
  SystemNotificationService._();

  static final SystemNotificationService instance =
      SystemNotificationService._();

  static const String _channelId = 'quanthit_heads_up_v1';
  static const String _channelName = 'Thông báo đơn hàng & thanh toán Quan Thit';
  static const String _channelDescription =
      'Hiển thị thông báo nổi khi nhận thanh toán, có đơn mới hoặc tạo/mở bàn.';

  final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();

  bool _initialized = false;
  int _nextId = 1000;
  String? _lastPaymentAlertKey;
  DateTime? _lastPaymentAlertAt;

  int _allocateId() {
    _nextId = (_nextId + 1) & 0x7FFFFFFF;
    if (_nextId < 1000) _nextId = 1000;
    return _nextId;
  }

  /// Khởi tạo plugin thông báo hệ thống, xin quyền Android 13+/iOS
  /// và đăng ký kênh Heads-Up mức ưu tiên cao nhất.
  Future<void> init() async {
    if (_initialized) return;
    try {
      const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
      const darwinInit = DarwinInitializationSettings(
        requestAlertPermission: true,
        requestBadgePermission: true,
        requestSoundPermission: true,
      );
      const settings = InitializationSettings(
        android: androidInit,
        iOS: darwinInit,
        macOS: darwinInit,
      );

      await _plugin.initialize(settings);

      final androidImpl = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      if (androidImpl != null) {
        await androidImpl.requestNotificationsPermission();
        await androidImpl.createNotificationChannel(
          const AndroidNotificationChannel(
            _channelId,
            _channelName,
            description: _channelDescription,
            importance: Importance.max,
            playSound: true,
            enableVibration: true,
          ),
        );
      }

      _initialized = true;
    } catch (_) {
      // Bỏ qua an toàn trên môi trường test hoặc nền tảng không hỗ trợ
    }
  }

  /// Hiển thị thông báo nổi (Heads-Up Banner) tổng quát.
  Future<void> showNotification({
    required String title,
    required String body,
  }) async {
    if (!_initialized) {
      await init();
    }
    try {
      final androidDetails = AndroidNotificationDetails(
        _channelId,
        _channelName,
        channelDescription: _channelDescription,
        importance: Importance.max,
        priority: Priority.max,
        playSound: true,
        enableVibration: true,
        styleInformation: BigTextStyleInformation(body),
        ticker: 'Quan Thit',
        visibility: NotificationVisibility.public,
      );
      const darwinDetails = DarwinNotificationDetails(
        presentAlert: true,
        presentBadge: true,
        presentSound: true,
        presentBanner: true,
        presentList: true,
      );
      final details = NotificationDetails(
        android: androidDetails,
        iOS: darwinDetails,
        macOS: darwinDetails,
      );

      await _plugin.show(_allocateId(), title, body, details);
    } catch (_) {
      // Không làm gián đoạn luồng bán hàng nếu thiết bị chặn quyền thông báo
    }
  }

  /// Thông báo thanh toán thành công (dạng banner biến động số dư).
  Future<void> showPaymentAlert({
    required int amount,
    required String orderCode,
    String? tableName,
    String? method,
    String? accountNo,
    bool deduplicate = false,
  }) async {
    if (deduplicate) {
      final now = DateTime.now();
      final key = '${orderCode.trim().toUpperCase()}:$amount';
      if (_lastPaymentAlertKey == key &&
          _lastPaymentAlertAt != null &&
          now.difference(_lastPaymentAlertAt!) < const Duration(seconds: 4)) {
        return;
      }
      _lastPaymentAlertKey = key;
      _lastPaymentAlertAt = now;
    }
    final title = 'Quan Thit • Thanh toán +${fmtNum(amount)}đ';
    final parts = <String>[];
    final cleanTable = tableName?.trim() ?? '';
    if (cleanTable.isNotEmpty) {
      parts.add(cleanTable);
    }
    final cleanCode = orderCode.trim();
    if (cleanCode.isNotEmpty) {
      final prefixed = cleanCode.startsWith('#') ? cleanCode : '#$cleanCode';
      parts.add('Đơn $prefixed');
    }
    final cleanAccount = accountNo?.trim() ?? '';
    final cleanMethod = method?.trim() ?? '';
    if (cleanAccount.isNotEmpty) {
      if (cleanMethod.isNotEmpty) {
        parts.add('TK: $cleanAccount ($cleanMethod)');
      } else {
        parts.add('TK: $cleanAccount');
      }
    } else if (cleanMethod.isNotEmpty) {
      parts.add(cleanMethod);
    }

    final body = parts.isEmpty
        ? 'Nhận thành công ${fmtNum(amount)}đ'
        : parts.join(' • ');

    await showNotification(title: title, body: body);
  }

  /// Thông báo có đơn hàng / lượt gọi món mới.
  Future<void> showOrderAlert({
    required String orderCode,
    required int total,
    String? tableName,
    String? staffName,
  }) async {
    final cleanCode = orderCode.trim();
    final codeSuffix = cleanCode.isEmpty
        ? ''
        : (cleanCode.startsWith('#') ? ' $cleanCode' : ' #$cleanCode');
    final title = 'Quan Thit • Đơn mới$codeSuffix';

    final parts = <String>[];
    final cleanStaff = staffName?.trim() ?? '';
    if (cleanStaff.isNotEmpty) {
      parts.add(
        cleanStaff.startsWith('NV ') ? cleanStaff : 'NV $cleanStaff',
      );
    }
    final cleanTable = tableName?.trim() ?? '';
    if (cleanTable.isNotEmpty) {
      parts.add(cleanTable);
    }
    if (total > 0) {
      parts.add('${fmtNum(total)}đ');
    }

    final body = parts.isEmpty ? 'Có đơn hàng mới tại Quan Thit' : parts.join(' • ');
    await showNotification(title: title, body: body);
  }

  /// Thông báo tạo bàn mới hoặc mở bàn phục vụ.
  Future<void> showTableAlert({
    required String tableName,
    required String areaName,
    required String action,
    String? staffName,
  }) async {
    final cleanTable = tableName.trim();
    final cleanAction = action.trim();
    final lower = cleanAction.toLowerCase();

    final String titleAction;
    if (lower == 'created' || lower == 'create' || lower == 'tạo bàn mới') {
      titleAction = cleanTable.isNotEmpty
          ? 'Tạo bàn mới $cleanTable'
          : 'Tạo bàn mới';
    } else if (lower == 'opened' || lower == 'open' || lower == 'mở bàn') {
      titleAction = cleanTable.isNotEmpty ? 'Mở bàn $cleanTable' : 'Mở bàn';
    } else {
      titleAction = '$cleanAction $cleanTable'.trim();
    }

    final title = 'Quan Thit • $titleAction';
    final parts = <String>[];
    final cleanArea = areaName.trim();
    if (cleanArea.isNotEmpty) {
      parts.add(
        cleanArea.toLowerCase().startsWith('khu vực')
            ? cleanArea
            : 'Khu vực $cleanArea',
      );
    }
    final cleanStaff = staffName?.trim() ?? '';
    if (cleanStaff.isNotEmpty) {
      parts.add(
        cleanStaff.startsWith('NV ') ? cleanStaff : 'NV $cleanStaff',
      );
    }

    final body = parts.isEmpty ? cleanTable : parts.join(' • ');
    await showNotification(title: title, body: body);
  }
}
