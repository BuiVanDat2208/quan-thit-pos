import 'package:flutter_test/flutter_test.dart';
import 'package:quan_thit/core/utils.dart';
import 'package:quan_thit/core/vietqr_local.dart';

void main() {
  test('VietQR local EMVCo generator produces valid MB Bank payload', () {
    final qr = buildLocalVietQr(orderCode: 'QT1001', amount: 150000);
    expect(qr.qrString, contains('970422'));
    expect(qr.qrString, contains('6522082003'));
    expect(qr.content, 'QT1001');
  });

  test('Vietnamese number to words formats currency accurately', () {
    expect(numberToVietnameseWords(150000), 'một trăm năm mươi nghìn');
  });
}
