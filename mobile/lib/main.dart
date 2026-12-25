import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'app.dart';
import 'core/api_client.dart';
import 'core/settings.dart';
import 'core/tts_service.dart';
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

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await initializeDateFormatting('vi');

  final prefs = await SharedPreferences.getInstance();
  final tokenStore = TokenStore();
  await tokenStore.load();

  // Khởi tạo Firebase an toàn (không crash nếu chưa thêm google-services.json ở chế độ LAN)
  try {
    await Firebase.initializeApp();
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
    FirebaseMessaging.onMessage.listen((RemoteMessage message) async {
      final speakerEnabled = prefs.getBool('speakerEnabled') ?? true;
      if (!speakerEnabled) return;
      final data = message.data;
      if (data['type'] == 'payment.received' ||
          data.containsKey('speechText') ||
          data.containsKey('amount')) {
        await TtsService().speakPayment(data);
      }
    });
  } catch (_) {
    // Bỏ qua nếu môi trường chưa cấu hình Firebase
  }

  runApp(
    ProviderScope(
      overrides: [
        sharedPrefsProvider.overrideWithValue(prefs),
        tokenStoreProvider.overrideWithValue(tokenStore),
      ],
      child: const QuanThitApp(),
    ),
  );
}
