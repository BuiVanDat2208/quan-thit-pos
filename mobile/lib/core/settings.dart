import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'vietqr_local.dart';

const String defaultCloudUrl = 'https://quan-thit-pos.onrender.com';

enum DeployMode { onprem, cloud }

class AppSettings {
  final DeployMode mode;
  final String onpremUrl;
  final String cloudUrl;
  final String? printerMac;
  final String? printerName;
  final bool paper80;
  final bool speakerEnabled;
  final bool autoPrint;
  final String bankBin;
  final String bankName;
  final String accountNo;
  final String accountName;
  final bool standaloneMode;
  final String standaloneRole;
  final String? standaloneUserId;

  const AppSettings({
    this.mode = DeployMode.cloud,
    this.onpremUrl = 'http://192.168.1.10:3000',
    this.cloudUrl = defaultCloudUrl,
    this.printerMac,
    this.printerName,
    this.paper80 = false,
    this.speakerEnabled = true,
    this.autoPrint = false,
    this.bankBin = defaultBankBin,
    this.bankName = defaultBankName,
    this.accountNo = defaultAccountNo,
    this.accountName = defaultAccountName,
    this.standaloneMode = false,
    this.standaloneRole = 'OWNER',
    this.standaloneUserId,
  });

  /// Địa chỉ gốc server (không có /api/v1).
  String get serverUrl {
    final u = (mode == DeployMode.onprem ? onpremUrl : cloudUrl).trim();
    return u.endsWith('/') ? u.substring(0, u.length - 1) : u;
  }

  AppSettings copyWith({
    DeployMode? mode,
    String? onpremUrl,
    String? cloudUrl,
    String? printerMac,
    String? printerName,
    bool? paper80,
    bool? speakerEnabled,
    bool? autoPrint,
    String? bankBin,
    String? bankName,
    String? accountNo,
    String? accountName,
    bool? standaloneMode,
    String? standaloneRole,
    String? standaloneUserId,
    bool clearStandaloneUserId = false,
  }) =>
      AppSettings(
        mode: mode ?? this.mode,
        onpremUrl: onpremUrl ?? this.onpremUrl,
        cloudUrl: cloudUrl ?? this.cloudUrl,
        printerMac: printerMac ?? this.printerMac,
        printerName: printerName ?? this.printerName,
        paper80: paper80 ?? this.paper80,
        speakerEnabled: speakerEnabled ?? this.speakerEnabled,
        autoPrint: autoPrint ?? this.autoPrint,
        bankBin: bankBin ?? this.bankBin,
        bankName: bankName ?? this.bankName,
        accountNo: accountNo ?? this.accountNo,
        accountName: accountName ?? this.accountName,
        standaloneMode: standaloneMode ?? this.standaloneMode,
        standaloneRole: standaloneRole ?? this.standaloneRole,
        standaloneUserId: clearStandaloneUserId
            ? null
            : (standaloneUserId ?? this.standaloneUserId),
      );

  static String _resolveCloudUrl(SharedPreferences p) {
    final raw = (p.getString('cloudUrl') ?? '').trim();
    final normalized =
        raw.endsWith('/') ? raw.substring(0, raw.length - 1) : raw;
    if (normalized.isEmpty ||
        normalized == 'https://api.quanthit.vn' ||
        normalized == 'http://10.0.2.2:3000') {
      if (raw != defaultCloudUrl) {
        unawaited(p.setString('cloudUrl', defaultCloudUrl));
      }
      return defaultCloudUrl;
    }
    return normalized;
  }

  static AppSettings load(SharedPreferences p) => AppSettings(
        mode: p.getString('mode') == 'onprem' ? DeployMode.onprem : DeployMode.cloud,
        onpremUrl: p.getString('onpremUrl') ?? const AppSettings().onpremUrl,
        cloudUrl: _resolveCloudUrl(p),
        printerMac: p.getString('printerMac'),
        printerName: p.getString('printerName'),
        paper80: p.getBool('paper80') ?? false,
        speakerEnabled: p.getBool('speakerEnabled') ?? true,
        autoPrint: p.getBool('autoPrint') ?? false,
        bankBin: p.getString('bankBin') ?? defaultBankBin,
        bankName: p.getString('bankName') ?? defaultBankName,
        accountNo: p.getString('accountNo') ?? defaultAccountNo,
        accountName: p.getString('accountName') ?? defaultAccountName,
        standaloneMode: p.getBool('standaloneMode') ?? false,
        standaloneRole: p.getString('standaloneRole') ?? 'OWNER',
        standaloneUserId: p.getString('standaloneUserId'),
      );

  Future<void> save(SharedPreferences p) async {
    await p.setString('mode', mode.name);
    await p.setString('onpremUrl', onpremUrl);
    await p.setString('cloudUrl', cloudUrl);
    if (printerMac != null) await p.setString('printerMac', printerMac!);
    if (printerName != null) await p.setString('printerName', printerName!);
    await p.setBool('paper80', paper80);
    await p.setBool('speakerEnabled', speakerEnabled);
    await p.setBool('autoPrint', autoPrint);
    await p.setString('bankBin', bankBin);
    await p.setString('bankName', bankName);
    await p.setString('accountNo', accountNo);
    await p.setString('accountName', accountName);
    await p.setBool('standaloneMode', standaloneMode);
    await p.setString('standaloneRole', standaloneRole);
    if (standaloneUserId != null) {
      await p.setString('standaloneUserId', standaloneUserId!);
    } else {
      await p.remove('standaloneUserId');
    }
  }
}

final sharedPrefsProvider = Provider<SharedPreferences>((_) => throw UnimplementedError('override in main'));

class SettingsNotifier extends StateNotifier<AppSettings> {
  SettingsNotifier(this._prefs) : super(AppSettings.load(_prefs));
  final SharedPreferences _prefs;

  Future<void> update(AppSettings s) async {
    state = s;
    await s.save(_prefs);
  }
}

final settingsProvider = StateNotifierProvider<SettingsNotifier, AppSettings>(
    (ref) => SettingsNotifier(ref.watch(sharedPrefsProvider)));
