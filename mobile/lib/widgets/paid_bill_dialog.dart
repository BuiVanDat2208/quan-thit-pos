import 'dart:async';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../core/utils.dart';

final DateFormat _paidBillTimeFmt = DateFormat('HH:mm dd/MM/yyyy');

/// Chuẩn hóa mã bill hiển thị dạng `#QT1005`.
String formatPaidBillCode(String orderCode) {
  final clean = orderCode.trim().replaceFirst(RegExp(r'^#+'), '');
  return clean.isEmpty ? '#QT' : '#$clean';
}

/// Tạo nhãn bàn / mang về nổi bật trên màn hình thanh toán thành công.
/// Ví dụ: `🌿 Bàn 03` hoặc `🛍️ Mang về #MV01`.
String? formatPaidBillBadge({String? tableName, String? takeawayCode}) {
  final cleanTakeaway =
      (takeawayCode ?? '').trim().replaceFirst(RegExp(r'^#+'), '');
  if (cleanTakeaway.isNotEmpty) {
    return '🛍️ Mang về #$cleanTakeaway';
  }
  final cleanTable = (tableName ?? '').trim();
  if (cleanTable.isEmpty) return null;
  if (cleanTable.startsWith('🛍️') || cleanTable.startsWith('🌿')) {
    return cleanTable;
  }
  if (searchKey(cleanTable).contains('mang ve')) {
    return '🛍️ $cleanTable';
  }
  return '🌿 $cleanTable';
}

/// Định dạng phương thức thanh toán hiển thị chi tiết trên hóa đơn thành công.
String formatPaidBillMethod(String method, {String? bankInfo}) {
  final trimmed = method.trim();
  final upper = trimmed.toUpperCase();
  final cleanBank = (bankInfo ?? '').trim();

  if (upper == 'VIETQR' ||
      upper.contains('VIETQR') ||
      upper.contains('BANK') ||
      upper.contains('TRANSFER')) {
    return cleanBank.isNotEmpty
        ? 'Chuyển khoản VietQR — $cleanBank'
        : 'Chuyển khoản VietQR';
  }
  if (upper == 'CASH') return 'Tiền mặt';
  if (upper == 'CARD') return 'Thẻ';
  if (upper == 'DEBT') return 'Ghi nợ';
  return cleanBank.isNotEmpty ? '$trimmed — $cleanBank' : trimmed;
}

/// Định dạng thời gian thanh toán `HH:mm dd/MM/yyyy`.
String formatPaidBillTime(DateTime dt) => _paidBillTimeFmt.format(dt.toLocal());

/// Hiển thị hộp thoại xác nhận **THANH TOÁN THÀNH CÔNG — SỐ BILL** nổi bật
/// kèm đếm ngược tự đóng (mặc định 8 giây) và nút in hóa đơn.
Future<void> showPaidBillDialog(
  BuildContext context, {
  required String orderCode,
  required int amount,
  required String method,
  String? tableName,
  String? takeawayCode,
  int? itemCount,
  String? bankInfo,
  VoidCallback? onPrint,
  DateTime? paidAt,
  int autoCloseSeconds = 8,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: true,
    builder: (_) => PaidBillDialog(
      orderCode: orderCode,
      amount: amount,
      method: method,
      tableName: tableName,
      takeawayCode: takeawayCode,
      itemCount: itemCount,
      bankInfo: bankInfo,
      onPrint: onPrint,
      paidAt: paidAt,
      autoCloseSeconds: autoCloseSeconds,
    ),
  );
}

class PaidBillDialog extends StatefulWidget {
  const PaidBillDialog({
    super.key,
    required this.orderCode,
    required this.amount,
    required this.method,
    this.tableName,
    this.takeawayCode,
    this.itemCount,
    this.bankInfo,
    this.onPrint,
    this.paidAt,
    this.autoCloseSeconds = 8,
  });

  final String orderCode;
  final int amount;
  final String method;
  final String? tableName;
  final String? takeawayCode;
  final int? itemCount;
  final String? bankInfo;
  final VoidCallback? onPrint;
  final DateTime? paidAt;
  final int autoCloseSeconds;

  @override
  State<PaidBillDialog> createState() => _PaidBillDialogState();
}

class _PaidBillDialogState extends State<PaidBillDialog> {
  Timer? _timer;
  late final DateTime _paidAt;
  late int _secondsLeft;
  late bool _autoCloseActive;

