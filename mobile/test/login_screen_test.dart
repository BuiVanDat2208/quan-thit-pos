import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../lib/core/settings.dart';
import '../lib/screens/login_screen.dart';

void main() {
  for (final size in const [Size(320,568),Size(375,667),Size(390,844),
      Size(393,852),Size(430,932),Size(440,956),Size(844,390)]) {
    for (final scale in [1.0,1.5]) {
      testWidgets('Remembered login and switch account $size at $scale', (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = size;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final key = 'pos.phone:${const AppSettings().serverUrl}';
        SharedPreferences.setMockInitialValues({key:'0900001234'});
        final prefs = await SharedPreferences.getInstance();
        await tester.pumpWidget(ProviderScope(
          overrides:[sharedPrefsProvider.overrideWithValue(prefs)],
          child:MaterialApp(
            theme:ThemeData(platform:TargetPlatform.iOS,useMaterial3:true),
            home: MediaQuery(data:MediaQueryData(size:size,
              padding:const EdgeInsets.only(top:44,bottom:34),
              textScaler:TextScaler.linear(scale)),child:const LoginScreen()),
          ),
        ));
        await tester.pumpAndSettle();
        expect(find.textContaining('Offline'),findsNothing);
        expect(find.textContaining('1234'),findsOneWidget);
        expect(find.byType(TextFormField),findsOneWidget);
        await tester.ensureVisible(find.text('Đổi tài khoản'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Đổi tài khoản'));
        await tester.pumpAndSettle();
        expect(prefs.containsKey(key),isFalse);
        expect(find.byType(TextFormField),findsNWidgets(2));
        expect(tester.takeException(),isNull);
      });
    }
  }
}
