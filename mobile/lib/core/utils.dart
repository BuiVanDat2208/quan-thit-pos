import 'package:dio/dio.dart';
import 'package:intl/intl.dart';

final NumberFormat _money = NumberFormat.decimalPattern('vi');
final DateFormat dateTimeFmt = DateFormat('dd/MM/yyyy HH:mm');
final DateFormat dateFmt = DateFormat('dd/MM/yyyy');

String fmtMoney(num? v) => '${_money.format(v ?? 0)} đ';
String fmtNum(num? v) => _money.format(v ?? 0);

String fmtDate(dynamic v) {
  if (v == null) return '';
  final d = v is DateTime ? v : DateTime.tryParse(v.toString());
  return d == null ? v.toString() : dateTimeFmt.format(d.toLocal());
}

int asInt(dynamic v) {
  if (v == null) return 0;
  if (v is int) return v;
  if (v is num) return v.round();
  final s = v.toString().replaceAll(RegExp(r'[^0-9\-.]'), '');
  return num.tryParse(s)?.round() ?? 0;
}

/// Parse "1.000.000" / "1000000" input from user into int VND.
int parseMoneyInput(String s) => int.tryParse(s.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;

String? asStr(dynamic v) => v?.toString();

List<dynamic> unwrapList(dynamic data) {
  if (data is List) return data;
  if (data is Map && data['data'] is List) return data['data'] as List;
  if (data is Map && data['items'] is List) return data['items'] as List;
  return const [];
}

Map<String, dynamic> asMap(dynamic v) =>
    v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

// ---------------- Số thành chữ tiếng Việt ----------------
const _digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

String _triple(int n, bool full) {
  final h = n ~/ 100, t = (n % 100) ~/ 10, o = n % 10;
  final p = <String>[];
  if (full || h > 0) p.add('${_digits[h]} trăm');
  if (t == 0) {
    if (o > 0) {
      if (full || h > 0) p.add('linh');
      p.add(_digits[o]);
    }
  } else if (t == 1) {
    p.add('mười');
    if (o == 5) {
      p.add('lăm');
    } else if (o > 0) {
      p.add(_digits[o]);
    }
  } else {
    p.add('${_digits[t]} mươi');
    if (o == 1) {
      p.add('mốt');
    } else if (o == 5) {
      p.add('lăm');
    } else if (o > 0) {
      p.add(_digits[o]);
    }
  }
  return p.join(' ');
}

String _below1e9(int n, bool full) {
  final g = [n ~/ 1000000, (n ~/ 1000) % 1000, n % 1000];
  const u = ['triệu', 'nghìn', ''];
  final p = <String>[];
  var f = full;
  for (var i = 0; i < 3; i++) {
    if (g[i] > 0) {
      p.add('${_triple(g[i], f)} ${u[i]}'.trim());
      f = true;
    }
  }
  return p.join(' ');
}

String numberToVietnameseWords(int n) {
  if (n == 0) return 'không';
  if (n < 0) return 'âm ${numberToVietnameseWords(-n)}';
  final ty = n ~/ 1000000000, rest = n % 1000000000;
  final parts = <String>[];
  if (ty > 0) parts.add('${numberToVietnameseWords(ty)} tỷ');
  if (rest > 0) parts.add(_below1e9(rest, ty > 0));
  return parts.join(' ');
}

String paymentSpeech(Map<String, dynamic> payload) {
  final s = payload['speechText']?.toString();
  if (s != null && s.isNotEmpty) return s;
  return 'Ting! Nhận thành công ${numberToVietnameseWords(asInt(payload['amount']))} đồng';
}

// ---------------- Bỏ dấu ----------------
const _withD = 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ';
final String _noD = '${'a' * 17}${'e' * 11}${'i' * 5}${'o' * 17}${'u' * 11}${'y' * 5}d';

String removeDiacritics(String s) {
  final b = StringBuffer();
  for (final ch in s.split('')) {
    final lower = ch.toLowerCase();
    final i = _withD.indexOf(lower);
    if (i < 0) {
      b.write(ch);
    } else {
      final r = _noD[i];
      b.write(ch == lower ? r : r.toUpperCase());
    }
  }
  return b.toString();
}

String searchKey(String s) => removeDiacritics(s).toLowerCase().trim();

// ---------------- Lỗi API ----------------
bool isNetworkError(Object e) {
  if (e is! DioException) return false;
  if (e.response != null) return false;
  return e.type == DioExceptionType.connectionError ||
      e.type == DioExceptionType.connectionTimeout ||
      e.type == DioExceptionType.sendTimeout ||
      e.type == DioExceptionType.receiveTimeout ||
      e.type == DioExceptionType.unknown;
}

String apiErrorMessage(Object e) {
  if (e is DioException) {
    if (isNetworkError(e)) return 'Không kết nối được máy chủ. Kiểm tra mạng / địa chỉ server.';
    final d = e.response?.data;
    if (d is Map && d['message'] != null) {
      final m = d['message'];
      return m is List ? m.join('\n') : m.toString();
    }
    return 'Lỗi máy chủ (${e.response?.statusCode})';
  }
  return e.toString();
}
