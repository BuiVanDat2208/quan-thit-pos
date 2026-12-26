import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../lib/core/settings.dart';
import '../lib/providers/notification_provider.dart';

void main() {
  test('Read and clear survive restart, replay and a new payment',() async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    ProviderContainer device()=>ProviderContainer(overrides:[sharedPrefsProvider.overrideWithValue(prefs)]);
    const payment={'id':'one','type':'PAYMENT_RECEIVED','receipt':'Bún 2 × 40.000 đ','title':'Bill'};
    var app = device();
    await app.read(notificationProvider.notifier).hydrateFromServer([payment]);
    expect(app.read(notificationProvider).unreadCount,1);
    await app.read(notificationProvider.notifier).markAllRead();
    app.dispose();
    app=device();
    await app.read(notificationProvider.notifier).hydrateFromServer([payment]);
    expect(app.read(notificationProvider).unreadCount,0);
    expect(app.read(notificationProvider).items.single.receipt,payment['receipt']);
    await app.read(notificationProvider.notifier).clearAll();
    app.dispose();
    app=device();
    await app.read(notificationProvider.notifier).hydrateFromServer([payment,{...payment,'id':'two'}]);
    expect(app.read(notificationProvider).items.single.id,'two');
    expect(app.read(notificationProvider).unreadCount,1);
    await app.read(notificationProvider.notifier).hydrateFromServer([],['two']);
    expect(app.read(notificationProvider).items,isEmpty);
    app.dispose();
  });
}
