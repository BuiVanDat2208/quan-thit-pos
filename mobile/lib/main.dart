import 'dart:async';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'app.dart';
import 'core/api_client.dart';
import 'core/settings.dart';
import 'core/system_notification_service.dart';
import 'core/tts_service.dart';
import 'core/utils.dart';
import 'providers/app_providers.dart';

/// Handler nhận thông báo FCM khi ứng dụng đang chạy nền hoặc đã đóng.
/// Đọc to thông báo nhận tiền bằng giọng nói tiếng Việt (Loa báo tiền).
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    await Firebase.initializeApp();
  } catch (_) {}

  final prefs = await SharedPreferences.getInstance();
  final speakerEnabled = prefs.getBool('speakerEnabled') ?? true;
  if (!speakerEnabled) return;

  final data = message.data;
  if (data['type'] == 'payment.received' ||
      data.containsKey('speechText') ||
      data.containsKey('amount')) {
    final tts = TtsService();
    await tts.speakPayment(data);
  }
}

/// Khởi tạo thông báo hệ thống & Firebase ở nền SAU khi khung hình đầu tiên đã hiện
/// giúp thời gian mở app rút ngắn 0.5–1.5 giây!
Future<void> _initDeferredServices(SharedPreferences prefs) async {
  try {
    await SystemNotificationService.instance.init();
  } catch (_) {}

  try {
    await Firebase.initializeApp();
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
    FirebaseMessaging.onMessage.listen((RemoteMessage message) async {
      final data = message.data;
      if (data['type'] == 'payment.received' ||
          data.containsKey('speechText') ||
          data.containsKey('amount')) {
        final amount = asInt(data['amount']);
        final orderCode = asStr(data['orderCode']) ?? '';
        final tableName = asStr(data['tableName']);
        final bankAccountNo = asStr(data['bankAccountNo']);
        if (amount > 0) {
          await SystemNotificationService.instance.showPaymentAlert(
            amount: amount,
            orderCode: orderCode,
            tableName: tableName,
            accountNo: bankAccountNo,
            method: asStr(data['bankName']) ?? 'VietQR',
          );
        }
        final speakerEnabled = prefs.getBool('speakerEnabled') ?? true;
        if (speakerEnabled) {
          await TtsService().speakPayment(data);
        }
      }
    });
  } catch (_) {
    // Bỏ qua nếu môi trường chưa cấu hình Firebase
  }
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Chạy song song 3 tác vụ nhẹ tối thiểu để dựng khung hình đầu tiên nhanh nhất có thể
  final tokenStore = TokenStore();
  late final SharedPreferences prefs;
  await Future.wait([
    initializeDateFormatting('vi'),
    SharedPreferences.getInstance().then((p) => prefs = p),
    tokenStore.load(),
  ]);

  runApp(
    ProviderScope(
      overrides: [
        sharedPrefsProvider.overrideWithValue(prefs),
        tokenStoreProvider.overrideWithValue(tokenStore),
      ],
      child: const QuanThitApp(),
    ),
  );

  // Chạy nền các dịch vụ nặng (Local Notifications + Firebase) sau khi app đã render xong
  unawaited(_initDeferredServices(prefs));
}
