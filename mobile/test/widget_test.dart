import 'package:flutter_test/flutter_test.dart';
import 'package:quan_thit/core/utils.dart';
import 'package:quan_thit/core/vietqr_local.dart';
import 'package:quan_thit/models/user.dart';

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

  test('User model parses phone and active status from API and SQLite maps', () {
    final apiUser = User.fromJson(const {
      'id': 'u1',
      'fullName': 'Lê Thu Ngân',
      'phone': '0903333444',
      'email': 'cashier@demo.vn',
      'role': 'CASHIER',
      'isActive': true,
    });
    expect(apiUser.phone, '0903333444');
    expect(apiUser.isActive, true);
    expect(apiUser.isOwner, false);

    final localLocked = User.fromJson(const {
      'id': 'u2',
      'name': 'Nhân viên 2',
      'phone': '0911222333',
      'email': '0911222333@quanthit.vn',
      'role': 'MANAGER',
      'active': 0,
    });
    expect(localLocked.isActive, false);
    expect(localLocked.isManagerOrOwner, true);
  });
}
