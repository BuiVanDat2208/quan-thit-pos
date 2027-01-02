import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../core/vietqr_local.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';
import '../providers/notification_provider.dart';
import 'paid_bill_dialog.dart';

/// Hộp thoại thanh toán VietQR chuẩn Quan Thit:
/// - Giữ mở cố định cho tới khi tiền thực sự về (hoặc thu ngân xác nhận / bấm Đóng).
/// - Hỗ trợ chuyển đổi tức thì giữa **QR Động** (`QT<mã đơn>` + số tiền chính xác)
///   và **QR Tĩnh** (EMVCo NAPAS 247 MB Bank `6522082003` `BUI VAN DAT`).
/// - Lắng nghe `socket.paymentStream` (`payment.received` từ webhook ngân hàng SePay/Casso/PayOS),
///   phát Loa Heo Vàng TTS vi-VN, bắn thông báo Heads-Up hệ thống, chạy `onConfirmPayment()`
///   và tự động đóng QR để bật màn hình **THANH TOÁN THÀNH CÔNG — SỐ BILL**.
class VietQrPaymentDialog extends ConsumerStatefulWidget {
  const VietQrPaymentDialog({
    super.key,
    required this.order,
    required this.dynamicQr,
    this.isLocalOrder = false,
    this.tableName,
    this.takeawayCode,
    this.itemCount,
    this.onConfirmPayment,
    this.onPrint,
  });

  final Order order;
  final VietQrResult dynamicQr;
  final bool isLocalOrder;
  final String? tableName;
  final String? takeawayCode;
  final int? itemCount;
  final Future<void> Function()? onConfirmPayment;
  final VoidCallback? onPrint;

  @override
  ConsumerState<VietQrPaymentDialog> createState() =>
      _VietQrPaymentDialogState();
}

