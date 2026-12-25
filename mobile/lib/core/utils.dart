import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';

/// TextInputFormatter loại bỏ số 0 đứng trước khi nhập số (VD: "089000" -> "89000")
/// và không giữ số 0 đơn lẻ khi người dùng xóa trắng.
class NoLeadingZeroNumberFormatter extends TextInputFormatter {
  const NoLeadingZeroNumberFormatter({this.allowDecimal = false});

  final bool allowDecimal;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final raw = newValue.text;
    if (raw.isEmpty) return newValue;

    String cleaned;
    if (allowDecimal) {
      cleaned = raw.replaceAll(',', '.').replaceAll(RegExp(r'[^0-9.]'), '');
      final firstDot = cleaned.indexOf('.');
      if (firstDot >= 0) {
        final intPart = cleaned
            .substring(0, firstDot)
            .replaceFirst(RegExp(r'^0+(?=\d)'), '');
        final decPart = cleaned.substring(firstDot + 1).replaceAll('.', '');
        cleaned = '${intPart.isEmpty ? '0' : intPart}.$decPart';
      } else {
        cleaned = cleaned.replaceFirst(RegExp(r'^0+(?=\d)'), '');
        if (RegExp(r'^0+$').hasMatch(cleaned)) cleaned = '';
      }
    } else {
      cleaned = raw.replaceAll(RegExp(r'[^0-9]'), '');
      cleaned = cleaned.replaceFirst(RegExp(r'^0+(?=\d)'), '');
      if (RegExp(r'^0+$').hasMatch(cleaned)) cleaned = '';
    }

    return TextEditingValue(
      text: cleaned,
      selection: TextSelection.collapsed(offset: cleaned.length),
    );
  }
}

/// Hiển thị giá trị số ban đầu trong TextField: nếu = 0 thì để rỗng (hiện hintText '0').
String initNumText(num? v) {
  if (v == null || v == 0) return '';
  if (v is double && v == v.roundToDouble()) return '${v.round()}';
  return '$v';
}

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

String removeVietnameseDiacritics(String s) => removeDiacritics(s);

String searchKey(String s) => removeVietnameseDiacritics(s).toLowerCase().trim();

/// Lấy chữ cái đầu mỗi từ sau khi bỏ dấu tiếng Việt (VD: "Ba chỉ nướng" -> "bcn").
String vietnameseInitials(String s) {
  final words = searchKey(s)
      .split(RegExp(r'[\s\-_/]+'))
      .where((w) => w.isNotEmpty);
  final buf = StringBuffer();
  for (final w in words) {
    buf.write(w[0]);
  }
  return buf.toString();
}

/// Chấm điểm khớp tìm kiếm siêu tốc tiếng Việt không dấu + viết tắt chữ cái đầu:
/// - `bc` khớp `Ba chỉ nướng`, `lau` khớp `Lẩu Thái`.
/// Trả về -1 nếu không khớp; điểm càng cao thì độ khớp càng ưu tiên.
int fastSearchScore(
  String query, {
  required String name,
  String? sku,
  String? barcode,
  String? category,
}) {
  final q = searchKey(query);
  if (q.isEmpty) return 1;

  final normName = searchKey(name);
  final normSku = sku == null ? '' : searchKey(sku);
  final normBarcode = barcode == null ? '' : searchKey(barcode);
  final normCat = category == null ? '' : searchKey(category);

  if (normName == q || normBarcode == q || normSku == q) return 120;
  if (normName.startsWith(q)) return 100;

  final words = normName.split(RegExp(r'[\s\-_/]+')).where((w) => w.isNotEmpty).toList();
  final initials = words.map((w) => w[0]).join();
  final compactQ = q.replaceAll(RegExp(r'\s+'), '');

  if (compactQ.isNotEmpty && initials.startsWith(compactQ)) return 90;
  if (words.any((w) => w.startsWith(q))) return 80;
  if (normName.contains(q)) return 70;
  if (compactQ.length >= 2 && initials.contains(compactQ)) return 65;

  final tokens = q.split(RegExp(r'\s+')).where((t) => t.isNotEmpty).toList();
  if (tokens.length > 1) {
    final hay = '$normName $normSku $normCat';
    if (tokens.every((t) => hay.contains(t))) return 60;
  }

  if (normSku.isNotEmpty && normSku.contains(q)) return 55;
  if (normBarcode.isNotEmpty && normBarcode.contains(q)) return 55;
  if (normCat.isNotEmpty && normCat.contains(q)) return 40;
  return -1;
}

bool matchesFastSearch(
  String query, {
  required String name,
  String? sku,
  String? barcode,
  String? category,
}) =>
    fastSearchScore(
      query,
      name: name,
      sku: sku,
      barcode: barcode,
      category: category,
    ) >=
    0;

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
