import 'package:flutter_test/flutter_test.dart';
import 'package:quan_thit/core/utils.dart';
import 'package:quan_thit/core/vietqr_local.dart';
import 'package:quan_thit/models/order.dart';
import 'package:quan_thit/models/product.dart';
import 'package:quan_thit/models/user.dart';
import 'package:quan_thit/providers/pos_provider.dart';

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

  test('Fast Vietnamese diacritic & initials search matches dishes instantly', () {
    expect(removeVietnameseDiacritics('Ba chỉ nướng'), 'Ba chi nuong');
    expect(
      matchesFastSearch('bc', name: 'Ba chỉ nướng sốt Hàn'),
      isTrue,
    );
    expect(
      matchesFastSearch('lau', name: 'Lẩu Thái Tomyum hải sản'),
      isTrue,
    );
    expect(
      matchesFastSearch('xyz', name: 'Ba chỉ nướng sốt Hàn'),
      isFalse,
    );
  });

  test('Order model parses TAKEAWAY metadata accurately', () {
    final order = Order.fromJson(const {
      'id': 'ord-ta-1',
      'code': 'QT999001',
      'status': 'PENDING_PAYMENT',
      'orderType': 'TAKEAWAY',
      'takeawayCode': 'MV-01',
      'recipientName': 'Anh Minh',
      'recipientPhone': '0912345678',
      'packagingNote': 'Đóng hộp riêng • Ít cay',
      'subtotal': 145000,
      'total': 145000,
    });
    expect(order.isTakeaway, isTrue);
    expect(order.takeawayCode, 'MV-01');
    expect(order.recipientName, 'Anh Minh');
    expect(order.recipientPhone, '0912345678');
    expect(order.packagingNote, 'Đóng hộp riêng • Ít cay');
  });

  test('PosCartNotifier supports 1-tap +/- and takeaway packaging tags', () {
    final cart = PosCartNotifier();
    const dish = Product(
      id: 'custom-1',
      name: 'Bò tơ thêm',
      price: 50000,
    );
    cart.addProduct(dish);
    cart.addProduct(dish);
    expect(cart.state.itemCount, 2);
    expect(cart.state.total, 100000);

    cart.decrementProduct(dish.id);
    expect(cart.state.itemCount, 1);

    cart.startNewTakeaway();
    expect(cart.state.isTakeaway, isTrue);
    expect(cart.state.takeawayCode, isNotNull);
    cart.togglePackagingTag('Đóng hộp riêng');
    cart.togglePackagingTag('Ít cay');
    expect(cart.state.packagingNote, 'Đóng hộp riêng • Ít cay');
    cart.togglePackagingTag('Đóng hộp riêng');
    expect(cart.state.packagingNote, 'Ít cay');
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