class _VietQrPaymentDialogState extends ConsumerState<VietQrPaymentDialog>
    with SingleTickerProviderStateMixin {
  StreamSubscription<Map<String, dynamic>>? _sub;
  Timer? _pollTimer;
  late final AnimationController _pulseCtrl;
  bool _confirmed = false;
  bool _confirming = false;
  bool _useStaticQr = false;

  late final VietQrResult _staticQr;

  @override
  void initState() {
    super.initState();
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1100),
    )..repeat(reverse: true);

    final settings = ref.read(settingsProvider);
    _staticQr = buildStaticVietQr(
      displayAmount: widget.dynamicQr.amount,
      bankBin: settings.bankBin,
      bankName: settings.bankName,
      accountNo: settings.accountNo,
      accountName: settings.accountName,
      contentHint: widget.dynamicQr.content,
    );

    _sub = ref.read(socketServiceProvider).paymentStream.listen((payload) {
      final paidAmt = asInt(payload['amount']);
      if (paidAmt < widget.dynamicQr.amount ||
          widget.dynamicQr.amount <= 0 ||
          (payload['method'] != null && payload['method'] != 'VIETQR')) return;
      if (_matchesOrder(payload)) {
        _onPaidConfirmed(payload);
      }
    });

    // Tự động kiểm tra trạng thái đơn mỗi 2 giây (dự phòng khi WebSocket tạm ngủ trên điện thoại)
    // Ngay khi webhook ngân hàng báo tiền về (status == 'PAID'), tự động hoàn tất bill luôn!
    if (!widget.isLocalOrder &&
        !settings.standaloneMode &&
        widget.order.id.isNotEmpty) {
      _pollTimer = Timer.periodic(const Duration(seconds: 2), (_) async {
        if (_confirmed || !mounted) return;
        try {
          final res = await ref
              .read(apiClientProvider)
              .get('/orders/${widget.order.id}');
          final data = asMap(res.data);
          if (!_confirmed && mounted && asStr(data['status']) == 'PAID') {
            await _onPaidConfirmed(<String, dynamic>{
              'orderId': widget.order.id,
              'orderCode': widget.order.code,
              'amount': asInt(data['paid']) > 0
                  ? asInt(data['paid'])
                  : widget.dynamicQr.amount,
              'method': 'VIETQR',
            });
          }
        } catch (_) {
          // Bỏ qua lỗi mạng tạm thời khi polling
        }
      });
    }
  }

  bool _matchesOrder(Map<String, dynamic> payload) {
    final oid = (asStr(payload['orderId']) ?? '').trim();
    final rawCode =
        (asStr(payload['orderCode']) ?? asStr(payload['code']) ?? '').trim();
    final code = rawCode.replaceFirst(RegExp(r'^#+'), '').toUpperCase();
    final clientId = (asStr(payload['clientId']) ?? '').trim();
    final orderCodeNorm = widget.order.code
        .trim()
        .replaceFirst(RegExp(r'^#+'), '')
        .toUpperCase();

    if (oid.isNotEmpty &&
        widget.order.id.isNotEmpty &&
        oid != widget.order.id) {
      return false;
    }
    if (oid.isNotEmpty && oid == widget.order.id) {
      return true;
    }
    if (code.isNotEmpty &&
        orderCodeNorm.isNotEmpty &&
        code == orderCodeNorm) {
      return true;
    }
    if (clientId.isNotEmpty &&
        (widget.order.clientId ?? '').isNotEmpty &&
        clientId == widget.order.clientId) {
      return true;
    }
    return false;
  }

  String? get _effectiveTableName {
    final t = widget.tableName?.trim();
    if (t != null && t.isNotEmpty) return t;
    final ot = widget.order.tableName?.trim();
    return (ot != null && ot.isNotEmpty) ? ot : null;
  }

  String? get _effectiveTakeawayCode {
    final tk = widget.takeawayCode?.trim();
    if (tk != null && tk.isNotEmpty) return tk;
    final otk = widget.order.takeawayCode?.trim();
    return (otk != null && otk.isNotEmpty) ? otk : null;
  }

  int? get _effectiveItemCount {
    if (widget.itemCount != null && widget.itemCount! > 0) {
      return widget.itemCount;
    }
    final orderCount = widget.order.totalItemCount;
    return orderCount > 0 ? orderCount : null;
  }

  Future<void> _onPaidConfirmed(Map<String, dynamic>? payload) async {
    if (_confirmed) return;
    _sub?.cancel();
    _sub = null;
    _pollTimer?.cancel();
    _pollTimer = null;
    _pulseCtrl.stop();

    if (mounted) {
      setState(() {
        _confirmed = true;
        _confirming = false;
      });
    } else {
      _confirmed = true;
      _confirming = false;
    }

    // Đọc sẵn provider & navigator trước khi đóng dialog
    final settings = ref.read(settingsProvider);
    final tts = ref.read(ttsServiceProvider);
    final notifNotifier = ref.read(notificationProvider.notifier);
    final printer = ref.read(printerServiceProvider);
    final currentStore = ref.read(currentStoreProvider);
    final localDb = ref.read(localDbProvider);
    final rootNav = mounted ? Navigator.of(context, rootNavigator: true) : null;
    final messenger = mounted ? ScaffoldMessenger.maybeOf(context) : null;

    final activeQr = _useStaticQr ? _staticQr : widget.dynamicQr;
    final bankName = activeQr.bankName ?? settings.bankName;
    final accountNo = activeQr.accountNo ?? settings.accountNo;
    final accountName = activeQr.accountName ?? settings.accountName;
    final bankInfo = '$bankName $accountNo • $accountName';

    final tableName = _effectiveTableName;
    final takeawayCode = _effectiveTakeawayCode;
    final itemCount = _effectiveItemCount;
    final badgeLabel = formatPaidBillBadge(
          tableName: tableName,
          takeawayCode: takeawayCode,
        ) ??
        tableName;

    // Nếu webhook về khi đơn đang lưu cục bộ, cập nhật SQLite ngay
    if (payload != null && (widget.isLocalOrder || settings.standaloneMode)) {
      await localDb.markOrderPaidLocal(
        widget.order.clientId ?? widget.order.id,
        paidAmount: widget.dynamicQr.amount,
        method: 'VIETQR',
      );
    }

    // Chạy callback nghiệp vụ (đánh dấu PAID, giải phóng bàn, làm mới tiền live...)
    if (widget.onConfirmPayment != null) {
      await widget.onConfirmPayment!();
    }

    // Loa Heo Vàng đọc báo tiền
    if (settings.speakerEnabled) {
      if (payload != null) {
        unawaited(tts.speakPayment(payload));
      } else {
        unawaited(tts.speakAmount(widget.dynamicQr.amount));
      }
    }

    // Lưu lịch sử thông báo & bắn OS Heads-Up Notification
    if (payload == null) {
      unawaited(
        notifNotifier.notify(
          'Ting! Nhận VietQR ${formatPaidBillCode(widget.order.code)}',
          'Nhận thành công ${fmtMoney(widget.dynamicQr.amount)} (${_useStaticQr ? 'QR Tĩnh' : 'QR Động'})',
          type: 'payment',
        ),
      );
    }
    unawaited(
      SystemNotificationService.instance.showPaymentAlert(
        amount: widget.dynamicQr.amount,
        orderCode: widget.order.code,
        tableName: badgeLabel,
        method: bankName,
        accountNo: accountNo,
        deduplicate: true,
      ),
    );

    // Tự động in nếu bật autoPrint
    if (settings.autoPrint && settings.printerMac != null) {
      unawaited(
        printer.printReceipt(
          order: widget.order,
          store: currentStore,
          paper80: settings.paper80,
          macAddress: settings.printerMac,
        ),
      );
    }

    final VoidCallback printAction = widget.onPrint ??
        () {
          unawaited(() async {
            final ok = await printer.printReceipt(
              order: widget.order,
              store: currentStore,
              paper80: settings.paper80,
              macAddress: settings.printerMac,
            );
            messenger?.showSnackBar(
              SnackBar(
                content: Text(
                  ok
                      ? '🖨️ Đã gửi lệnh in hóa đơn ${formatPaidBillCode(widget.order.code)}'
                      : 'Chưa kết nối máy in Bluetooth trong Cài đặt',
                ),
              ),
            );
          }());
        };

    if (!mounted) return;
    Navigator.of(context).pop(true);

    final overlayCtx = rootNav?.overlay?.context;
    if (overlayCtx != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!overlayCtx.mounted) return;
        showPaidBillDialog(
          overlayCtx,
          orderCode: widget.order.code,
          amount: widget.dynamicQr.amount,
          method: 'VIETQR',
          tableName: tableName,
          takeawayCode: takeawayCode,
          itemCount: itemCount,
          bankInfo: bankInfo,
          onPrint: printAction,
        );
      });
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    _pollTimer?.cancel();
    _pulseCtrl.dispose();
    super.dispose();
  }

  Future<void> _manualConfirm() async {
    if (_confirming || _confirmed) return;
    setState(() => _confirming = true);

    final settings = ref.read(settingsProvider);
    if (widget.isLocalOrder || settings.standaloneMode) {
      await ref.read(localDbProvider).markOrderPaidLocal(
            widget.order.clientId ?? widget.order.id,
            paidAmount: widget.dynamicQr.amount,
            method: 'VIETQR',
          );
      await _onPaidConfirmed(null);
      return;
    }
    try {
      final result = await ref.read(apiClientProvider).post('/orders/${widget.order.id}/pay', {
        'method': 'VIETQR',
        'amount': widget.dynamicQr.amount,
      });
      if (asMap(result.data)['status'] != 'PAID') {
        throw StateError('Đơn chưa thanh toán hết');
      }
      await _onPaidConfirmed(null);
    } catch (e) {
      if (mounted) {
        setState(() => _confirming = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final activeQr = _useStaticQr ? _staticQr : widget.dynamicQr;
    final settings = ref.watch(settingsProvider);
    final cs = Theme.of(context).colorScheme;
    final bankName = activeQr.bankName ?? settings.bankName;
    final accountNo = activeQr.accountNo ?? settings.accountNo;
    final accountName = activeQr.accountName ?? settings.accountName;
    final billCode = formatPaidBillCode(widget.order.code);
    final targetBadge = formatPaidBillBadge(
      tableName: _effectiveTableName,
      takeawayCode: _effectiveTakeawayCode,
    );
    final isTakeaway = (_effectiveTakeawayCode ?? '').isNotEmpty ||
        (targetBadge != null && targetBadge.startsWith('🛍️'));

    return PopScope(
      canPop: false,
      child: AlertDialog(
        insetPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        scrollable: true,
        titlePadding: const EdgeInsets.fromLTRB(18, 16, 18, 6),
        contentPadding: const EdgeInsets.fromLTRB(18, 8, 18, 8),
        title: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'Chuyển khoản VietQR • Quan Thit',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 16.5, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
            Wrap(
              alignment: WrapAlignment.center,
              spacing: 6,
              runSpacing: 6,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: cs.primary.withOpacity(0.12),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: cs.primary.withOpacity(0.4)),
                  ),
                  child: Text(
                    'BILL $billCode',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: cs.primary,
                    ),
                  ),
                ),
                if (targetBadge != null)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: isTakeaway
                          ? Colors.deepOrange.shade50
                          : Colors.green.shade50,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: isTakeaway
                            ? Colors.deepOrange.shade300
                            : Colors.green.shade300,
                      ),
                    ),
                    child: Text(
                      targetBadge,
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: isTakeaway
                            ? Colors.deepOrange.shade900
                            : Colors.green.shade900,
                      ),
                    ),
                  ),
              ],
            ),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // Live waiting status pill (pulsing + spinner)
              if (_confirmed)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.green.shade50,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: Colors.green.shade400,
                      width: 1.4,
                    ),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.check_circle_rounded,
                        size: 18,
                        color: Colors.green.shade700,
                      ),
                      const SizedBox(width: 9),
                      Expanded(
                        child: Text(
                          '✅ Đã nhận tiền chuyển khoản — đang chốt bill $billCode...',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: Colors.green.shade900,
                          ),
                        ),
                      ),
                    ],
                  ),
                )
              else
                AnimatedBuilder(
                  animation: _pulseCtrl,
                  builder: (context, child) {
                    final opacity =
                        (0.65 + 0.35 * _pulseCtrl.value).clamp(0.0, 1.0).toDouble();
                    return Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 9,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.amber.shade50,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: Colors.amber.shade600.withOpacity(opacity),
                          width: 1.4,
                        ),
                      ),
                      child: Row(
                        children: [
                          SizedBox(
                            width: 15,
                            height: 15,
                            child: CircularProgressIndicator(
                              strokeWidth: 2.2,
                              color: Colors.amber.shade800,
                            ),
                          ),
                          const SizedBox(width: 9),
                          Expanded(
                            child: Text(
                              '⏳ Đang chờ tiền chuyển khoản về $bankName $accountNo...',
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w700,
                                color: Colors.amber.shade900,
                              ),
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
              const SizedBox(height: 10),

              // Dynamic / Static VietQR toggle
              SegmentedButton<bool>(
                showSelectedIcon: false,
                segments: const [
                  ButtonSegment(
                    value: false,
                    label: Text('QR Động'),
                    icon: Icon(Icons.qr_code_2, size: 16),
                  ),
                  ButtonSegment(
                    value: true,
                    label: Text('QR Tĩnh'),
                    icon: Icon(Icons.storefront, size: 16),
                  ),
                ],
                selected: {_useStaticQr},
                onSelectionChanged: (v) =>
                    setState(() => _useStaticQr = v.first),
              ),
              const SizedBox(height: 12),

              // QR Code frame
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: _useStaticQr ? Colors.orange.shade300 : cs.primary,
                    width: 1.5,
                  ),
                ),
                child: activeQr.qrString.isNotEmpty
                    ? QrImageView(
                        data: activeQr.qrString,
                        version: QrVersions.auto,
                        size: 210,
                        backgroundColor: Colors.white,
                      )
                    : const SizedBox(
                        width: 210,
                        height: 210,
                        child: Center(child: Text('Không có chuỗi QR')),
                      ),
              ),
              const SizedBox(height: 10),

              // Amount
              Text(
                _useStaticQr
                    ? 'QR Tĩnh tại quầy (Khách tự nhập ${fmtMoney(widget.dynamicQr.amount)})'
                    : fmtMoney(activeQr.amount),
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: _useStaticQr ? 14 : 22,
                  fontWeight: FontWeight.w900,
                  color: cs.primary,
                ),
              ),
              const SizedBox(height: 6),

              // Bank Account Info
              Text(
                '$bankName (${activeQr.bankBin ?? defaultBankBin})',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              Text(
                'STK: $accountNo • $accountName',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 13),
              ),

              if (!_useStaticQr)
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Flexible(
                      child: Text(
                        'Nội dung CK: ${activeQr.content}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.copy, size: 18),
                      tooltip: 'Sao chép nội dung CK',
                      onPressed: () {
                        Clipboard.setData(
                          ClipboardData(text: activeQr.content),
                        );
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(
                            content: Text('Đã sao chép nội dung CK'),
                          ),
                        );
                      },
                    ),
                  ],
                ),

            ],
          ),
        ),
        actionsPadding: const EdgeInsets.fromLTRB(14, 4, 14, 12),
        actions: [
          TextButton(
            onPressed: _confirming ? null : () => Navigator.of(context).pop(false),
            child: const Text('Hủy / Đóng'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: Colors.green.shade700,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            ),
            onPressed: (_confirming || _confirmed) ? null : _manualConfirm,
            child: _confirming
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Text(
                    '✅ Đã nhận tiền (Xác nhận)',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
          ),
        ],
      ),
    );
  }
}
