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

/// Hộp thoại thanh toán VietQR chuẩn Quan Thit:
/// - Hỗ trợ chuyển đổi tức thì giữa **QR Động** (`QT<mã đơn>` + số tiền chính xác)
///   và **QR Tĩnh** (EMVCo NAPAS 247 MB Bank `6522082003` `BUI VAN DAT`).
/// - Lắng nghe sự kiện `payment.received` qua Socket.IO + Loa Heo Vàng TTS vi-VN.
class VietQrPaymentDialog extends ConsumerStatefulWidget {
  const VietQrPaymentDialog({
    super.key,
    required this.order,
    required this.dynamicQr,
    this.isLocalOrder = false,
  });

  final Order order;
  final VietQrResult dynamicQr;
  final bool isLocalOrder;

  @override
  ConsumerState<VietQrPaymentDialog> createState() =>
      _VietQrPaymentDialogState();
}

class _VietQrPaymentDialogState extends ConsumerState<VietQrPaymentDialog> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  bool _confirmed = false;
  bool _useStaticQr = false;

  late final VietQrResult _staticQr;

  @override
  void initState() {
    super.initState();
    final settings = ref.read(settingsProvider);
    _staticQr = buildStaticVietQr(
      displayAmount: widget.dynamicQr.amount,
      bankBin: settings.bankBin,
      bankName: settings.bankName,
      accountNo: settings.accountNo,
      accountName: settings.accountName,
      contentHint: widget.dynamicQr.content,
    );

    _sub = ref.read(socketServiceProvider).onPaymentReceived.listen((payload) {
      final oid = asStr(payload['orderId']);
      final code = asStr(payload['orderCode']);
      if (oid == widget.order.id || code == widget.order.code) {
        _onPaidConfirmed(payload);
      }
    });
  }

  Future<void> _onPaidConfirmed(Map<String, dynamic>? payload) async {
    if (_confirmed) return;
    setState(() => _confirmed = true);

    final settings = ref.read(settingsProvider);
    if (settings.speakerEnabled) {
      if (payload != null) {
        await ref.read(ttsServiceProvider).speakPayment(payload);
      } else {
        await ref.read(ttsServiceProvider).speakAmount(widget.dynamicQr.amount);
      }
    }
    if (payload == null) {
      await ref.read(notificationProvider.notifier).notify(
            'Ting! Nhận VietQR #${widget.order.code}',
            'Nhận thành công ${fmtMoney(widget.dynamicQr.amount)} (${_useStaticQr ? 'QR Tĩnh' : 'QR Động'})',
            type: 'payment',
          );
      await SystemNotificationService.instance.showPaymentAlert(
        amount: widget.dynamicQr.amount,
        orderCode: widget.order.code,
        tableName: widget.order.tableName,
        method: settings.bankName,
        accountNo: settings.accountNo,
      );
    }
    if (settings.autoPrint && settings.printerMac != null) {
      await ref.read(printerServiceProvider).printReceipt(
            order: widget.order,
            store: ref.read(currentStoreProvider),
            paper80: settings.paper80,
            macAddress: settings.printerMac,
          );
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _manualConfirm() async {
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
      await ref.read(apiClientProvider).post('/orders/${widget.order.id}/pay', {
        'method': 'VIETQR',
        'amount': widget.dynamicQr.amount,
      });
      await _onPaidConfirmed(null);
    } catch (e) {
      if (isNetworkError(e)) {
        await ref.read(localDbProvider).markOrderPaidLocal(
              widget.order.clientId ?? widget.order.id,
              paidAmount: widget.dynamicQr.amount,
              method: 'VIETQR',
            );
        await _onPaidConfirmed(null);
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(apiErrorMessage(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final activeQr = _useStaticQr ? _staticQr : widget.dynamicQr;
    final cs = Theme.of(context).colorScheme;

    return AlertDialog(
      title: Text(
        _confirmed ? 'Đã thanh toán VietQR!' : 'Thanh toán VietQR • Quan Thit',
        textAlign: TextAlign.center,
        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (_confirmed) ...[
              const Icon(Icons.check_circle, color: Colors.green, size: 72),
              const SizedBox(height: 12),
              Text(
                'Ting! Nhận thành công ${fmtMoney(widget.dynamicQr.amount)}',
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.bold,
                  color: Colors.green,
                ),
              ),
              const SizedBox(height: 4),
              Text('Mã đơn: ${widget.order.code}'),
            ] else ...[
              SegmentedButton<bool>(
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
                        size: 215,
                        backgroundColor: Colors.white,
                      )
                    : const SizedBox(
                        width: 215,
                        height: 215,
                        child: Center(child: Text('Không có chuỗi QR')),
                      ),
              ),
              const SizedBox(height: 10),
              Text(
                _useStaticQr
                    ? 'QR Tĩnh tại quầy (Khách tự nhập ${fmtMoney(widget.dynamicQr.amount)})'
                    : fmtMoney(activeQr.amount),
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: _useStaticQr ? 14 : 20,
                  fontWeight: FontWeight.bold,
                  color: cs.primary,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                '${activeQr.bankName ?? defaultBankName} (${activeQr.bankBin ?? defaultBankBin})',
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
              Text(
                'STK: ${activeQr.accountNo ?? defaultAccountNo} • ${activeQr.accountName ?? defaultAccountName}',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 13),
              ),
              if (!_useStaticQr)
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Flexible(
                      child: Text(
                        'Nội dung: ${activeQr.content}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.copy, size: 18),
                      onPressed: () {
                        Clipboard.setData(ClipboardData(text: activeQr.content));
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(
                            content: Text('Đã sao chép nội dung CK'),
                          ),
                        );
                      },
                    ),
                  ],
                ),
              const SizedBox(height: 6),
              if (widget.isLocalOrder ||
                  ref.read(settingsProvider).standaloneMode)
                Text(
                  'Quét bằng App Ngân hàng bất kỳ rồi bấm "Xác nhận đã nhận tiền" để Loa Heo Vàng đọc báo.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 12,
                    color: cs.onSurfaceVariant,
                  ),
                )
              else
                const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                    SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        'Đang chờ ngân hàng báo tiền tự động...',
                        style: TextStyle(fontSize: 12),
                      ),
                    ),
                  ],
                ),
            ],
          ],
        ),
      ),
      actions: [
        if (_confirmed) ...[
          OutlinedButton.icon(
            onPressed: () async {
              final s = ref.read(settingsProvider);
              await ref.read(printerServiceProvider).printReceipt(
                    order: widget.order,
                    store: ref.read(currentStoreProvider),
                    paper80: s.paper80,
                    macAddress: s.printerMac,
                  );
            },
            icon: const Icon(Icons.print),
            label: const Text('In hóa đơn'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Hoàn tất'),
          ),
        ] else ...[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Đóng'),
          ),
          FilledButton.icon(
            onPressed: _manualConfirm,
            icon: const Icon(Icons.check_circle_outline, size: 18),
            label: const Text('Xác nhận đã nhận tiền'),
          ),
        ],
      ],
    );
  }
}
