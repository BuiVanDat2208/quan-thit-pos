import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

import '../core/app_updater_service.dart';
import '../core/utils.dart';

/// Hiển thị hộp thoại cập nhật ứng dụng OTA (Material 3).
///
/// Nếu [preDownloadedApkPath] khác null, hộp thoại sẽ mở ở chế độ sẵn sàng cài ngay
/// (0 giây chờ vì Android đã tải ngầm hoàn tất khi tắt màn hình).
Future<void> showUpdateDialog(
  BuildContext context,
  AppUpdateCheckResult result, {
  String? preDownloadedApkPath,
}) async {
  final remote = result.remote;
  if (remote == null) return;

  await showDialog<void>(
    context: context,
    barrierDismissible: !remote.forceUpdate,
    builder: (ctx) => _AppUpdateDialog(
      result: result,
      preDownloadedApkPath: preDownloadedApkPath,
    ),
  );
}

enum _UpdatePhase {
  idle,
  readyToInstall,
  downloading,
  permissionRequired,
  installing,
  error,
}

class _AppUpdateDialog extends StatefulWidget {
  const _AppUpdateDialog({
    required this.result,
    this.preDownloadedApkPath,
  });

  final AppUpdateCheckResult result;
  final String? preDownloadedApkPath;

  @override
  State<_AppUpdateDialog> createState() => _AppUpdateDialogState();
}

class _AppUpdateDialogState extends State<_AppUpdateDialog> {
  _UpdatePhase _phase = _UpdatePhase.idle;
  double _progress = 0.0;
  int _received = 0;
  int _total = 0;
  String? _downloadedPath;
  String? _errorMessage;
  CancelToken? _cancelToken;
  bool _startingBgDownload = false;

  AppUpdateInfo get _remote => widget.result.remote!;

  @override
  void initState() {
    super.initState();
    final prePath = widget.preDownloadedApkPath?.trim();
    if (prePath != null && prePath.isNotEmpty) {
      _downloadedPath = prePath;
      _phase = _UpdatePhase.readyToInstall;
    }
  }

  @override
  void dispose() {
    if (_phase == _UpdatePhase.downloading && _cancelToken != null && !_cancelToken!.isCancelled) {
      _cancelToken!.cancel('Dialog closed');
    }
    super.dispose();
  }

  String _formatMegabytes(int bytes) {
    final mb = bytes / (1024 * 1024);
    return mb.toStringAsFixed(1);
  }

