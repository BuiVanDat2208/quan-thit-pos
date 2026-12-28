import '../lib/screens/staff_screen.dart';
import 'dart:async';
import '../lib/core/api_client.dart';
import '../lib/providers/app_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../lib/core/settings.dart';
import '../lib/screens/login_screen.dart';

void main() {
  for (final platform in [TargetPlatform.iOS, TargetPlatform.android]) {
    for (final size in const [Size(320,568),Size(390,844),Size(430,932),Size(844,390)]) {
      testWidgets('Zalo private invitation $platform $size', (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = size;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        String? copied;
        Uri? opened;
        const message = 'Mã tạm: 12345678';
        await tester.pumpWidget(MaterialApp(
          theme: ThemeData(platform:platform,useMaterial3:true),
          home: MediaQuery(data:MediaQueryData(size:size,
            padding:const EdgeInsets.only(top:44,bottom:34),
            textScaler:TextScaler.linear(1.4)), child: Scaffold(body: ZaloInvitationDialog(
              name:'Nguyễn Thị Minh Anh',phone:'0900000000',body:message,
              until:DateTime.now().millisecondsSinceEpoch + 600000,
              copyText:(text) async { copied=text; },
              openProfile:(uri) async { opened=uri; return false; },
            ))),
        ));
        await tester.pumpAndSettle();
        expect(find.text(message), findsNothing);
        for (final label in ['1. Sao chép lời mời','2. Mở Zalo']) {
          final button = find.text(label);
          await tester.ensureVisible(button);
          await tester.pumpAndSettle();
          await tester.tap(button);
          await tester.pumpAndSettle();
        }
        expect(copied,message);
        expect(opened.toString(),'https://zalo.me/0900000000');
        expect(find.text(message),findsOneWidget);
        expect(tester.takeException(),isNull);
        await tester.pumpWidget(const SizedBox());
      });
    }
  }
  test('Slow logout cannot block or clear the next session', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final tokens = _Tokens()..access = 'old'..refresh = 'old-refresh';
    final api = _SlowApi(tokens);
    final container = ProviderContainer(overrides: [
      sharedPrefsProvider.overrideWithValue(prefs),
      tokenStoreProvider.overrideWithValue(tokens),
      apiClientProvider.overrideWithValue(api),
    ]);
    addTearDown(container.dispose);
    final done = container.read(authProvider.notifier).logout();
    expect(container.read(authProvider).initialized, isTrue);
    expect(container.read(authProvider).isAuthenticated, isFalse);
    expect(tokens.access, isNull);
    expect(tokens.refresh, isNull);
    expect(api.revoked, 'old');
    await done.timeout(const Duration(seconds: 2));
    tokens.access = 'new';
    api.pending.complete();
    await Future<void>.delayed(Duration.zero);
    expect(tokens.access, 'new');
  });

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

class _Tokens extends TokenStore {
  @override
  Future<void> clear() async {
    generation++;
    access = refresh = null;
  }
}

class _SlowApi extends ApiClient {
  _SlowApi(TokenStore tokens) : super(baseUrl: 'https://example.invalid',
    tokens: tokens, storeIdGetter: () => null, onAuthFailed: () {});
  final pending = Completer<void>();
  String? revoked;

  @override
  Future<void> revokeSession(String token) {
    revoked = token;
    return pending.future;
  }
}
