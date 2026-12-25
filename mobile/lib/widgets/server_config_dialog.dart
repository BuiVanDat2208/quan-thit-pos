import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';

/// Hộp thoại cấu hình địa chỉ máy chủ (On-Premises LAN hoặc Cloud).
class ServerConfigDialog extends ConsumerStatefulWidget {
  const ServerConfigDialog({super.key});

  static Future<void> show(BuildContext context) {
    return showDialog<void>(
      context: context,
      builder: (_) => const ServerConfigDialog(),
    );
  }

  @override
  ConsumerState<ServerConfigDialog> createState() => _ServerConfigDialogState();
}

class _ServerConfigDialogState extends ConsumerState<ServerConfigDialog> {
  late DeployMode _mode;
  late TextEditingController _onpremCtrl;
  late TextEditingController _cloudCtrl;
  bool _testing = false;
  String? _testMessage;
  bool _testOk = false;

  @override
  void initState() {
    super.initState();
    final s = ref.read(settingsProvider);
    _mode = s.mode;
    _onpremCtrl = TextEditingController(text: s.onpremUrl);
    _cloudCtrl = TextEditingController(text: s.cloudUrl);
  }

  @override
  void dispose() {
    _onpremCtrl.dispose();
    _cloudCtrl.dispose();
    super.dispose();
  }

  String get _activeUrl {
    final u = (_mode == DeployMode.onprem ? _onpremCtrl.text : _cloudCtrl.text).trim();
    return u.endsWith('/') ? u.substring(0, u.length - 1) : u;
  }

  Future<void> _testConnection() async {
    setState(() {
      _testing = true;
      _testMessage = null;
    });
    try {
      final dio = Dio(
        BaseOptions(
          connectTimeout: const Duration(seconds: 45),
          receiveTimeout: const Duration(seconds: 45),
        ),
      );
      final res = await dio.get('$_activeUrl/api/v1/health');
      setState(() {
        _testOk = res.statusCode == 200;
        _testMessage = _testOk
            ? 'Kết nối thành công tới $_activeUrl'
            : 'Máy chủ phản hồi mã ${res.statusCode}';
      });
    } catch (e) {
      setState(() {
        _testOk = false;
        _testMessage = 'Không kết nối được: $_activeUrl';
      });
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  Future<void> _save() async {
    final cur = ref.read(settingsProvider);
    await ref.read(settingsProvider.notifier).update(
          cur.copyWith(
            mode: _mode,
            onpremUrl: _onpremCtrl.text.trim(),
            cloudUrl: _cloudCtrl.text.trim(),
          ),
        );
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Cấu hình máy chủ'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SegmentedButton<DeployMode>(
              segments: const [
                ButtonSegment(
                  value: DeployMode.onprem,
                  label: Text('On-Prem LAN'),
                  icon: Icon(Icons.lan),
                ),
                ButtonSegment(
                  value: DeployMode.cloud,
                  label: Text('Cloud'),
                  icon: Icon(Icons.cloud),
                ),
              ],
              selected: {_mode},
              onSelectionChanged: (v) => setState(() => _mode = v.first),
            ),
            const SizedBox(height: 16),
            if (_mode == DeployMode.onprem)
              TextField(
                controller: _onpremCtrl,
                decoration: const InputDecoration(
                  labelText: 'Địa chỉ máy chủ LAN (On-Prem)',
                  hintText: 'http://192.168.1.10:3000',
                  border: OutlineInputBorder(),
                ),
                keyboardType: TextInputType.url,
              )
            else
              TextField(
                controller: _cloudCtrl,
                decoration: const InputDecoration(
                  labelText: 'Địa chỉ máy chủ Cloud',
                  hintText: defaultCloudUrl,
                  border: OutlineInputBorder(),
                ),
                keyboardType: TextInputType.url,
              ),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: _testing ? null : _testConnection,
              icon: _testing
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.wifi_tethering),
              label: const Text('Kiểm tra kết nối (/health)'),
            ),
            if (_testMessage != null) ...[
              const SizedBox(height: 8),
              Text(
                _testMessage!,
                style: TextStyle(
                  color: _testOk ? Colors.green.shade700 : Colors.red.shade700,
                  fontSize: 13,
                ),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Hủy'),
        ),
        FilledButton(
          onPressed: _save,
          child: const Text('Lưu cấu hình'),
        ),
      ],
    );
  }
}
