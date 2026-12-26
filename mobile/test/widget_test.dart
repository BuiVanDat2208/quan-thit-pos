import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:quan_thit/core/cloud_mirror_service.dart';
import 'package:quan_thit/core/local_db.dart';
import 'package:quan_thit/core/settings.dart';
import 'package:quan_thit/core/socket_service.dart';
import 'package:quan_thit/core/utils.dart';
import 'package:quan_thit/core/vietqr_local.dart';
import 'package:quan_thit/models/finance.dart';
import 'package:quan_thit/models/order.dart';
import 'package:quan_thit/models/product.dart';
import 'package:quan_thit/models/table_model.dart';
import 'package:quan_thit/models/user.dart';
import 'package:quan_thit/providers/pos_provider.dart';
import 'package:quan_thit/widgets/paid_bill_dialog.dart';
import 'package:shared_preferences/shared_preferences.dart';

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

  test('Fast Vietnamese diacritic & initials search matches grill dishes instantly', () {
    expect(removeVietnameseDiacritics('Ba chỉ bò Mỹ nướng'), 'Ba chi bo My nuong');
    expect(
      matchesFastSearch('bc', name: 'Ba chỉ bò Mỹ nướng'),
      isTrue,
    );
    expect(
      matchesFastSearch('nam', name: 'Nầm bò nướng bơ tỏi'),
      isTrue,
    );
    expect(
      matchesFastSearch('xyz', name: 'Ba chỉ bò Mỹ nướng'),
      isFalse,
    );
  });

  test('Outdoor area & LocalDb singleton keep clean non-demo baseline', () {
    expect(tableAreas, equals(const ['Ngoài sân']));
    expect(identical(LocalDb(), LocalDb.instance), isTrue);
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

  test('Outdoor table keeps sent food and only queues new servings', () {
    final table = DiningTable.fromJson(const {
      'id':'outside-01', 'name':'Bàn 01', 'area':'Ngoài sân', 'status':'OCCUPIED',
      'items':[
        {'lineId':'old','qty':2,'sentToKitchen':true,
         'product':{'id':'p1','name':'Ba chỉ nướng','price':95000}},
      ],
    });
    final cart = PosCartNotifier()..loadFromTable(table);
    addTearDown(cart.dispose);
    expect(cart.state.activeTableId, table.id);
    expect(cart.state.isTakeaway, isFalse);
    final dish = cart.state.items.first.product;
    cart.addProduct(dish);
    cart.addProduct(dish);
    expect(cart.state.items.length, 2);
    expect(cart.state.items.first.qty, 2);
    final ticket = cart.state.items.map((i) => i.toTableOrderItem())
        .where((i) => !i.sentToKitchen);
    expect(ticket.single.qty, 2);
    expect(cart.state.itemCount, 4);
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

  test('CashbookEntry and StaffPayroll compute and serialize accurately', () {
    final now = DateTime(2026, 12, 25, 10, 30);
    final entry = CashbookEntry(
      id: 'cb-1',
      type: 'EXPENSE',
      category: 'Mua thịt & nguyên liệu',
      amount: 1500000,
      method: 'CASH',
      personId: 'local-owner',
      personName: 'Bùi Văn Đạt',
      note: 'Ba chỉ bò Mỹ',
      date: now,
    );
    final roundTrip = CashbookEntry.fromDbMap(entry.toDbMap());
    expect(roundTrip.id, 'cb-1');
    expect(roundTrip.isExpense, isTrue);
    expect(roundTrip.amount, 1500000);
    expect(roundTrip.personName, 'Bùi Văn Đạt');

    final totalShift = StaffPayroll.computeTotalSalary(
      salaryType: 'THEO_CA',
      baseRate: 250000,
      workUnits: 20,
      bonus: 200000,
      allowance: 300000,
      advance: 500000,
      penalty: 100000,
    );
    expect(totalShift, 4900000);

    final totalFixed = StaffPayroll.computeTotalSalary(
      salaryType: 'CO_DINH',
      baseRate: 8000000,
      workUnits: 26,
      advance: 9000000,
    );
    expect(totalFixed, 0);

    final payroll = StaffPayroll(
      id: 'pay-2026-12-u1',
      userId: 'u1',
      staffName: 'Lê Thu Ngân',
      staffPhone: '0903333444',
      role: 'CASHIER',
      month: '2026-12',
      salaryType: 'THEO_CA',
      baseRate: 250000,
      workUnits: 10,
      totalSalary: 2500000,
    );
    final updated = payroll.copyWith(workUnits: 11);
    expect(updated.totalSalary, 2750000);
    final parsed = StaffPayroll.fromDbMap(updated.toDbMap());
    expect(parsed.workUnits, 11.0);
    expect(parsed.totalSalary, 2750000);
  });

  test('PaidBillDialog format helpers format bill code, badge, method, and time', () {
    expect(formatPaidBillCode('QT1005'), '#QT1005');
    expect(formatPaidBillCode('#QT1005'), '#QT1005');
    expect(formatPaidBillBadge(tableName: 'Bàn 03'), '🌿 Bàn 03');
    expect(formatPaidBillBadge(takeawayCode: 'MV01'), '🛍️ Mang về #MV01');
    expect(formatPaidBillBadge(takeawayCode: '#MV02'), '🛍️ Mang về #MV02');
    expect(
      formatPaidBillMethod(
        'VIETQR',
        bankInfo: 'MB Bank 6522082003 • BUI VAN DAT',
      ),
      'Chuyển khoản VietQR — MB Bank 6522082003 • BUI VAN DAT',
    );
    expect(formatPaidBillMethod('CASH'), 'Tiền mặt');
    expect(formatPaidBillMethod('CARD'), 'Thẻ');
    expect(
      formatPaidBillTime(DateTime(2026, 12, 25, 19, 45)),
      '19:45 25/12/2026',
    );
  });

  testWidgets('PaidBillDialog shows bill details and cancels auto-close on print', (tester) async {
    var printed = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () {
                  showPaidBillDialog(
                    context,
                    orderCode: 'QT1005',
                    amount: 390000,
                    method: 'VIETQR',
                    tableName: 'Bàn 03',
                    itemCount: 4,
                    bankInfo: 'MB Bank 6522082003 • BUI VAN DAT',
                    paidAt: DateTime(2026, 12, 25, 19, 45),
                    onPrint: () => printed = true,
                  );
                },
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('THANH TOÁN THÀNH CÔNG'), findsOneWidget);
    expect(find.text('SỐ BILL: #QT1005'), findsOneWidget);
    expect(find.text('🌿 Bàn 03'), findsOneWidget);
    expect(find.text('${fmtNum(390000)}đ'), findsOneWidget);
    expect(
      find.text('Chuyển khoản VietQR — MB Bank 6522082003 • BUI VAN DAT'),
      findsOneWidget,
    );
    expect(find.text('19:45 25/12/2026'), findsOneWidget);
    expect(find.text('4 món'), findsOneWidget);
    expect(find.text('Đóng (8s)'), findsOneWidget);

    await tester.pump(const Duration(seconds: 2));
    expect(find.text('Đóng (6s)'), findsOneWidget);

    await tester.ensureVisible(find.text('🖨️ In hóa đơn'));
    await tester.tap(find.text('🖨️ In hóa đơn'));
    await tester.pump();
    expect(printed, isTrue);
    expect(find.text('Đóng'), findsOneWidget);

    await tester.ensureVisible(find.text('Đóng'));
    await tester.tap(find.text('Đóng'));
    await tester.pumpAndSettle();
    expect(find.text('THANH TOÁN THÀNH CÔNG'), findsNothing);
  });

  testWidgets('PaidBillDialog auto-closes after 8s countdown', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: ElevatedButton(
              onPressed: () {
                showPaidBillDialog(
                  context,
                  orderCode: 'QT1006',
                  amount: 150000,
                  method: 'CASH',
                  takeawayCode: 'MV01',
                );
              },
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('SỐ BILL: #QT1006'), findsOneWidget);
    expect(find.text('🛍️ Mang về #MV01'), findsOneWidget);
    expect(find.text('Tiền mặt'), findsOneWidget);
    expect(find.text('Đóng (8s)'), findsOneWidget);

    await tester.pump(const Duration(seconds: 8));
    await tester.pumpAndSettle();

    expect(find.text('THANH TOÁN THÀNH CÔNG'), findsNothing);
  });

  test('AppSettings defaults to Render cloud server and auto-migrates legacy URLs', () async {
    expect(const AppSettings().cloudUrl, 'https://quan-thit-pos.onrender.com');
    expect(const AppSettings().serverUrl, 'https://quan-thit-pos.onrender.com');

    for (final legacy in <String?>[
      null,
      '',
      'https://api.quanthit.vn',
      'https://api.quanthit.vn/',
      'http://10.0.2.2:3000',
    ]) {
      SharedPreferences.setMockInitialValues(
        legacy == null ? <String, Object>{} : <String, Object>{'cloudUrl': legacy},
      );
      final prefs = await SharedPreferences.getInstance();
      final loaded = AppSettings.load(prefs);
      expect(loaded.cloudUrl, 'https://quan-thit-pos.onrender.com');
    }

    SharedPreferences.setMockInitialValues(<String, Object>{
      'cloudUrl': 'https://custom.quanthit.example.com',
    });
    final customPrefs = await SharedPreferences.getInstance();
    expect(
      AppSettings.load(customPrefs).cloudUrl,
      'https://custom.quanthit.example.com',
    );
  });

  test('SocketService exposes multi-device sync streams and DiningTable.fromJson works', () {
    final socket = SocketService();
    expect(socket.isConnected, isFalse);
    expect(socket.dataChangedStream.isBroadcast, isTrue);
    expect(socket.devicesOnlineStream.isBroadcast, isTrue);
    expect(socket.userPermissionsUpdatedStream.isBroadcast, isTrue);
    expect(socket.connectionStatusStream.isBroadcast, isTrue);
    socket.dispose();

    final table = DiningTable.fromJson(const {
      'id': 'tbl-1',
      'name': 'Bàn 01',
      'area': 'Ngoài sân',
      'status': 'OCCUPIED',
      'guestCount': 4,
      'discount': 10000,
      'items': [
        {
          'lineId': 'l1',
          'qty': 2,
          'product': {'id': 'p1', 'name': 'Ba chỉ nướng', 'price': 95000},
        },
      ],
    });
    expect(table.id, 'tbl-1');
    expect(table.isOccupied, isTrue);
    expect(table.totalItemCount, 2);
    expect(table.provisionalTotal, 180000);
  });

  test('LocalDb v9 & Cloud Mirror helpers compute dataScore and detect PostgreSQL accurately', () {
    expect(LocalDb.dbVersion, 9);
    expect(LocalDb.officialMenuCatalog.length, 32);

    // Owner-only fresh server snapshot must score 0
    final emptyServer = <String, dynamic>{
      'snapshot': <String, dynamic>{
        'users': [
          {'id': 'user-1', 'role': 'OWNER'},
        ],
        'products': <dynamic>[],
        'tables': <dynamic>[],
        'orders': <dynamic>[],
        'cashbook': <dynamic>[],
        'payrolls': <dynamic>[],
        'customers': <dynamic>[],
      },
      'mode': 'demo-persistent',
    };
    expect(computeSnapshotDataScore(emptyServer), 0);
    expect(isServerUsingPostgres(emptyServer), isFalse);

    // Populated snapshot computes exact formula:
    // (users.length - 1) + products + tables + orders + cashbook + payrolls + customers
    final populated = <String, dynamic>{
      'storage': 'postgresql',
      'snapshot': <String, dynamic>{
        'users': [
          {'id': 'user-1', 'role': 'OWNER'},
          {'id': 'user-2', 'role': 'CASHIER'},
          {'id': 'user-3', 'role': 'MANAGER'},
        ],
        'products': [
          {'id': 'p1'},
          {'id': 'p2'},
        ],
        'tables': [
          {'id': 't1'},
        ],
        'orders': [
          {'id': 'o1'},
          {'id': 'o2'},
          {'id': 'o3'},
        ],
        'cashbook': [
          {'id': 'cb1'},
        ],
        'payrolls': [
          {'id': 'pr1'},
        ],
        'customers': [
          {'id': 'c1'},
          {'id': 'c2'},
        ],
      },
    };
    expect(computeSnapshotDataScore(populated), 12);
    expect(isServerUsingPostgres(populated), isTrue);
    expect(
      extractSnapshotMap(populated)['products'],
      hasLength(2),
    );
    expect(computeSnapshotDataScore(<String, dynamic>{}), 0);
    expect(isServerUsingPostgres(<String, dynamic>{'postgres': true}), isTrue);
    expect(
      isServerUsingPostgres(<String, dynamic>{'storage': 'json-file'}),
      isFalse,
    );
  });
}
