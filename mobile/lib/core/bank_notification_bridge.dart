import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Cầu nối tới `BankNotificationListenerService` gốc trên Android:
/// - Tự động đọc thông báo biến động số dư từ App MB Bank / VCB / TCB / BIDV / ACB / MoMo...
/// - Chạy nền kể cả khi tắt màn hình hoặc vuốt đóng app, tự gửi lên máy chủ để đóng bill cho MỌI máy nhân viên!
class BankNotificationBridge {
  BankNotificationBridge._();
  static final BankNotificationBridge instance = BankNotificationBridge._();

  static const MethodChannel _channel =
      MethodChannel('vn.quanthit.pos/bank_listener');

  bool get isSupported => !kIsWeb && Platform.isAndroid;

  Future<bool> isNotificationAccessGranted() async {
    if (!isSupported) return false;
    try {
      final res = await _channel.invokeMethod<bool>('isNotificationAccessGranted');
      return res == true;
    } catch (_) {
      return false;
    }
  }

  Future<void> openNotificationAccessSettings() async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod('openNotificationAccessSettings');
    } catch (_) {}
  }

  Future<void> syncConfig({
    required String apiBaseUrl,
    required String? accessToken,
    required bool isOwnerOrManager,
    required bool enabled,
  }) async {
    if (!isSupported) return;
    try {
      final cleanToken = (accessToken ?? '').trim();
      if (!isOwnerOrManager || cleanToken.isEmpty || !enabled) {
        await _channel.invokeMethod('clearBridgeConfig');
        return;
      }
      await _channel.invokeMethod('saveBridgeConfig', <String, dynamic>{
        'serverUrl': apiBaseUrl.trim(),
        'accessToken': cleanToken,
        'enabled': true,
      });
    } catch (_) {}
  }

  Future<List<Map<String, String>>> getRecentEvents() async {
    if (!isSupported) return const [];
    try {
      final raw = await _channel.invokeMethod<String>('getRecentBankEvents');
      if (raw == null || raw.isEmpty) return const [];
      final decoded = jsonDecode(raw);
      if (decoded is! List) return const [];
      return decoded
          .whereType<Map>()
          .map(
            (e) => <String, String>{
              'at': (e['at'] ?? '').toString(),
              'status': (e['status'] ?? '').toString(),
              'message': (e['message'] ?? '').toString(),
            },
          )
          .toList();
    } catch (_) {
      return const [];
    }
  }

  /// Test luồng phân tích thông báo MB Bank gốc + gửi lên máy chủ thực tế.
  Future<String> simulateMbBankNotification({
    required int amount,
    required String content,
    String accountNo = '',
  }) async {
    if (!isSupported) return 'Chỉ hỗ trợ trên điện thoại Android';
    try {
      final msg = await _channel.invokeMethod<String>(
        'simulateMbBankNotification',
        <String, dynamic>{
          'amount': amount,
          'content': content,
          'accountNo': accountNo,
        },
      );
      return msg ?? 'Đã gửi thử thông báo MB Bank';
    } catch (e) {
      return 'Lỗi test: $e';
    }
  }
}
