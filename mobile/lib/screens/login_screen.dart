import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../providers/app_providers.dart';
import '../widgets/server_config_dialog.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _identifierCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  bool _activation = false;
  bool _saved = false;
  String? _key;
  bool _obscure = true;
  bool _slowLogin = false;
  Timer? _slowLoginTimer;

  @override
  void dispose() {
    _slowLoginTimer?.cancel();
    _identifierCtrl.dispose();
    _passCtrl.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (ref.read(authProvider).loading) return;
    if (!_formKey.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    _slowLoginTimer?.cancel();
    setState(() => _slowLogin = false);
    _slowLoginTimer = Timer(const Duration(seconds: 3), () {
      if (mounted) {
        setState(() => _slowLogin = true);
      }
    });
    try {
      await ref
          .read(authProvider.notifier)
          .login(_identifierCtrl.text, _passCtrl.text,
            newPassword: _activation ? _next.text : null,
            onActivation: () {
              if (mounted) setState(() => _activation = true);
            });
    } finally {
      _slowLoginTimer?.cancel();
      if (mounted) {
        setState(() => _slowLogin = false);
      }
    }
  }

  String _serverHostLabel(String url) {
    final uri = Uri.tryParse(url.trim());
    if (uri != null && uri.host.isNotEmpty) {
      return uri.hasPort ? '${uri.host}:${uri.port}' : uri.host;
    }
    return url.replaceFirst(RegExp(r'^https?://'), '');
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final settings = ref.watch(settingsProvider);
    final key = 'pos.phone:${settings.serverUrl}';
    if (_key != key) {
      _key = key;
      _identifierCtrl.text = ref.read(sharedPrefsProvider).getString(key) ?? '';
      _saved = _identifierCtrl.text.length == 10;
      _activation = false;
      _passCtrl.clear();
      _next.clear();
      _confirm.clear();
    }
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(
        title: const Text(
          'Quán Thịt',
          style: TextStyle(fontWeight: FontWeight.bold),
        ),
        actions: [
          TextButton.icon(
            onPressed: () => ServerConfigDialog.show(context),
            icon: Icon(
              settings.mode == DeployMode.onprem ? Icons.lan : Icons.cloud,
              size: 18,
            ),
            label: Text(
              settings.mode == DeployMode.onprem ? 'On-Prem LAN' : 'Cloud',
            ),
          ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Form(
                key: _formKey,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(
                      child: Container(
                        width: 118,
                        height: 118,
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(24),
                          border: Border.all(
                            color: cs.primary.withOpacity(0.24),
                            width: 1.5,
                          ),
                          boxShadow: [
                            BoxShadow(
                              color: cs.primary.withOpacity(0.22),
                              blurRadius: 18,
                              offset: const Offset(0, 6),
                            ),
                          ],
                        ),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(16),
                          child: Image.asset(
                            'assets/images/logo.jpg',
                            fit: BoxFit.contain,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    Text(
                      'Quán Thịt POS',
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                            fontWeight: FontWeight.w800,
                            color: cs.primary,
                          ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Bán nhanh • Thu chuẩn • Quản gọn',
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                            fontWeight: FontWeight.w500,
                            color: cs.onSurfaceVariant,
                          ),
                    ),
                    const SizedBox(height: 8),
                    Center(
                      child: InkWell(
                        onTap: () => ServerConfigDialog.show(context),
                        borderRadius: BorderRadius.circular(999),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 6,
                          ),
                          decoration: BoxDecoration(
                            color: Colors.green.shade50,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: Colors.green.shade300),
                          ),
                          child: Text(
                            '☁️ Máy chủ chung: ${_serverHostLabel(settings.serverUrl)}',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: Colors.green.shade900,
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Đăng nhập bằng SĐT + Mật khẩu để đồng bộ thời gian thực trên tất cả máy trong quán',
                      textAlign: TextAlign.center,
                      style: Theme.of(context)
                          .textTheme
                          .bodySmall
                          ?.copyWith(color: cs.onSurfaceVariant),
                    ),
                    const SizedBox(height: 20),
                    if (_saved || _activation)
                      Wrap(alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text('••• ••• ${_identifierCtrl.text.substring(_identifierCtrl.text.length - 4)}'),
                          TextButton(onPressed: auth.loading ? null : () {
                            ref.read(sharedPrefsProvider).remove(key);
                            setState(() {
                              _saved = false;
                              _activation = false;
                              _obscure = true;
                              _identifierCtrl.clear();
                              _passCtrl.clear();
                              _next.clear();
                              _confirm.clear();
                            });
                          }, child: const Text('Đổi tài khoản')),
                        ])
                    else TextFormField(
                      key: const ValueKey('identifier'),
                      enabled: !auth.loading,
                      controller: _identifierCtrl,
                      keyboardType: TextInputType.text,
                      textInputAction: TextInputAction.next,
                      decoration: const InputDecoration(
                        labelText: 'Số điện thoại hoặc Email',
                        hintText: 'Số điện thoại hoặc email',
                        prefixIcon: Icon(Icons.person_outline),
                        border: OutlineInputBorder(),
                      ),
                      validator: (v) => (v == null || v.trim().isEmpty)
                          ? 'Nhập số điện thoại hoặc email'
                          : null,
                    ),
                    const SizedBox(height: 14),
                    if (_activation) ...[
                      TextFormField(
                        key: const ValueKey('newPassword'),
                        controller: _next, obscureText: true,
                        enabled: !auth.loading,
                        decoration: const InputDecoration(labelText: 'Mật khẩu mới', border: OutlineInputBorder()),
                        validator: (v) => (v ?? '').trim().length < 8 || v == _passCtrl.text
                            ? 'Ít nhất 8 ký tự, khác mã SMS' : null,
                      ),
                      const SizedBox(height: 14),
                      TextFormField(
                        controller: _confirm, obscureText: true,
                        enabled: !auth.loading,
                        decoration: const InputDecoration(labelText: 'Nhập lại mật khẩu', border: OutlineInputBorder()),
                        validator: (v) => v != _next.text ? 'Mật khẩu chưa trùng khớp' : null,
                        onFieldSubmitted: (_) => _submit(),
                      ),
                    ] else TextFormField(
                      key: const ValueKey('password'),
                      enabled: !auth.loading,
                      controller: _passCtrl,
                      obscureText: _obscure,
                      textInputAction: TextInputAction.done,
                      onFieldSubmitted: (_) => _submit(),
                      decoration: InputDecoration(
                        labelText: 'Mật khẩu',
                        prefixIcon: const Icon(Icons.lock_outline),
                        border: const OutlineInputBorder(),
                        suffixIcon: IconButton(
                          icon: Icon(
                            _obscure ? Icons.visibility : Icons.visibility_off,
                          ),
                          onPressed: () => setState(() => _obscure = !_obscure),
                        ),
                      ),
                      validator: (v) =>
                          (v == null || v.isEmpty) ? 'Nhập mật khẩu' : null,
                    ),
                    if (auth.error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: cs.errorContainer,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          auth.error!,
                          style: TextStyle(color: cs.onErrorContainer),
                        ),
                      ),
                    ],
                    const SizedBox(height: 18),
                    FilledButton(
                      onPressed: auth.loading ? null : _submit,
                      style: FilledButton.styleFrom(
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      child: auth.loading
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : Text(
                              _activation ? 'Lưu và đăng nhập' : 'Đăng nhập',
                              style: const TextStyle(
                                fontSize: 15.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                    ),
                    if (auth.loading && _slowLogin) ...[
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.amber.shade50,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: Colors.amber.shade300),
                        ),
                        child: Row(
                          children: [
                            SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.amber.shade900,
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                'Đang kết nối máy chủ chung (có thể mất 15–30s lần đầu)...',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                  color: Colors.amber.shade900,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 18),
                    const Text(
                      'Lần đầu đăng nhập? Dùng số điện thoại và mật khẩu tạm trong SMS do chủ quán cấp.',
                      textAlign: TextAlign.center,
                    ),
                    OutlinedButton.icon(
                      onPressed: () => ServerConfigDialog.show(context),
                      icon: const Icon(Icons.dns_outlined),
                      label:
                          const Text('Cấu hình máy chủ (On-Prem LAN / Cloud)'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