  @override
  void initState() {
    super.initState();
    _paidAt = widget.paidAt ?? DateTime.now();
    _secondsLeft = widget.autoCloseSeconds > 0 ? widget.autoCloseSeconds : 0;
    _autoCloseActive = _secondsLeft > 0;

    if (_autoCloseActive) {
      _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
        if (!mounted) {
          timer.cancel();
          return;
        }
        if (_secondsLeft <= 1) {
          timer.cancel();
          setState(() {
            _secondsLeft = 0;
            _autoCloseActive = false;
          });
          Navigator.of(context).pop();
        } else {
          setState(() => _secondsLeft -= 1);
        }
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _cancelAutoClose() {
    _timer?.cancel();
    _timer = null;
    if (_autoCloseActive && mounted) {
      setState(() => _autoCloseActive = false);
    }
  }

  void _handlePrint() {
    _cancelAutoClose();
    widget.onPrint?.call();
  }

  void _handleClose() {
    _timer?.cancel();
    _timer = null;
    if (mounted) {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final formattedBillCode = formatPaidBillCode(widget.orderCode);
    final badge = formatPaidBillBadge(
      tableName: widget.tableName,
      takeawayCode: widget.takeawayCode,
    );
    final isTakeawayBadge =
        (widget.takeawayCode ?? '').trim().isNotEmpty ||
            (badge != null && badge.startsWith('🛍️'));
    final methodDisplay = formatPaidBillMethod(
      widget.method,
      bankInfo: widget.bankInfo,
    );
    final timeDisplay = formatPaidBillTime(_paidAt);
    final closeLabel = _autoCloseActive ? 'Đóng (${_secondsLeft}s)' : 'Đóng';

    return Dialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
      insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 400),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 22, 20, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Animated green checkmark icon
              Center(
                child: TweenAnimationBuilder<double>(
                  tween: Tween<double>(begin: 0.55, end: 1.0),
                  duration: const Duration(milliseconds: 360),
                  curve: Curves.easeOutBack,
                  builder: (context, scale, child) => Transform.scale(
                    scale: scale.clamp(0.5, 1.2).toDouble(),
                    child: child,
                  ),
                  child: Container(
                    width: 82,
                    height: 82,
                    decoration: BoxDecoration(
                      color: Colors.green.shade50,
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: Colors.green.shade300,
                        width: 2.5,
                      ),
                    ),
                    child: Icon(
                      Icons.check_circle_rounded,
                      color: Colors.green.shade600,
                      size: 62,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 12),

              // Title
              Text(
                'THANH TOÁN THÀNH CÔNG',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w900,
                  letterSpacing: 0.5,
                  color: Colors.green.shade800,
                ),
              ),
              const SizedBox(height: 14),

              // BIG highlighted Bill Number Card
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 14,
                ),
                decoration: BoxDecoration(
                  color: const Color(0xFFF0FDF4),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(
                    color: Colors.green.shade400,
                    width: 1.8,
                  ),
                ),
                child: Column(
                  children: [
                    Text(
                      'SỐ BILL: $formattedBillCode',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 0.6,
                        color: Colors.green.shade900,
                      ),
                    ),
                    if (badge != null) ...[
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 5,
                        ),
                        decoration: BoxDecoration(
                          color: isTakeawayBadge
                              ? Colors.deepOrange.shade50
                              : Colors.green.shade100,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(
                            color: isTakeawayBadge
                                ? Colors.deepOrange.shade300
                                : Colors.green.shade300,
                          ),
                        ),
                        child: Text(
                          badge,
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                            color: isTakeawayBadge
                                ? Colors.deepOrange.shade900
                                : Colors.green.shade900,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 14),

              // Paid Amount in large bold text
              Text(
                '${fmtNum(widget.amount)}đ',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 30,
                  fontWeight: FontWeight.w900,
                  color: cs.primary,
                  letterSpacing: 0.3,
                ),
              ),
              const SizedBox(height: 14),

              // Payment details box
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.grey.shade50,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: Colors.grey.shade200),
                ),
                child: Column(
                  children: [
                    _detailRow(
                      label: 'Phương thức',
                      value: methodDisplay,
                      emphasize: true,
                    ),
                    const Divider(height: 14),
                    _detailRow(
                      label: 'Thời gian',
                      value: timeDisplay,
                    ),
                    if (widget.itemCount != null && widget.itemCount! > 0) ...[
                      const Divider(height: 14),
                      _detailRow(
                        label: 'Số món',
                        value: '${widget.itemCount} món',
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 18),

              // Action buttons
              if (widget.onPrint != null)
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: _handlePrint,
                        style: OutlinedButton.styleFrom(
                          padding: const EdgeInsets.symmetric(
                            vertical: 13,
                            horizontal: 8,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: const Text(
                          '🖨️ In hóa đơn',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 13.5,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton(
                        onPressed: _handleClose,
                        style: FilledButton.styleFrom(
                          backgroundColor: Colors.green.shade700,
                          padding: const EdgeInsets.symmetric(
                            vertical: 13,
                            horizontal: 8,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: Text(
                          closeLabel,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 14,
                          ),
                        ),
                      ),
                    ),
                  ],
                )
              else
                FilledButton(
                  onPressed: _handleClose,
                  style: FilledButton.styleFrom(
                    backgroundColor: Colors.green.shade700,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: Text(
                    closeLabel,
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _detailRow({
    required String label,
    required String value,
    bool emphasize = false,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 13,
            color: Colors.grey.shade700,
            fontWeight: FontWeight.w500,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.right,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: emphasize ? FontWeight.w700 : FontWeight.w600,
              color: Colors.black87,
            ),
          ),
        ),
      ],
    );
  }
}
