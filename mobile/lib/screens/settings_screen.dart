import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:print_bluetooth_thermal/print_bluetooth_thermal.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/app_updater_service.dart';
import '../core/bank_notification_bridge.dart';
import '../core/cloud_mirror_service.dart';
import '../core/local_db.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../core/vietqr_local.dart';
import '../models/einvoice.dart';
import '../providers/app_providers.dart';
import '../providers/einvoice_provider.dart';
import '../providers/live_money_provider.dart';
import '../providers/notification_provider.dart';
import '../providers/pos_provider.dart';
import '../providers/tables_provider.dart';
import '../widgets/server_config_dialog.dart';
import '../widgets/update_dialog.dart';
import 'einvoice_screen.dart';

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _scanning = false;
  bool _printerBusy = false;
  bool _checkingUpdate = false;
  bool _bgAutoUpdate = true;
  bool _bankListenerGranted = false;
  AppVersionInfo? _appVersion;
  List<BluetoothInfo> _devices = [];

  @override
  void initState() {
    super.initState();
    _loadAppVersion();
    _loadBgAutoUpdate();
    _loadBankListenerStatus();
    Future.microtask(() {
      if (!mounted) return;
      if (ref.read(authProvider).user?.isManagerOrOwner == true) {
        ref.read(cloudMirrorProvider.notifier).loadLocalStatus(
              probeServer: !ref.read(settingsProvider).standaloneMode,
            );
      }
    });
  }

  Future<void> _loadBankListenerStatus() async {
    if (!BankNotificationBridge.instance.isSupported) return;
    final granted =
        await BankNotificationBridge.instance.isNotificationAccessGranted();
    if (mounted) setState(() => _bankListenerGranted = granted);
  }

  Future<void> _syncOrRestoreCloudMirror() async {
    final settings = ref.read(settingsProvider);
    if (settings.standaloneMode) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Đang ở chế độ Offline — chuyển sang Online để đồng bộ bản sao lưu lên máy chủ.',
          ),
        ),
      );
      return;
    }

    final result = await ref
        .read(cloudMirrorProvider.notifier)
        .syncOrAutoRestore(manual: true);
    if (!mounted) return;

    if (result.action == CloudMirrorAction.restored) {
      await ref.read(productsProvider.notifier).load();
      await ref.read(customersProvider.notifier).load();
      await ref.read(tablesProvider.notifier).load();
      await ref.read(takeawayOrdersProvider.notifier).load();
      await ref.read(liveMoneyProvider.notifier).refresh();
      await ref.read(notificationProvider.notifier).load();
      await ref.read(einvoiceProvider.notifier).loadRecords();
      await ref.read(syncProvider.notifier).refreshPendingCount();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          duration: const Duration(seconds: 5),
          content: Text(
            result.message ??
                '♻️ Đã tự động khôi phục dữ liệu cũ sau khi máy chủ cập nhật!',
          ),
        ),
      );
    } else if (result.action == CloudMirrorAction.backedUp) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.green.shade700,
          content: Text(
            result.message ?? '✅ Đã đồng bộ bản sao lưu từ máy chủ!',
          ),
        ),
      );
    } else if (result.action == CloudMirrorAction.error) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.red.shade700,
          content: Text(
            'Không thể đồng bộ bản sao lưu: ${result.message ?? 'Lỗi kết nối'}',
          ),
        ),
      );
    } else if (result.message != null && result.message!.isNotEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(result.message!)),
      );
    }
  }

  Future<void> _loadBgAutoUpdate() async {
    try {
      final enabled =
          await AppUpdaterService.instance.getBackgroundAutoUpdate();
      if (mounted) {
        setState(() => _bgAutoUpdate = enabled);
      }
    } catch (_) {}
  }

  Future<void> _toggleBgAutoUpdate(bool value) async {
    setState(() => _bgAutoUpdate = value);
    try {
      final saved =
          await AppUpdaterService.instance.setBackgroundAutoUpdate(value);
      if (mounted) {
        setState(() => _bgAutoUpdate = saved);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              saved
                  ? 'Đã bật tự động tải ngầm bản cập nhật khi tắt màn hình.'
                  : 'Đã tắt tự động tải ngầm bản cập nhật.',
            ),
          ),
        );
      }
    } catch (_) {}
  }

  Future<void> _loadAppVersion() async {
    try {
      final info = await AppUpdaterService.instance.getCurrentVersionInfo();
      if (mounted) {
        setState(() => _appVersion = info);
      }
    } catch (_) {
      // Bỏ qua nếu nền tảng chưa cung cấp PackageInfo
    }
  }

  Future<void> _checkForUpdateManually() async {
    if (_checkingUpdate) return;
    setState(() => _checkingUpdate = true);
    try {
      final preDownloaded =
          await AppUpdaterService.instance.getPreDownloadedUpdate();
      final currentInfo =
          await AppUpdaterService.instance.getCurrentVersionInfo();
      if (preDownloaded != null &&
          preDownloaded.buildNumber > currentInfo.buildNumber &&
          mounted) {
        setState(() => _appVersion = currentInfo);
        final readyResult = AppUpdateCheckResult(
          currentVersion: currentInfo.version,
          currentBuildNumber: currentInfo.buildNumber,
          remote: AppUpdateInfo(
            version: preDownloaded.version,
            buildNumber: preDownloaded.buildNumber,
            apkUrl: '',
            notes: preDownloaded.notes,
            publishedAt: '',
          ),
        );
        await showUpdateDialog(
          context,
          readyResult,
          preDownloadedApkPath: preDownloaded.path,
        );
        return;
      }

      final result = await AppUpdaterService.instance.checkForUpdate();
      if (!mounted) return;
      setState(() {
        _appVersion = AppVersionInfo(
          version: result.currentVersion,
          buildNumber: result.currentBuildNumber,
        );
      });
      if (result.hasUpdate) {
        await showUpdateDialog(context, result);
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Colors.green,
            content: Text('✅ Bạn đang dùng phiên bản mới nhất!'),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: Colors.red.shade700,
          content: Text('Không kiểm tra được cập nhật: ${apiErrorMessage(e)}'),
        ),
      );
    } finally {
      if (mounted) setState(() => _checkingUpdate = false);
    }
  }

  /// Hộp thoại xác nhận mật khẩu riêng Chủ sở hữu để xóa toàn bộ dữ liệu (chỉ giữ Chủ sở hữu).
  Future<void> _showFactoryResetDialog() async {
    final passCtrl = TextEditingController();
    bool obscure = true;
    bool busy = false;
    String? errText;

    final confirmed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Row(
            children: [
              Icon(Icons.delete_forever_rounded, color: Colors.red.shade700),
              const SizedBox(width: 8),
              const Expanded(
                child: Text(
                  'Xóa toàn bộ dữ liệu?',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
                ),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.red.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.red.shade200),
                  ),
                  child: Text(
                    'Thao tác này sẽ XÓA SẠCH toàn bộ món ăn, sơ đồ bàn, nhân viên, khách hàng, đơn hàng, thu chi, bảng lương, HĐĐT & thông báo.\n'
                    'CHỈ GIỮ LẠI duy nhất tài khoản & mật khẩu Chủ sở hữu.',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: Colors.red.shade900,
                      height: 1.4,
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: passCtrl,
                  obscureText: obscure,
                  autofocus: true,
                  decoration: InputDecoration(
                    labelText: 'Mật khẩu riêng Chủ sở hữu',
                    prefixIcon: const Icon(Icons.vpn_key_outlined),
                    border: const OutlineInputBorder(),
                    suffixIcon: IconButton(
                      icon: Icon(
                        obscure ? Icons.visibility : Icons.visibility_off,
                      ),
                      onPressed: () => setDlg(() => obscure = !obscure),
                    ),
                  ),
                ),
                if (errText != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    errText!,
                    style: TextStyle(
                      color: Theme.of(ctx).colorScheme.error,
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: busy ? null : () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: Colors.red.shade700,
              ),
              onPressed: busy
                  ? null
                  : () async {
                      final password = passCtrl.text;
                      if (password.isEmpty) {
                        setDlg(
                          () => errText = 'Vui lòng nhập mật khẩu riêng Chủ sở hữu',
                        );
                        return;
                      }
                      setDlg(() {
                        busy = true;
                        errText = null;
                      });
                      try {
                        final settings = ref.read(settingsProvider);
                        bool serverVerified = false;
                        if (!settings.standaloneMode) {
                          try {
                            await ref.read(apiClientProvider).post(
                              '/admin/reset-data',
                              {'password': password},
                            );
                            serverVerified = true;
                          } catch (e) {
                            if (!isNetworkError(e)) {
                              throw Exception(apiErrorMessage(e));
                            }
                          }
                        }
                        if (!serverVerified) {
                          final validLocal = await LocalDb.instance
                              .verifyOwnerPassword(password);
                          if (!validLocal) {
                            throw Exception(
                              'Mật khẩu riêng Chủ sở hữu không đúng!',
                            );
                          }
                        }

                        await LocalDb.instance.resetAllDataKeepOwner();
                        await ref
                            .read(cloudMirrorProvider.notifier)
                            .clearLocalMirror();
                        ref.read(posCartProvider.notifier).clear();
                        await ref.read(productsProvider.notifier).load();
                        await ref.read(customersProvider.notifier).load();
                        await ref.read(tablesProvider.notifier).load();
                        await ref.read(takeawayOrdersProvider.notifier).load();
                        await ref
                            .read(notificationProvider.notifier)
                            .clearAll();
                        await ref.read(liveMoneyProvider.notifier).refresh();
                        await ref
                            .read(einvoiceProvider.notifier)
                            .loadRecords();
                        await ref
                            .read(syncProvider.notifier)
                            .refreshPendingCount();

                        if (ctx.mounted) Navigator.of(ctx).pop(true);
                      } catch (e) {
                        setDlg(() {
                          busy = false;
                          errText = e
                              .toString()
                              .replaceFirst(RegExp(r'^Exception:\s*'), '');
                        });
                      }
                    },
              child: busy
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Text('Xác nhận xóa sạch'),
            ),
          ],
        ),
      ),
    );

    passCtrl.dispose();

    if (confirmed == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: Colors.green,
          duration: Duration(seconds: 4),
          content: Text(
            '✅ Đã xóa toàn bộ dữ liệu — Chỉ giữ lại tài khoản Chủ sở hữu!',
          ),
        ),
      );
    }
  }

  Future<void> _scanPrinters() async {
    setState(() => _scanning = true);
    try {
      final list = await ref.read(printerServiceProvider).getPairedDevices();
      setState(() => _devices = list);
      if (list.isEmpty && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Không tìm thấy thiết bị Bluetooth đã ghép nối'),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Lỗi quét Bluetooth: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _scanning = false);
    }
  }

  Future<void> _connectPrinter(BluetoothInfo device) async {
    setState(() => _printerBusy = true);
    final ok = await ref.read(printerServiceProvider).connect(device.macAdress);
    if (ok) {
      final cur = ref.read(settingsProvider);
      await ref.read(settingsProvider.notifier).update(
            cur.copyWith(
              printerMac: device.macAdress,
              printerName: device.name,
            ),
          );
    }
    if (mounted) {
      setState(() => _printerBusy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            ok
                ? 'Đã kết nối máy in: ${device.name}'
                : 'Không kết nối được ${device.name}',
          ),
        ),
      );
    }
  }

  Future<void> _testPrint() async {
    final s = ref.read(settingsProvider);
    setState(() => _printerBusy = true);
    final ok = await ref.read(printerServiceProvider).printTest(
          paper80: s.paper80,
          macAddress: s.printerMac,
        );
    if (mounted) {
      setState(() => _printerBusy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            ok ? 'Đã in thử thành công' : 'In thử thất bại — kiểm tra máy in',
          ),
        ),
      );
    }
  }

  Future<void> _showStaticQrStandee() async {
    final s = ref.read(settingsProvider);
    final staticQr = buildStaticVietQr(
      bankBin: s.bankBin,
      bankName: s.bankName,
      accountNo: s.accountNo,
      accountName: s.accountName,
    );
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text(
          'Mã QR Tĩnh tại quầy • Quan Thit',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: Theme.of(context).colorScheme.primary,
                  width: 1.5,
                ),
              ),
              child: QrImageView(
                data: staticQr.qrString,
                version: QrVersions.auto,
                size: 220,
                backgroundColor: Colors.white,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              '${s.bankName} (${s.bankBin})',
              style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
            ),
            const SizedBox(height: 2),
            Text(
              'STK: ${s.accountNo}',
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 16,
                color: Theme.of(context).colorScheme.primary,
              ),
            ),
            Text(
              s.accountName,
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 6),
            const Text(
              'Chuẩn EMVCo NAPAS 247 (Tĩnh) — Khách quét và nhập số tiền bất kỳ.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: Colors.black54),
            ),
          ],
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Đóng'),
          ),
        ],
      ),
    );
  }

  Future<void> _editVietQrAccount() async {
    final s = ref.read(settingsProvider);
    final binCtrl = TextEditingController(text: s.bankBin);
    final bankNameCtrl = TextEditingController(text: s.bankName);
    final accNoCtrl = TextEditingController(text: s.accountNo);
    final accNameCtrl = TextEditingController(text: s.accountName);

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Tài khoản VietQR nhận tiền'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: bankNameCtrl,
                decoration: const InputDecoration(
                  labelText: 'Tên ngân hàng (VD: MB Bank)',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: binCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                  labelText: 'Mã BIN ngân hàng (VD: 970422)',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: accNoCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                  labelText: 'Số tài khoản',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: accNameCtrl,
                textCapitalization: TextCapitalization.characters,
                decoration: const InputDecoration(
                  labelText: 'Tên chủ tài khoản (không dấu)',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () {
              binCtrl.text = defaultBankBin;
              bankNameCtrl.text = defaultBankName;
              accNoCtrl.text = defaultAccountNo;
              accNameCtrl.text = defaultAccountName;
            },
            child: const Text('Mặc định MB'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Hủy'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Lưu'),
          ),
        ],
      ),
    );

    if (ok == true) {
      final newBin =
          binCtrl.text.trim().isEmpty ? defaultBankBin : binCtrl.text.trim();
      final newBankName = bankNameCtrl.text.trim().isEmpty
          ? defaultBankName
          : bankNameCtrl.text.trim();
      final newAccNo = accNoCtrl.text.trim().isEmpty
          ? defaultAccountNo
          : accNoCtrl.text.trim();
      final newAccName = accNameCtrl.text.trim().isEmpty
          ? defaultAccountName
          : accNameCtrl.text.trim().toUpperCase();

      await ref.read(settingsProvider.notifier).update(
            s.copyWith(
              bankBin: newBin,
              bankName: newBankName,
              accountNo: newAccNo,
              accountName: newAccName,
            ),
          );
      await ref.read(notificationProvider.notifier).notify(
            'Đã cập nhật tài khoản VietQR',
            '$newBankName ($newBin) • $newAccNo — $newAccName',
            type: 'info',
          );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Đã lưu tài khoản VietQR nhận tiền')),
        );
      }
    }

    binCtrl.dispose();
    bankNameCtrl.dispose();
    accNoCtrl.dispose();
    accNameCtrl.dispose();
  }

  Future<void> _openMbBankAutoListenerDialog() async {
    final s = ref.read(settingsProvider);
    final user = ref.read(authProvider).user;
    final token = ref.read(tokenStoreProvider).access;
    final isOwnerOrMgr = user?.isManagerOrOwner ?? false;
    final apiBase =
        '${s.serverUrl.trim().replaceAll(RegExp(r'/+$'), '')}/api/v1';

    await BankNotificationBridge.instance.syncConfig(
      apiBaseUrl: apiBase,
      accessToken: token,
      isOwnerOrManager: isOwnerOrMgr,
      enabled: !s.standaloneMode,
    );

    bool granted = await BankNotificationBridge.instance.isNotificationAccessGranted();
    List<Map<String, String>> events = await BankNotificationBridge.instance.getRecentEvents();
    if (mounted) setState(() => _bankListenerGranted = granted);
    if (!mounted) return;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('🏦 Tự đóng bill từ App MB Bank'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: granted ? Colors.green.shade50 : Colors.amber.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(
                      color: granted ? Colors.green.shade200 : Colors.amber.shade300,
                    ),
                  ),
                  child: Text(
                    granted
                        ? '✅ ĐÃ KÍCH HOẠT! Không cần đăng ký SePay. Mỗi khi App MB Bank trên máy Chủ quán báo "+...đ" (kể cả tắt màn hình), bill sẽ tự đóng ngay trên mọi máy nhân viên (Android + iPhone + Web)!'
                        : 'Chỉ cần bật quyền "Truy cập thông báo" cho Quán Thịt POS 1 lần duy nhất. Không cần đăng ký SePay hay nhập API Key!',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: granted ? Colors.green.shade900 : Colors.amber.shade900,
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: () async {
                    await BankNotificationBridge.instance.openNotificationAccessSettings();
                  },
                  icon: Icon(granted ? Icons.check_circle_outline : Icons.notifications_active),
                  label: Text(
                    granted
                        ? 'Mở lại cài đặt quyền thông báo'
                        : '⚡ Bật quyền đọc thông báo MB Bank (1 chạm)',
                  ),
                ),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () async {
                    final g = await BankNotificationBridge.instance.isNotificationAccessGranted();
                    final ev = await BankNotificationBridge.instance.getRecentEvents();
                    if (mounted) setState(() => _bankListenerGranted = g);
                    setDlg(() {
                      granted = g;
                      events = ev;
                    });
                  },
                  icon: const Icon(Icons.refresh, size: 18),
                  label: const Text('Kiểm tra trạng thái'),
                ),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () async {
                    final msg = await BankNotificationBridge.instance.simulateMbBankNotification(
                      amount: 2000,
                      content: 'MBVCB.TEST.QT1001',
                      accountNo: s.accountNo,
                    );
                    final ev = await BankNotificationBridge.instance.getRecentEvents();
                    setDlg(() => events = ev);
                    if (ctx.mounted) {
                      ScaffoldMessenger.of(ctx).showSnackBar(
                        SnackBar(content: Text(msg)),
                      );
                    }
                  },
                  icon: const Icon(Icons.science_outlined, size: 18),
                  label: const Text('🧪 Test kết nối máy chủ (2.000đ)'),
                ),
                const SizedBox(height: 12),
                if (events.isNotEmpty) ...[
                  const Text(
                    '📡 Biến động MB Bank app vừa bắt được:',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  ...events.take(4).map(
                    (e) => Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text(
                        '• [${e['at']}] ${e['message']}',
                        style: const TextStyle(fontSize: 11.5),
                      ),
                    ),
                  ),
                ] else
                  Text(
                    '📡 Chưa có thông báo ngân hàng nào. Sau khi bật quyền và có tiền vào App MB Bank, lịch sử sẽ hiện ngay tại đây.',
                    style: TextStyle(fontSize: 11.5, color: Colors.grey.shade700),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Đóng'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _configureAutoWebhook() async {
    final s = ref.read(settingsProvider);
    if (s.standaloneMode) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Cần bật chế độ Online (Đồng bộ Cloud) để nhận Webhook ngân hàng tự động.'),
        ),
      );
      return;
    }

    String webhookUrl = 'https://quan-thit-pos.onrender.com/api/v1/webhooks/sepay';
    bool configured = false;
    String? defaultAccId;
    List<Map<String, dynamic>> recentLogs = [];
    final secretCtrl = TextEditingController();

    try {
      final api = ref.read(apiClientProvider);
      final statusRes = await api.get('/bank-accounts/webhook-status');
      final st = asMap(statusRes.data);
      configured = st['configured'] == true;
      final url = (st['webhookUrl'] ?? '').toString().trim();
      if (url.isNotEmpty) webhookUrl = url;
      recentLogs = unwrapList(st['recentLogs']).map((e) => asMap(e)).toList();

      final listRes = await api.get('/bank-accounts');
      final list = unwrapList(listRes.data).map((e) => asMap(e)).toList();
      final def = list.firstWhere(
        (b) => b['isDefault'] == true,
        orElse: () => list.isNotEmpty ? list.first : <String, dynamic>{},
      );
      if ((def['id'] ?? '').toString().isNotEmpty) {
        defaultAccId = def['id'].toString();
      }
    } catch (_) {}

    if (!mounted) {
      secretCtrl.dispose();
      return;
    }

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('⚡ Tự động hoàn tất bill khi CK'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: configured ? Colors.green.shade50 : Colors.amber.shade50,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: configured ? Colors.green.shade200 : Colors.amber.shade200,
                  ),
                ),
                child: Text(
                  configured
                      ? '✅ Đã kích hoạt! Khi khách chuyển khoản đúng STK & nội dung QR, bill sẽ tự động đóng trên mọi máy nhân viên.'
                      : 'Chưa gắn API Key. Đăng ký miễn phí tại my.sepay.vn (hỗ trợ MB Bank), dán Link Webhook và API Key bên dưới để bill tự đóng ngay khi tiền vào.',
                  style: TextStyle(
                    fontSize: 12.5,
                    color: configured ? Colors.green.shade900 : Colors.amber.shade900,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              const Text(
                '1. Link Webhook (dán vào SePay):',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 4),
              InkWell(
                onTap: () {
                  Clipboard.setData(ClipboardData(text: webhookUrl));
                  ScaffoldMessenger.of(ctx).showSnackBar(
                    const SnackBar(content: Text('Đã sao chép Link Webhook!')),
                  );
                },
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: Colors.grey.shade100,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Colors.grey.shade300),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          webhookUrl,
                          style: const TextStyle(fontSize: 11.5, fontFamily: 'monospace'),
                        ),
                      ),
                      const Icon(Icons.copy, size: 16),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: secretCtrl,
                decoration: const InputDecoration(
                  labelText: '2. Mã API Key / Webhook Secret (tối thiểu 8 ký tự)',
                  hintText: 'Nhập mã API Key từ SePay / Casso...',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
              ),
              const SizedBox(height: 6),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: () {
                    final autoKey =
                        'QT${DateTime.now().millisecondsSinceEpoch.toRadixString(36).toUpperCase()}VIP';
                    secretCtrl.text = autoKey;
                    final fullLink = '$webhookUrl?key=$autoKey';
                    Clipboard.setData(ClipboardData(text: fullLink));
                    ScaffoldMessenger.of(ctx).showSnackBar(
                      const SnackBar(
                        content: Text(
                          '⚡ Đã tạo mã & sao chép Link Webhook trọn gói (bấm Lưu cấu hình rồi dán vào my.sepay.vn)!',
                        ),
                      ),
                    );
                  },
                  icon: const Icon(Icons.auto_fix_high, size: 16),
                  label: const Text('Tự tạo & Copy Link trọn gói'),
                ),
              ),
              const SizedBox(height: 10),
              if (recentLogs.isNotEmpty) ...[
                const Text(
                  '📡 Lịch sử Webhook gần nhất:',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 4),
                ...recentLogs.take(3).map((log) {
                  final st = (log['status'] ?? '').toString();
                  final reason = (log['reason'] ?? '').toString();
                  final amt = asInt(log['amount']);
                  final prefix = st == 'MATCHED'
                      ? '✅'
                      : st == 'AUTH_FAILED'
                          ? '🔒'
                          : '⚠️';
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Text(
                      '$prefix ${amt > 0 ? '+${fmtMoney(amt)} • ' : ''}$reason',
                      style: const TextStyle(fontSize: 11.5),
                    ),
                  );
                }),
              ] else
                Text(
                  '📡 Chưa có tín hiệu từ SePay/Casso gửi về máy chủ. Hãy gắn Link Webhook & API Key tại my.sepay.vn.',
                  style: TextStyle(fontSize: 11.5, color: Colors.grey.shade700),
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Đóng'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Lưu cấu hình'),
          ),
        ],
      ),
    );

    final secret = secretCtrl.text.trim();
    secretCtrl.dispose();

    if (saved == true && mounted) {
      if (secret.length < 8) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('API Key cần tối thiểu 8 ký tự để bảo mật.'),
          ),
        );
        return;
      }
      try {
        final api = ref.read(apiClientProvider);
        if (defaultAccId != null) {
          await api.patch('/bank-accounts/$defaultAccId', {
            'provider': 'SEPAY',
            'webhookProvider': 'SEPAY',
            'webhookSecret': secret,
          });
        } else {
          await api.post('/bank-accounts', {
            'bankBin': s.bankBin,
            'bankName': s.bankName,
            'accountNo': s.accountNo,
            'accountName': s.accountName,
            'isDefault': true,
            'provider': 'SEPAY',
            'webhookProvider': 'SEPAY',
            'webhookSecret': secret,
          });
        }
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: Colors.green.shade700,
              content: const Text(
                '✅ Đã lưu API Key! Từ giờ khách chuyển khoản xong bill sẽ tự hoàn tất.',
              ),
            ),
          );
        }
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Lưu thất bại: ${apiErrorMessage(e)}')),
          );
        }
      }
    }
  }

  Future<void> _testPhoneNotification() async {
    final s = ref.read(settingsProvider);
    await SystemNotificationService.instance.showPaymentAlert(
      amount: 150000,
      orderCode: 'QT1005',
      tableName: 'Bàn 03',
      method: s.bankName,
      accountNo: s.accountNo,
    );
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: Colors.green,
          content: Text(
            'Đã gửi thông báo nổi lên thanh trạng thái điện thoại!',
          ),
        ),
      );
    }
  }

  Future<void> _showChangeOwnerPasswordDialog() async {
    final currentCtrl = TextEditingController();
    final newCtrl = TextEditingController();
    final confirmCtrl = TextEditingController();
    bool obscureCur = true;
    bool obscureNew = true;
    bool busy = false;
    String? errText;

    final ok = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Row(
            children: [
              Icon(Icons.lock_person_rounded),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Đổi mật khẩu riêng Chủ sở hữu',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                ),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: currentCtrl,
                  obscureText: obscureCur,
                  decoration: InputDecoration(
                    labelText: 'Mật khẩu hiện tại',
                    hintText: 'Mặc định: 123456',
                    border: const OutlineInputBorder(),
                    suffixIcon: IconButton(
                      icon: Icon(
                        obscureCur ? Icons.visibility : Icons.visibility_off,
                      ),
                      onPressed: () => setDlg(() => obscureCur = !obscureCur),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: newCtrl,
                  obscureText: obscureNew,
                  decoration: InputDecoration(
                    labelText: 'Mật khẩu mới (tối thiểu 6 ký tự)',
                    border: const OutlineInputBorder(),
                    suffixIcon: IconButton(
                      icon: Icon(
                        obscureNew ? Icons.visibility : Icons.visibility_off,
                      ),
                      onPressed: () => setDlg(() => obscureNew = !obscureNew),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: confirmCtrl,
                  obscureText: obscureNew,
                  decoration: const InputDecoration(
                    labelText: 'Xác nhận mật khẩu mới',
                    border: OutlineInputBorder(),
                  ),
                ),
                if (errText != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    errText!,
                    style: TextStyle(
                      color: Theme.of(ctx).colorScheme.error,
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: busy ? null : () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: busy
                  ? null
                  : () async {
                      final curPass = currentCtrl.text;
                      final newPass = newCtrl.text;
                      final confirmPass = confirmCtrl.text;
                      if (curPass.isEmpty) {
                        setDlg(() => errText = 'Vui lòng nhập mật khẩu hiện tại');
                        return;
                      }
                      if (newPass.length < 6) {
                        setDlg(() => errText = 'Mật khẩu mới cần ít nhất 6 ký tự');
                        return;
                      }
                      if (newPass != confirmPass) {
                        setDlg(() => errText = 'Xác nhận mật khẩu mới không khớp');
                        return;
                      }
                      setDlg(() {
                        busy = true;
                        errText = null;
                      });
                      try {
                        await ref
                            .read(authProvider.notifier)
                            .changeOwnerPassword(curPass, newPass);
                        if (ctx.mounted) Navigator.of(ctx).pop(true);
                      } catch (e) {
                        setDlg(() {
                          busy = false;
                          errText = e
                              .toString()
                              .replaceFirst(RegExp(r'^Exception:\s*'), '');
                        });
                      }
                    },
              child: busy
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Text('Lưu mật khẩu'),
            ),
          ],
        ),
      ),
    );

    currentCtrl.dispose();
    newCtrl.dispose();
    confirmCtrl.dispose();

    if (ok == true) {
      await ref.read(notificationProvider.notifier).notify(
            'Đã đổi mật khẩu riêng Chủ sở hữu',
            'Mật khẩu quản trị của Chủ quán vừa được cập nhật thành công.',
            type: 'info',
          );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: Colors.green,
            content: Text('Đã đổi mật khẩu riêng Chủ sở hữu thành công!'),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final settings = ref.watch(settingsProvider);
    final sync = ref.watch(syncProvider);
    final auth = ref.watch(authProvider);
    final einv = ref.watch(einvoiceProvider);
    final mirror = ref.watch(cloudMirrorProvider);
    final cs = Theme.of(context).colorScheme;
    final isManagerOrOwner = auth.user?.isManagerOrOwner ?? false;

    if (!isManagerOrOwner) {
      return ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Card(
            color: Colors.amber.shade50,
            child: const ListTile(
              leading: Icon(Icons.lock_outline_rounded, color: Colors.deepOrange),
              title: Text(
                'Tài khoản Nhân viên — Chỉ xem',
                style: TextStyle(fontWeight: FontWeight.bold),
              ),
              subtitle: Text(
                'Nhân viên không có quyền chỉnh sửa cài đặt hệ thống (Loa, VietQR, Máy in, Máy chủ). Liên hệ Chủ sở hữu hoặc Quản lý khi cần thay đổi.',
              ),
            ),
          ),
          const SizedBox(height: 10),
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.person_outline),
                  title: Text(auth.user?.name ?? 'Nhân viên'),
                  subtitle: Text('${auth.user?.phone ?? auth.user?.email ?? ''} • Nhân viên'),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: Icon(
                    settings.speakerEnabled ? Icons.volume_up : Icons.volume_off,
                    color: settings.speakerEnabled ? Colors.amber.shade800 : Colors.grey,
                  ),
                  title: const Text('Loa Heo Vàng'),
                  trailing: Text(
                    settings.speakerEnabled ? 'Đang bật' : 'Đang tắt',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.qr_code_2),
                  title: const Text('VietQR nhận tiền'),
                  subtitle: Text('${settings.bankName} • ${settings.accountNo} (${settings.accountName})'),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.system_update_outlined),
                  title: const Text('Phiên bản ứng dụng'),
                  subtitle: Text(
                    _appVersion != null
                        ? 'v${_appVersion!.version} (Build ${_appVersion!.buildNumber})'
                        : 'Quán Thịt POS',
                  ),
                  trailing: TextButton(
                    onPressed: _checkingUpdate ? null : _checkForUpdateManually,
                    child: Text(_checkingUpdate ? 'Đang kiểm tra...' : 'Kiểm tra OTA'),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          OutlinedButton.icon(
            onPressed: () => ref.read(authProvider.notifier).logout(),
            icon: const Icon(Icons.logout, color: Colors.red),
            label: const Text(
              'Đăng xuất tài khoản',
              style: TextStyle(color: Colors.red, fontWeight: FontWeight.bold),
            ),
          ),
        ],
      );
    }

    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        // 1. Loa Heo Vàng (Loa báo tiền tự động TTS vi-VN)
        Card(
          child: Column(
            children: [
              Container(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                decoration: BoxDecoration(
                  color: Colors.amber.shade50,
                  borderRadius: const BorderRadius.vertical(
                    top: Radius.circular(14),
                  ),
                ),
                child: Row(
                  children: [
                    CircleAvatar(
                      backgroundColor: Colors.amber.shade700,
                      child: const Icon(
                        Icons.savings_rounded,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(width: 12),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Loa Heo Vàng — Báo tiền tự động',
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 15,
                            ),
                          ),
                          Text(
                            'Đọc rõ: "Ting! Nhận thành công ... đồng" (vi-VN)',
                            style: TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              SwitchListTile(
                secondary: Icon(
                  settings.speakerEnabled ? Icons.volume_up : Icons.volume_off,
                  color: settings.speakerEnabled ? Colors.amber.shade800 : null,
                ),
                title: const Text('Bật Loa Heo Vàng khi nhận VietQR'),
                subtitle: const Text(
                  'Hỗ trợ cả khi mở app (Socket.IO) và chạy nền (FCM)',
                ),
                value: settings.speakerEnabled,
                onChanged: (v) {
                  ref
                      .read(settingsProvider.notifier)
                      .update(settings.copyWith(speakerEnabled: v));
                },
              ),
              const Divider(height: 1),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Thử giọng đọc Loa Heo Vàng:',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: [50000, 150000, 500000, 1250000].map((amt) {
                        return ActionChip(
                          avatar: const Icon(Icons.campaign_outlined, size: 16),
                          label: Text(fmtMoney(amt)),
                          onPressed: () {
                            ref.read(ttsServiceProvider).speakAmount(amt);
                          },
                        );
                      }).toList(),
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.tonalIcon(
                        onPressed: _testPhoneNotification,
                        icon: const Icon(Icons.notifications_active_outlined),
                        label: const Text('🔔 Thử thông báo trên điện thoại'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // 1b. Bảo mật & Sao lưu (Chủ sở hữu & Quản lý)
        if (isManagerOrOwner) ...[
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ListTile(
                  leading: CircleAvatar(
                    backgroundColor: cs.primary.withOpacity(0.14),
                    child: Icon(Icons.lock_person_rounded, color: cs.primary),
                  ),
                  title: const Text(
                    '🔐 Mật khẩu riêng Chủ sở hữu',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: const Text(
                    'Bảo vệ đăng nhập Chủ quán & quyền quản trị trên thiết bị',
                  ),
                  trailing: FilledButton.tonal(
                    onPressed: _showChangeOwnerPasswordDialog,
                    child: const Text('Đổi mật khẩu'),
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: CircleAvatar(
                    backgroundColor: settings.standaloneMode
                        ? Colors.orange.shade100
                        : (mirror.serverUsesPostgres
                            ? Colors.green.shade100
                            : Colors.indigo.shade100),
                    child: Icon(
                      settings.standaloneMode
                          ? Icons.offline_pin_rounded
                          : (mirror.serverUsesPostgres
                              ? Icons.storage_rounded
                              : Icons.shield_rounded),
                      color: settings.standaloneMode
                          ? Colors.orange.shade800
                          : (mirror.serverUsesPostgres
                              ? Colors.green.shade800
                              : Colors.indigo.shade800),
                    ),
                  ),
                  title: Text(
                    settings.standaloneMode
                        ? '🛡️ Lưu trữ cục bộ (SQLite v${LocalDb.dbVersion})'
                        : (mirror.serverUsesPostgres
                            ? '🟢 Máy chủ Cloud: PostgreSQL bền vững'
                            : '🛡️ Sao lưu tự động: Owner Auto-Mirror'),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    settings.standaloneMode
                        ? 'Dữ liệu lưu bền vững trên máy — giữ nguyên 100% qua mọi bản cập nhật.'
                        : (mirror.serverUsesPostgres
                            ? 'Dữ liệu được lưu bền vững trên PostgreSQL • Bản sao dự phòng trên máy: ${mirror.localDataScore} mục'
                                '${mirror.lastMirrorAt != null && mirror.lastMirrorAt!.isNotEmpty ? ' (${fmtDate(mirror.lastMirrorAt)})' : ''}'
                            : (mirror.checkedServer
                                ? 'Tự động sao lưu trên máy Chủ sở hữu (${mirror.localDataScore} mục) & tự khôi phục nếu máy chủ khởi động lại'
                                    '${mirror.lastMirrorAt != null && mirror.lastMirrorAt!.isNotEmpty ? ' • ${fmtDate(mirror.lastMirrorAt)}' : ''}'
                                : 'Tự động sao lưu dự phòng trên máy Chủ sở hữu (${mirror.localDataScore} mục) để không mất dữ liệu khi cập nhật')),
                    style: const TextStyle(fontSize: 12.5),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                  child: FilledButton.tonalIcon(
                    onPressed: (settings.standaloneMode || mirror.syncing)
                        ? null
                        : _syncOrRestoreCloudMirror,
                    icon: mirror.syncing
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.sync_rounded, size: 18),
                    label: Text(
                      mirror.syncing
                          ? 'Đang đồng bộ & kiểm tra bản sao lưu...'
                          : '♻️ Đồng bộ / Khôi phục bản sao lưu lên máy chủ',
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
        ],

        // 2. Tài khoản VietQR nhận tiền (MB Bank mặc định)
        Card(
          child: Column(
            children: [
              ListTile(
                leading: Icon(Icons.qr_code_2, color: cs.primary),
                title: const Text(
                  'Tài khoản VietQR nhận tiền (MB Bank)',
                  style: TextStyle(fontWeight: FontWeight.w600),
                ),
                subtitle: Text(
                  '${settings.bankName} (${settings.bankBin})\n'
                  'STK: ${settings.accountNo} • ${settings.accountName}',
                ),
                isThreeLine: true,
                trailing: const Icon(Icons.edit_outlined),
                onTap: _editVietQrAccount,
              ),
              const Divider(height: 1),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _showStaticQrStandee,
                        icon: const Icon(Icons.qr_code_scanner, size: 18),
                        label: const Text('Xem QR Tĩnh tại quầy'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: FilledButton.tonalIcon(
                        onPressed: _editVietQrAccount,
                        icon: const Icon(Icons.account_balance, size: 18),
                        label: const Text('Đổi tài khoản'),
                      ),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              if (BankNotificationBridge.instance.isSupported) ...[
                ListTile(
                  dense: true,
                  leading: Icon(
                    Icons.account_balance_wallet,
                    color: _bankListenerGranted ? Colors.green : Colors.deepOrange,
                  ),
                  title: const Text(
                    'Tự đóng bill từ App MB Bank (Không cần SePay)',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                  ),
                  subtitle: Text(
                    _bankListenerGranted
                        ? '✅ Đã bật — Tự đọc thông báo biến động số dư MB Bank trên máy này'
                        : 'Chạm 1 lần để bật quyền đọc thông báo MB Bank — tự đóng bill trên mọi máy',
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: _openMbBankAutoListenerDialog,
                ),
                const Divider(height: 1),
              ],
              ListTile(
                dense: true,
                leading: const Icon(Icons.bolt, color: Colors.green),
                title: const Text(
                  'Tự động hoàn tất bill qua SePay / Casso (Tùy chọn)',
                  style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
                ),
                subtitle: const Text(
                  'Hoặc kết nối SePay (miễn phí MB Bank) nếu tắt điện thoại chủ quán',
                  style: TextStyle(fontSize: 12),
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: _configureAutoWebhook,
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // 3. Hóa đơn điện tử (Nghị định 70)
        Card(
          child: ListTile(
            leading: Icon(Icons.description_outlined, color: cs.primary),
            title: const Text('Hóa đơn điện tử & Chữ ký số (NĐ70)'),
            subtitle: Text(
              '${eInvoiceProviderLabel(einv.config.provider)} • MST: ${einv.config.taxCode} • '
              '${einv.config.autoIssue ? 'Tự động xuất' : 'Xuất thủ công'}',
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: () {
              Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => const EInvoiceScreen()),
              );
            },
          ),
        ),
        const SizedBox(height: 10),

        // 4. Máy chủ On-Prem / Cloud
        Card(
          child: ListTile(
            leading: Icon(
              settings.standaloneMode
                  ? Icons.offline_bolt
                  : (settings.mode == DeployMode.onprem
                      ? Icons.lan
                      : Icons.cloud),
            ),
            title: const Text('Máy chủ kết nối'),
            subtitle: Text(
              settings.standaloneMode
                  ? 'Chế độ Độc lập (Offline — không cần máy chủ)'
                  : '${settings.mode == DeployMode.onprem ? 'On-Prem LAN' : 'Cloud'} • ${settings.serverUrl}',
            ),
            trailing: const Icon(Icons.edit_outlined),
            onTap: () => ServerConfigDialog.show(context),
          ),
        ),
        const SizedBox(height: 10),

        // 5. Máy in nhiệt Bluetooth
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ListTile(
                leading: const Icon(Icons.print),
                title: const Text('Máy in hóa đơn & phiếu bếp Bluetooth'),
                subtitle: Text(
                  settings.printerName != null
                      ? '${settings.printerName} (${settings.printerMac})'
                      : 'Chưa chọn máy in',
                ),
                trailing: _scanning
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : TextButton.icon(
                        onPressed: _scanPrinters,
                        icon: const Icon(Icons.bluetooth_searching),
                        label: const Text('Tìm máy in'),
                      ),
              ),
              if (_devices.isNotEmpty)
                ..._devices.map(
                  (d) => ListTile(
                    dense: true,
                    leading: const Icon(Icons.bluetooth),
                    title: Text(d.name),
                    subtitle: Text(d.macAdress),
                    trailing: FilledButton.tonal(
                      onPressed: _printerBusy ? null : () => _connectPrinter(d),
                      child: const Text('Kết nối'),
                    ),
                  ),
                ),
              const Divider(height: 1),
              SwitchListTile(
                title: const Text('Khổ giấy 80mm (tắt = 58mm)'),
                value: settings.paper80,
                onChanged: (v) {
                  ref
                      .read(settingsProvider.notifier)
                      .update(settings.copyWith(paper80: v));
                },
              ),
              SwitchListTile(
                title: const Text('Tự động in sau khi thanh toán'),
                value: settings.autoPrint,
                onChanged: (v) {
                  ref
                      .read(settingsProvider.notifier)
                      .update(settings.copyWith(autoPrint: v));
                },
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: OutlinedButton.icon(
                  onPressed: (_printerBusy || settings.printerMac == null)
                      ? null
                      : _testPrint,
                  icon: const Icon(Icons.receipt),
                  label: const Text('In thử hóa đơn Quan Thit'),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // 6. Đồng bộ dữ liệu Offline
        Card(
          child: ListTile(
            leading: Icon(
              sync.isOnline ? Icons.sync : Icons.cloud_off,
              color: sync.isOnline ? Colors.green : Colors.orange,
            ),
            title: const Text('Đồng bộ dữ liệu Offline (SQLite)'),
            subtitle: Text(
              'Chờ đẩy: ${sync.pendingCount} • '
              '${sync.lastSyncAt != null ? 'Lần cuối: ${fmtDate(sync.lastSyncAt)}' : 'Chưa đồng bộ'}',
            ),
            trailing: FilledButton.tonal(
              onPressed: sync.isSyncing
                  ? null
                  : () => ref.read(syncProvider.notifier).syncAll(),
              child: sync.isSyncing
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Đồng bộ'),
            ),
          ),
        ),
        const SizedBox(height: 10),

        // 6b. Cập nhật ứng dụng tự động (OTA)
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
                decoration: BoxDecoration(
                  color: cs.primaryContainer.withOpacity(0.45),
                  borderRadius: const BorderRadius.vertical(
                    top: Radius.circular(14),
                  ),
                ),
                child: Row(
                  children: [
                    CircleAvatar(
                      backgroundColor: cs.primary,
                      child: const Icon(
                        Icons.system_update_rounded,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            '🔄 Cập nhật ứng dụng tự động (OTA)',
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 15,
                            ),
                          ),
                          Text(
                            _appVersion != null
                                ? 'Phiên bản hiện tại: ${_appVersion!.displayLabel}'
                                : 'Đang đọc phiên bản ứng dụng...',
                            style: const TextStyle(fontSize: 12.5),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              SwitchListTile(
                secondary: Icon(
                  Icons.nightlight_round,
                  color: _bgAutoUpdate ? cs.primary : null,
                ),
                title: const Text('Tự động tải ngầm khi tắt màn hình'),
                subtitle: const Text(
                  'Android tự tải ngầm kể cả khi tắt màn hình và chỉ cần 1 chạm xác nhận cài theo chính sách bảo mật của hệ điều hành.',
                  style: TextStyle(fontSize: 12),
                ),
                value: _bgAutoUpdate,
                onChanged: _toggleBgAutoUpdate,
              ),
              const Divider(height: 1),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Icon(
                          Icons.verified_outlined,
                          size: 16,
                          color: Colors.green.shade700,
                        ),
                        const SizedBox(width: 6),
                        const Expanded(
                          child: Text(
                            'Tự động kiểm tra mỗi khi mở app • Giữ nguyên 100% dữ liệu',
                            style: TextStyle(fontSize: 12.5),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    FilledButton.icon(
                      onPressed:
                          _checkingUpdate ? null : _checkForUpdateManually,
                      icon: _checkingUpdate
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : const Icon(Icons.cloud_download_outlined),
                      label: Text(
                        _checkingUpdate
                            ? 'Đang kiểm tra bản mới...'
                            : 'Kiểm tra cập nhật ngay',
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // 6c. Xóa toàn bộ dữ liệu (chỉ dành cho Chủ sở hữu)
        if (isManagerOrOwner) ...[
          Card(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: BorderSide(color: Colors.red.shade300),
            ),
            color: Colors.red.shade50,
            child: ListTile(
              leading: CircleAvatar(
                backgroundColor: Colors.red.shade700,
                child: const Icon(
                  Icons.delete_forever_rounded,
                  color: Colors.white,
                ),
              ),
              title: Text(
                '🗑️ Xóa toàn bộ dữ liệu (Chỉ giữ Chủ sở hữu)',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  color: Colors.red.shade900,
                ),
              ),
              subtitle: Text(
                'Xóa sạch món ăn, bàn, đơn hàng, nhân viên, thu chi & thông báo — giữ nguyên tài khoản Chủ sở hữu',
                style: TextStyle(
                  fontSize: 12,
                  color: Colors.red.shade800,
                ),
              ),
              trailing: FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: Colors.red.shade700,
                ),
                onPressed: _showFactoryResetDialog,
                child: const Text('Xóa sạch'),
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],

        // 7. Tài khoản & Đăng xuất
        Card(
          child: ListTile(
            leading: const Icon(Icons.logout, color: Colors.red),
            title: const Text('Đăng xuất', style: TextStyle(color: Colors.red)),
            subtitle: Text(
              '${auth.user?.name ?? ''} • ${auth.user?.email ?? ''}',
            ),
            onTap: () => ref.read(authProvider.notifier).logout(),
          ),
        ),
      ],
    );
  }
}