  Future<void> _startDownloadAndInstall() async {
    final token = CancelToken();
    setState(() {
      _cancelToken = token;
      _phase = _UpdatePhase.downloading;
      _progress = 0.0;
      _received = 0;
      _total = 0;
      _errorMessage = null;
    });

    try {
      final path = await AppUpdaterService.instance.getDownloadedApkPath();
      final status = await AppUpdaterService.instance.downloadAndInstall(
        apkUrl: _remote.apkUrl,
        cancelToken: token,
        onProgress: (double progress, int received, int total) {
          if (!mounted) return;
          setState(() {
            _progress = progress.clamp(0.0, 1.0).toDouble();
            _received = received;
            _total = total;
          });
        },
      );
      if (!mounted) return;
      _downloadedPath = path;
      _handleInstallStatus(status);
    } on DioException catch (e) {
      if (!mounted) return;
      if (CancelToken.isCancel(e)) {
        setState(() {
          _phase = _UpdatePhase.idle;
          _cancelToken = null;
        });
        return;
      }
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = 'Tải bản cập nhật thất bại: ${apiErrorMessage(e)}';
        _cancelToken = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = e.toString().replaceFirst(RegExp(r'^Exception:\s*'), '');
        _cancelToken = null;
      });
    }
  }

  Future<void> _startSilentBackgroundDownload() async {
    if (_startingBgDownload) return;
    setState(() => _startingBgDownload = true);
    try {
      final started =
          await AppUpdaterService.instance.triggerBackgroundDownloadNow(
        apkUrl: _remote.apkUrl,
        version: _remote.version,
        buildNumber: _remote.buildNumber,
        notes: _remote.notes,
      );
      if (!mounted) return;
      final messenger = ScaffoldMessenger.maybeOf(context);
      Navigator.of(context).pop();
      messenger?.showSnackBar(
        SnackBar(
          backgroundColor: started ? Colors.indigo.shade700 : Colors.orange.shade800,
          duration: const Duration(seconds: 4),
          content: Text(
            started
                ? '🌙 Đang tải ngầm bản v${_remote.version} — Tắt màn hình vẫn tiếp tục tải!'
                : 'Không thể khởi chạy tải ngầm trên thiết bị này.',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _startingBgDownload = false;
        _phase = _UpdatePhase.error;
        _errorMessage = e.toString().replaceFirst(RegExp(r'^Exception:\s*'), '');
      });
    }
  }

  Future<void> _retryInstallDownloadedApk() async {
    final path =
        _downloadedPath ?? await AppUpdaterService.instance.getDownloadedApkPath();
    final file = File(path);
    if (!await file.exists()) {
      if (_remote.apkUrl.isNotEmpty) {
        await _startDownloadAndInstall();
      } else if (mounted) {
        setState(() {
          _phase = _UpdatePhase.error;
          _errorMessage = 'Tệp APK tải ngầm không còn trên máy. Hãy kiểm tra cập nhật lại.';
        });
      }
      return;
    }

    try {
      final status = await AppUpdaterService.instance.installApkFile(path);
      if (!mounted) return;
      _downloadedPath = path;
      _handleInstallStatus(status);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = e.toString().replaceFirst(RegExp(r'^Exception:\s*'), '');
      });
    }
  }

  void _handleInstallStatus(String status) {
    if (status == AppUpdaterService.statusPermissionRequired) {
      setState(() {
        _phase = _UpdatePhase.permissionRequired;
        _cancelToken = null;
      });
    } else if (status == AppUpdaterService.statusInstalling) {
      setState(() {
        _phase = _UpdatePhase.installing;
        _progress = 1.0;
        _cancelToken = null;
      });
    } else {
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = 'Thiết bị hiện tại chưa hỗ trợ tự cài đặt APK trực tiếp.';
        _cancelToken = null;
      });
    }
  }

  void _cancelDownload() {
    if (_cancelToken != null && !_cancelToken!.isCancelled) {
      _cancelToken!.cancel('User cancelled');
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final canDismiss = !_remote.forceUpdate && _phase != _UpdatePhase.downloading;
    final pct = (_progress * 100).round().clamp(0, 100).toInt();

    return PopScope(
      canPop: canDismiss,
      child: AlertDialog(
        actionsOverflowButtonSpacing: 8,
        titlePadding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
        title: Row(
          children: [
            CircleAvatar(
              backgroundColor: _phase == _UpdatePhase.readyToInstall
                  ? Colors.green.shade100
                  : cs.primary.withOpacity(0.14),
              child: Icon(
                _phase == _UpdatePhase.readyToInstall
                    ? Icons.download_done_rounded
                    : Icons.system_update_rounded,
                color: _phase == _UpdatePhase.readyToInstall
                    ? Colors.green.shade800
                    : cs.primary,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                _phase == _UpdatePhase.readyToInstall
                    ? 'Bản cập nhật đã sẵn sàng!'
                    : 'Có bản cập nhật mới!',
                style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
              ),
            ),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Phiên bản hiện tại -> phiên bản mới
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: cs.primaryContainer.withOpacity(0.45),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'v${widget.result.currentVersion} (Build ${widget.result.currentBuildNumber})',
                            style: const TextStyle(
                              fontSize: 12.5,
                              color: Colors.black54,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                        Icon(Icons.arrow_forward_rounded, size: 16, color: cs.primary),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            'v${_remote.version} (Build ${_remote.buildNumber})',
                            textAlign: TextAlign.end,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.bold,
                              color: cs.primary,
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (_remote.publishedAt.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        'Phát hành: ${fmtDate(_remote.publishedAt)}',
                        style: const TextStyle(fontSize: 11.5, color: Colors.black54),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 12),

              // Ghi chú thay đổi (changelog)
              if (_remote.notes.isNotEmpty) ...[
                const Text(
                  'Điểm mới trong bản cập nhật:',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                ),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.grey.shade100,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.grey.shade300),
                  ),
                  child: Text(
                    _remote.notes,
                    style: const TextStyle(fontSize: 13, height: 1.4),
                  ),
                ),
                const SizedBox(height: 12),
              ],

              // Cam kết giữ nguyên dữ liệu
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                decoration: BoxDecoration(
                  color: Colors.green.shade50,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: Colors.green.shade200),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.verified_user_outlined,
                        size: 18, color: Colors.green.shade700),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Dữ liệu đơn hàng, sản phẩm, nhân viên & mật khẩu được giữ nguyên 100%',
                        style: TextStyle(
                          fontSize: 12,
                          color: Colors.green.shade900,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ],
                ),
              ),

              // Banner đã tải ngầm xong sẵn sàng cài ngay (0 giây chờ)
              if (_phase == _UpdatePhase.readyToInstall) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.teal.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.teal.shade300),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        Icons.bolt_rounded,
                        size: 18,
                        color: Colors.teal.shade800,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          '✅ Bản v${_remote.version} đã tải ngầm xong — Bấm Cài ngay (0 giây chờ!)',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: Colors.teal.shade900,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              // Thanh tiến trình khi đang tải
              if (_phase == _UpdatePhase.downloading) ...[
                const SizedBox(height: 14),
                ClipRRect(
                  borderRadius: BorderRadius.circular(6),
                  child: LinearProgressIndicator(
                    value: _total > 0 ? _progress : null,
                    minHeight: 8,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  _total > 0
                      ? '$pct% — ${_formatMegabytes(_received)} / ${_formatMegabytes(_total)} MB'
                      : 'Đang tải bản cập nhật... ${_formatMegabytes(_received)} MB',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],

              // Yêu cầu bật quyền nguồn không xác định
              if (_phase == _UpdatePhase.permissionRequired) ...[
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.orange.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.orange.shade300),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.security_update_warning_rounded,
                          size: 18, color: Colors.orange.shade800),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Vui lòng bật "Cho phép từ nguồn này" rồi bấm Cài đặt ngay',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: Colors.orange.shade900,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              // Đã mở trình cài đặt Android
              if (_phase == _UpdatePhase.installing) ...[
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.blue.shade50,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.blue.shade200),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.check_circle_outline,
                          size: 18, color: Colors.blue.shade700),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Đã tải xong và mở trình cài đặt Android. Chọn "Cập nhật" để hoàn tất.',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w500,
                            color: Colors.blue.shade900,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              // Lỗi khi tải / cài đặt
              if (_phase == _UpdatePhase.error && _errorMessage != null) ...[
                const SizedBox(height: 14),
                Text(
                  _errorMessage!,
                  style: TextStyle(
                    fontSize: 12.5,
                    color: cs.error,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ],
          ),
        ),
        actions: _buildActions(context),
      ),
    );
  }

  List<Widget> _buildActions(BuildContext context) {
    switch (_phase) {
      case _UpdatePhase.idle:
        return [
          if (!_remote.forceUpdate)
            TextButton(
              onPressed:
                  _startingBgDownload ? null : () => Navigator.of(context).pop(),
              child: const Text('Để sau'),
            ),
          if (Platform.isAndroid && _remote.apkUrl.isNotEmpty)
            OutlinedButton.icon(
              onPressed:
                  _startingBgDownload ? null : _startSilentBackgroundDownload,
              icon: _startingBgDownload
                  ? const SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.nightlight_round, size: 17),
              label: const Text('🌙 Tải ngầm (tắt màn hình vẫn tải)'),
            ),
          FilledButton.icon(
            onPressed: _startingBgDownload ? null : _startDownloadAndInstall,
            icon: const Icon(Icons.download_rounded, size: 18),
            label: const Text('Cập nhật ngay'),
          ),
        ];

      case _UpdatePhase.readyToInstall:
        return [
          if (!_remote.forceUpdate)
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Để sau'),
            ),
          FilledButton.icon(
            onPressed: _retryInstallDownloadedApk,
            icon: const Icon(Icons.install_mobile_rounded, size: 18),
            label: const Text('Cài ngay (0 giây chờ!)'),
          ),
        ];

      case _UpdatePhase.downloading:
        return [
          TextButton(
            onPressed: _cancelDownload,
            child: const Text('Hủy tải'),
          ),
        ];

      case _UpdatePhase.permissionRequired:
        return [
          if (!_remote.forceUpdate)
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Đóng'),
            ),
          FilledButton.icon(
            onPressed: _retryInstallDownloadedApk,
            icon: const Icon(Icons.install_mobile_rounded, size: 18),
            label: const Text('Cài đặt ngay'),
          ),
        ];

      case _UpdatePhase.installing:
        return [
          TextButton(
            onPressed: _retryInstallDownloadedApk,
            child: const Text('Cài đặt lại'),
          ),
          if (!_remote.forceUpdate)
            FilledButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Đóng'),
            ),
        ];

      case _UpdatePhase.error:
        return [
          if (!_remote.forceUpdate)
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Đóng'),
            ),
          FilledButton.icon(
            onPressed: _startDownloadAndInstall,
            icon: const Icon(Icons.refresh_rounded, size: 18),
            label: const Text('Thử lại'),
          ),
        ];
    }
  }
}
