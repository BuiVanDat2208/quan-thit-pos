import 'package:flutter_tts/flutter_tts.dart';
import 'utils.dart';

/// Dịch vụ Loa báo tiền "Loa Heo Vàng" (Text-to-Speech tiếng Việt vi-VN).
class TtsService {
  final FlutterTts _tts = FlutterTts();
  bool _initialized = false;
  String? _lastSpokenText;
  DateTime? _lastSpokenAt;

  Future<void> init() async {
    if (_initialized) return;
    try {
      await _tts.setLanguage('vi-VN');
      await _tts.setSpeechRate(0.48);
      await _tts.setVolume(1.0);
      await _tts.setPitch(1.05);
      await _tts.awaitSpeakCompletion(true);
      _initialized = true;
    } catch (_) {
      // Thiết bị không hỗ trợ đầy đủ cấu hình TTS
    }
  }

  Future<void> speak(String text) async {
    final trimmed = text.trim();
    if (trimmed.isEmpty) return;
    final now = DateTime.now();
    if (_lastSpokenText == trimmed &&
        _lastSpokenAt != null &&
        now.difference(_lastSpokenAt!) < const Duration(seconds: 3)) {
      return;
    }
    _lastSpokenText = trimmed;
    _lastSpokenAt = now;
    await init();
    try {
      await _tts.stop();
      await _tts.speak(trimmed);
    } catch (_) {}
  }

  Future<void> speakPayment(Map<String, dynamic> payload) async {
    final text = paymentSpeech(payload);
    await speak(text);
  }

  Future<void> speakAmount(int amount) async {
    final text = 'Ting! Nhận thành công ${numberToVietnameseWords(amount)} đồng';
    await speak(text);
  }

  Future<void> stop() async {
    try {
      await _tts.stop();
    } catch (_) {}
  }
}
