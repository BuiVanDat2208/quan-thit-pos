import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/screens/home_shell.dart';
import '../lib/providers/pos_provider.dart';
import '../lib/models/models.dart';

void main() {
  test('old tickets retain their rate after midnight and round once per bill', () {
    final cart = PosCartNotifier();
    addTearDown(cart.dispose);
    cart.previewDaily(10);
    cart.startNewTakeaway();
    final item = Product(id: 'a', name: 'A', price: 267000, unit: 'phần', trackStock: false);
    cart.addProduct(item);
    expect(cart.state.total, 240300);
    cart.loadFromTakeawayOrder(Order.fromJson({
      'id':'a1','code':'QT1','orderType':'TAKEAWAY','dailyPercent':10,
      'subtotal':267000,'discount':26700,'total':240300,
      'items':[{'productId':'a','name':'A','price':267000,'qty':1}]
    }));
    cart.previewDaily(0);
    cart.addProduct(Product(id: 'b', name: 'B', price: 10005, unit: 'phần', trackStock: false));
    expect(cart.state.total,249304);
    cart.startNewTakeaway();
    cart.addProduct(item);
    expect(cart.state.total,267000);
  });

  for (final size in const [Size(320,568), Size(375,667), Size(390,844),
      Size(393,852), Size(430,932), Size(440,956), Size(844,390)]) {
    for (final scale in [1.0,1.5]) {
      testWidgets('iOS daily offer screen $size scale $scale', (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = size;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        await tester.pumpWidget(ProviderScope(
          overrides: [dailyOfferProvider.overrideWith((ref) async =>
            <String,dynamic>{'day':'2026-12-27','percent':10})],
          child: MaterialApp(
            theme: ThemeData(platform: TargetPlatform.iOS, useMaterial3: true),
            home: MediaQuery(data: MediaQueryData(size: size,
              padding: const EdgeInsets.only(top:44,bottom:34),
              textScaler: TextScaler.linear(scale)), child: const DailyOfferScreen()),
          ),
        ));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).first, '10');
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(find.text('Dừng khuyến mại'), 80,
          scrollable: find.byType(Scrollable).first);
        expect(find.textContaining('Bill 100.000'), findsOneWidget);
        expect(tester.takeException(), isNull);
      });
    }
  }
}
