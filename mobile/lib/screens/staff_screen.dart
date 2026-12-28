import 'dart:async';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/system_notification_service.dart';
import '../core/utils.dart';
import '../providers/app_providers.dart';
import '../providers/notification_provider.dart';

class _StaffItem {
  final String id;
  final String name;
  final String phone;
  final String email;
  final String role;
  final bool isActive;
  final bool pending;
  final bool? online;
  final String? createdAt;

  const _StaffItem({
    required this.id,
    required this.name,
    required this.phone,
    required this.email,
    required this.role,
    required this.isActive,
    this.pending = false,
    this.online,
    this.createdAt,
  });

  bool get isOwner => role.toUpperCase() == 'OWNER';

  String get roleLabel {
    switch (role.toUpperCase()) {
      case 'OWNER':
        return 'Chủ sở hữu';
      case 'MANAGER':
        return 'Quản lý';
      default:
        return 'Thu ngân';
    }
  }

  factory _StaffItem.fromApi(Map<String, dynamic> j) => _StaffItem(
        id: asStr(j['id']) ?? '',
        name: asStr(j['fullName']) ?? asStr(j['name']) ?? 'Nhân viên',
        phone: asStr(j['phone']) ?? '',
        email: asStr(j['email']) ?? '',
        role: (asStr(j['role']) ?? 'CASHIER').toUpperCase(),
        pending: j['pendingActivation'] == true,
        online: j['online'] as bool?,
        isActive: j['active'] is bool ? j['active'] == true : j.containsKey('isActive')
            ? j['isActive'] != false
            : asInt(j['active'] ?? 1) != 0,
        createdAt: asStr(j['createdAt']),
      );

  factory _StaffItem.fromLocal(Map<String, dynamic> m) => _StaffItem(
        id: asStr(m['id']) ?? '',
        name: asStr(m['name']) ?? 'Nhân viên',
        phone: asStr(m['phone']) ?? '',
        email: asStr(m['email']) ?? '',
        role: (asStr(m['role']) ?? 'CASHIER').toUpperCase(),
        isActive: asInt(m['active'] ?? 1) != 0,
        createdAt: asStr(m['createdAt']),
      );
}

/// Màn hình Quản lý nhân viên (tạo tài khoản bằng SĐT, đổi mật khẩu, khóa/mở, xóa).
/// Dành cho Chủ sở hữu (OWNER) và Quản lý (MANAGER).
class StaffScreen extends ConsumerStatefulWidget {
  const StaffScreen({super.key});

  @override
  ConsumerState<StaffScreen> createState() => _StaffScreenState();
}

class _StaffScreenState extends ConsumerState<StaffScreen> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  bool _offlineMode = false;
  String? _errorText;
  List<_StaffItem> _staff = [];
  StreamSubscription<Map<String, dynamic>>? _dataChangedSub;

  @override
  void initState() {
    super.initState();
    Future.microtask(_loadStaff);
    _dataChangedSub = ref
        .read(socketServiceProvider)
        .dataChangedStream
        .listen((_) {
      if (mounted) _loadStaff();
    });
  }

  @override
  void dispose() {
    _dataChangedSub?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  String _cleanError(Object e) {
    final msg = apiErrorMessage(e);
    return msg.replaceFirst(RegExp(r'^Exception:\s*'), '');
  }

  int _staffRequest = 0;
  Future<void> _loadStaff() async {
    final request = ++_staffRequest;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    final settings = ref.read(settingsProvider);

    if (!settings.standaloneMode) {
      try {
        final res = await ref.read(apiClientProvider).get('/users', query: {
          'page': 1,
          'limit': 100,
        });
        final list = unwrapList(res.data)
            .map((e) => _StaffItem.fromApi(asMap(e)))
            .toList();
        if (mounted && request == _staffRequest) {
          setState(() {
            _staff = list;
            _offlineMode = false;
            _errorText = null;
            _loading = false;
          });
        }
        return;
      } catch (e) {
        if (mounted && request == _staffRequest) {
          setState(() {
            _offlineMode = false;
            _errorText = _cleanError(e);
            _loading = false;
          });
        }
        return;
      }
    }

    final rows = await ref.read(localDbProvider).getLocalUsers();
    final list = rows.map(_StaffItem.fromLocal).toList();
    if (mounted && request == _staffRequest) {
      setState(() {
        _staff = list;
        _offlineMode = true;
        _errorText = null;
        _loading = false;
      });
    }
  }

  Future<void> _showCreateStaffDialog([_StaffItem? resend]) async {
    final online = !ref.read(settingsProvider).standaloneMode;
    final owner = ref.read(authProvider).user?.role == 'OWNER';
    bool invite = owner && online;
    Map<String,dynamic>? draft;
    final formKey = GlobalKey<FormState>();
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    nameCtrl.text = resend?.name ?? '';
    phoneCtrl.text = resend?.phone ?? '';
    String role = resend?.role ?? 'CASHIER';
    bool obscure = true;
    bool saving = false;
    String? errText;

    final created = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 20),
          title: resend!=null ? const Text('Mời riêng qua Zalo') : const Row(
            children: [
              Icon(Icons.person_add_alt_1_rounded),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Thêm nhân viên',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
                ),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Form(
              key: formKey,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextFormField(
                    enabled: resend == null && !saving,
                    controller: nameCtrl,
                    textCapitalization: TextCapitalization.words,
                    decoration: const InputDecoration(
                      labelText: 'Họ tên nhân viên *',
                      prefixIcon: Icon(Icons.badge_outlined),
                      border: OutlineInputBorder(),
                    ),
                    validator: (v) => (v == null || v.trim().isEmpty)
                        ? 'Nhập họ tên nhân viên'
                        : null,
                  ),
                  const SizedBox(height: 12),
                  TextFormField(
                    enabled: resend == null && !saving,
                    controller: phoneCtrl,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'Số điện thoại đăng nhập *',
                      hintText: 'VD: 0912345678',
                      prefixIcon: Icon(Icons.phone_android_outlined),
                      border: OutlineInputBorder(),
                    ),
                    validator: (v) {
                      final digits =
                          (v ?? '').replaceAll(RegExp(r'[^0-9]'), '');
                      if (digits.length < 9) {
                        return 'Nhập số điện thoại hợp lệ (tối thiểu 9 số)';
                      }
                      return null;
                    },
                  ),
                  const SizedBox(height: 12),
                  if (owner && online) ...[
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Mời riêng qua Zalo'),
                      subtitle: invite ? const Text('Mã dùng một lần trong 10 phút. Bạn tự gửi cho nhân viên qua Zalo.') : null,
                      value: invite, onChanged: saving || resend != null ? null : (v) => setDlg(() {
                        invite = v;
                        passCtrl.clear();
                        obscure = true;
                      }),
                    ),
                  ],
                  if (resend!=null && !resend.pending) const Text('Mật khẩu hiện tại vẫn dùng được đến khi nhân viên đặt mật khẩu mới.'),
                  const SizedBox(height: 10),
                  TextFormField(
                    enabled: !saving,
                    controller: passCtrl,
                    obscureText: obscure,
                    decoration: InputDecoration(
                      labelText: invite ? 'Mật khẩu chủ quán' : 'Mật khẩu nhân viên',
                      hintText: invite ? 'Xác nhận tạo lời mời' : 'Tối thiểu 8 ký tự',
                      prefixIcon: const Icon(Icons.lock_outline),
                      border: const OutlineInputBorder(),
                      suffixIcon: IconButton(
                        icon: Icon(
                          obscure ? Icons.visibility : Icons.visibility_off,
                        ),
                        onPressed: () => setDlg(() => obscure = !obscure),
                      ),
                    ),
                    validator: (v) => (v == null || v.length < (invite ? 1 : 8))
                        ? (invite ? 'Nhập mật khẩu chủ quán' : 'Mật khẩu tối thiểu 8 ký tự')
                        : null,
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Vai trò:',
                    style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    children: [
                      ChoiceChip(
                        label: const Text('Thu ngân'),
                        selected: role == 'CASHIER',
                        onSelected: saving || resend != null ? null : (_) => setDlg(() => role = 'CASHIER'),
                      ),
                      ChoiceChip(
                        label: const Text('Quản lý'),
                        selected: role == 'MANAGER',
                        onSelected: saving || resend != null ? null : (_) => setDlg(() => role = 'MANAGER'),
                      ),
                    ],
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
          ),
          actions: [
            TextButton(
              onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      if (!formKey.currentState!.validate()) return;
                      setDlg(() {
                        saving = true;
                        errText = null;
                      });
                      final cleanName = nameCtrl.text.trim();
                      final cleanPhone = phoneCtrl.text
                          .replaceAll(RegExp(r'[\s\-\.\(\)]'), '')
                          .trim();
                      final pwd = passCtrl.text;
                      final settings = ref.read(settingsProvider);
                      final storeId = ref.read(selectedStoreIdProvider);

                      try {
                        if (invite || !settings.standaloneMode) {
                          final result = await ref.read(apiClientProvider).post(invite ? '/staff-invitations' : '/users', {
                            'fullName': cleanName,
                            'phone': cleanPhone,
                            if (invite) 'confirmPassword': pwd else 'password': pwd,
                            if (invite) ...{'delivery':'device', 'channel':'zalo'},
                            if (resend!=null) 'employeeId':resend.id,
                            'role': role,
                            if (storeId != null) 'storeIds': [storeId],
                          });
                          if (invite) {
                            final message = asMap(asMap(result.data)['draft']);
                            final expected = cleanPhone.replaceFirst(RegExp(r'^\+84'), '0');
                            if (message['channel'] != 'zalo' || message['phone'] != expected ||
                                !RegExp(r'^0[35789]\d{8}$').hasMatch(expected) ||
                                message['body'] is! String || message['until'] is! int) {
                              throw Exception('Kiểm tra lại số điện thoại và lời mời.');
                            }
                            draft = message;
                          }
                        } else {
                          await ref.read(localDbProvider).createLocalStaff(
                                name: cleanName,
                                phone: cleanPhone,
                                password: pwd,
                                role: role,
                              );
                        }

                        if (invite) {
                          if (ctx.mounted) Navigator.of(ctx).pop(true);
                          return;
                        }
                        final roleTxt =
                            role == 'MANAGER' ? 'Quản lý' : 'Thu ngân';
                        await ref.read(notificationProvider.notifier).notify(
                              'Tạo nhân viên mới: $cleanName',
                              'SĐT: $cleanPhone • Vai trò: $roleTxt',
                              type: 'info',
                            );
                        await SystemNotificationService.instance
                            .showNotification(
                          title: 'Quan Thit • Tạo nhân viên mới',
                          body: '$cleanName • SĐT: $cleanPhone • $roleTxt',
                        );

                        if (ctx.mounted) Navigator.of(ctx).pop(true);
                      } catch (e) {
                        setDlg(() {
                          saving = false;
                          errText = _cleanError(e);
                        });
                      }
                    },
              child: saving
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : Text(invite ? 'Tạo lời mời' : 'Tạo nhân viên'),
            ),
          ],
        ),
      ),
    );

    nameCtrl.dispose();
    phoneCtrl.dispose();
    passCtrl.dispose();

    if (created == true) {
      if (draft!=null && mounted) {
        await showDialog<void>(context: context, builder: (_) => ZaloInvitationDialog(
          phone: draft!['phone'], name: draft!['name'], body: draft!['body'], until: draft!['until'],
        ));
        if (mounted) await _loadStaff();
        return;
      }
      if (!mounted) return;
      await _loadStaff();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.green,
            content: const Text('Đã tạo tài khoản nhân viên.'),
          ),
        );
      }
    }
  }

  Future<void> _salaryBank(_StaffItem item) async {
    final path='/salary-account/${Uri.encodeComponent(item.id)}';
    final api=ref.read(apiClientProvider);
    final Map<String,dynamic> data;
    try {
      data=asMap((await api.get(path)).data);
    } catch(e) {
      if(mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(apiErrorMessage(e))));
      return;
    }
    if(!mounted) return;
    final banks=asMap(data['banks']).entries.toList()..sort((a,b)=>a.value.toString().compareTo(b.value.toString()));
    final account=asMap(data['account']);
    String? bank=asStr(account['bankBin']);
    final number=TextEditingController(text:asStr(account['accountNo']));
    final holder=TextEditingController(text:asStr(account['accountName']));
    final password=TextEditingController();
    String? error;
    bool saving=false;
    final result=await showDialog<bool>(context:context,barrierDismissible:false,builder:(ctx)=>StatefulBuilder(
      builder:(ctx,update)=>AlertDialog(
        scrollable:true,title:const Text('Tài khoản nhận lương'),
        content:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Container(padding:const EdgeInsets.all(14),decoration:BoxDecoration(color:const Color(0xff831c28),borderRadius:BorderRadius.circular(16)),
            child:Text('${item.name}\n${item.phone}',style:const TextStyle(color:Colors.white,fontWeight:FontWeight.bold))),
          const SizedBox(height:14),
          DropdownButtonFormField<String>(isExpanded:true,value:bank,
            decoration:const InputDecoration(labelText:'Ngân hàng',border:OutlineInputBorder()),
            items:[for(final b in banks) DropdownMenuItem<String>(value:b.key,child:Text(b.value.toString(),overflow:TextOverflow.ellipsis))],
            onChanged:saving?null:(v)=>update(()=>bank=v)),
          const SizedBox(height:14),
          TextField(enabled:!saving,controller:number,keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Số tài khoản',border:OutlineInputBorder())),
          const SizedBox(height:14),
          TextField(enabled:!saving,controller:holder,textCapitalization:TextCapitalization.characters,decoration:const InputDecoration(labelText:'Tên chủ tài khoản',border:OutlineInputBorder())),
          const SizedBox(height:14),
          TextField(enabled:!saving,controller:password,obscureText:true,decoration:const InputDecoration(labelText:'Mật khẩu chủ quán',border:OutlineInputBorder())),
          if(error!=null) Text(error!,style:const TextStyle(color:Colors.red)),
        ]),
        actions:[
          TextButton(onPressed:saving?null:()=>Navigator.pop(ctx),child:const Text('Hủy')),
          FilledButton(onPressed:saving?null:() async {
            update(()=>saving=true);
            try {
              await api.dio.put(path,data:{'bankBin':bank,'accountNo':number.text.replaceAll(RegExp(r'\s'),''),'accountName':holder.text.trim(),
                'confirmPassword':password.text,'revision':account['revision']??''});
              if(ctx.mounted) Navigator.pop(ctx,true);
            } catch(e) {
              if(ctx.mounted) update((){error=apiErrorMessage(e);saving=false;});
            }
          },child:const Text('Lưu tài khoản')),
        ],
      )));
    if(result==true && mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Đã lưu tài khoản nhận lương.')));
    await Future<void>.delayed(const Duration(milliseconds:400));
    number.dispose();holder.dispose();password.dispose();
  }

  Future<void> _changeStaffPassword(_StaffItem item) async {
    final passCtrl = TextEditingController();
    bool obscure = true;
    String? errText;
    bool saving = false;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text('Đổi mật khẩu • ${item.name}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (item.phone.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Text(
                    'SĐT: ${item.phone}',
                    style: const TextStyle(fontSize: 13, color: Colors.black54),
                  ),
                ),
              TextField(
                controller: passCtrl,
                obscureText: obscure,
                decoration: InputDecoration(
                  labelText: 'Mật khẩu mới (tối thiểu 6 ký tự)',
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
                const SizedBox(height: 8),
                Text(
                  errText!,
                  style: TextStyle(
                    color: Theme.of(ctx).colorScheme.error,
                    fontSize: 12,
                  ),
                ),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      final newPass = passCtrl.text;
                      if (newPass.length < 6) {
                        setDlg(() => errText = 'Mật khẩu mới tối thiểu 6 ký tự');
                        return;
                      }
                      setDlg(() {
                        saving = true;
                        errText = null;
                      });
                      try {
                        if (!ref.read(settingsProvider).standaloneMode) {
                          await ref
                              .read(apiClientProvider)
                              .patch('/users/${item.id}', {
                            'password': newPass,
                          });
                        } else {
                          await ref
                              .read(localDbProvider)
                              .updateLocalUserPassword(item.id, newPass);
                        }
                        if (ctx.mounted) Navigator.of(ctx).pop(true);
                      } catch (e) {
                        setDlg(() {
                          saving = false;
                          errText = _cleanError(e);
                        });
                      }
                    },
              child: const Text('Lưu mật khẩu'),
            ),
          ],
        ),
      ),
    );
    passCtrl.dispose();

    if (ok == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Đã đổi mật khẩu cho ${item.name}')),
      );
    }
  }

  Future<void> _toggleStaffActive(_StaffItem item) async {
    final nextActive = !item.isActive;
    try {
      if (!ref.read(settingsProvider).standaloneMode) {
        await ref.read(apiClientProvider).patch('/users/${item.id}', {
          'isActive': nextActive,
        });
        try {
          await ref
              .read(localDbProvider)
              .toggleLocalUserActive(item.id, nextActive);
        } catch (_) {}
      } else {
        await ref
            .read(localDbProvider)
            .toggleLocalUserActive(item.id, nextActive);
      }
      await _loadStaff();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              nextActive
                  ? 'Đã mở khóa tài khoản ${item.name}'
                  : 'Đã khóa tài khoản ${item.name}',
            ),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(_cleanError(e))),
        );
      }
    }
  }

  Future<void> _deleteStaff(_StaffItem item) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Xóa nhân viên'),
        content: Text(
          'Bạn có chắc muốn xóa tài khoản "${item.name}" (${item.phone})?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Hủy'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Xóa'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    try {
      if (!ref.read(settingsProvider).standaloneMode) {
        await ref.read(apiClientProvider).delete('/users/${item.id}');
        try {
          await ref.read(localDbProvider).deleteLocalUser(item.id);
        } catch (_) {}
      } else {
        await ref.read(localDbProvider).deleteLocalUser(item.id);
      }
      await _loadStaff();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Đã xóa nhân viên ${item.name}')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(_cleanError(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final user = auth.user;
    final canManage = user?.isManagerOrOwner ?? false;
    final cs = Theme.of(context).colorScheme;

    if (!canManage) {
      return Scaffold(
        appBar: AppBar(title: const Text('Nhân viên')),
        body: const Center(
          child: Padding(
            padding: EdgeInsets.all(24),
            child: Text(
              'Chỉ Chủ sở hữu / Quản lý mới có quyền quản lý tài khoản nhân viên.',
              textAlign: TextAlign.center,
            ),
          ),
        ),
      );
    }

    final q = searchKey(_searchCtrl.text);
    final filtered = q.isEmpty
        ? _staff
        : _staff.where((s) {
            final key = searchKey('${s.name} ${s.phone} ${s.email} ${s.roleLabel}');
            return key.contains(q);
          }).toList();

    final activeCount = _staff.where((s) => s.isActive && !s.pending).length;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Nhân viên'),
        actions: [
          IconButton(
            tooltip: 'Tải lại danh sách',
            onPressed: _loadStaff,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _showCreateStaffDialog(),
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: const Text('Thêm nhân viên'),
      ),
      body: Column(
        children: [
          if (_offlineMode)
            Container(
              width: double.infinity,
              color: Colors.amber.shade50,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              child: const Text(
                'Đang quản lý nhân viên cục bộ (Offline SQLite — chỉ lưu riêng máy này).',
                style: TextStyle(fontSize: 12),
              ),
            ),
          if (_errorText != null)
            Container(
              width: double.infinity,
              color: Colors.red.shade50,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Không tải được danh sách từ máy chủ: $_errorText',
                      style: TextStyle(
                        fontSize: 12,
                        color: Colors.red.shade900,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: _loadStaff,
                    child: const Text('Thử lại'),
                  ),
                ],
              ),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _searchCtrl,
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                      hintText: 'Tìm theo tên hoặc số điện thoại...',
                      prefixIcon: const Icon(Icons.search),
                      isDense: true,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Wrap(
              children: [
                Text(
                  'Tổng: ${_staff.length} tài khoản • Hoạt động: $activeCount',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: cs.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _loadStaff,
              child: _loading && _staff.isEmpty
                  ? const Center(child: CircularProgressIndicator())
                  : filtered.isEmpty
                      ? const Center(
                          child: Text('Chưa có nhân viên nào phù hợp'),
                        )
                      : ListView.builder(
                          padding: const EdgeInsets.fromLTRB(12, 4, 12, 88),
                          itemCount: filtered.length,
                          itemBuilder: (_, i) {
                            final item = filtered[i];
                            final badgeColor = item.isOwner
                                ? cs.primary
                                : (item.role == 'MANAGER'
                                    ? Colors.indigo.shade700
                                    : Colors.teal.shade700);
                            return Card(
                              margin: const EdgeInsets.only(bottom: 8),
                              child: ListTile(
                                leading: CircleAvatar(
                                  backgroundColor: item.isActive
                                      ? badgeColor.withOpacity(0.14)
                                      : Colors.grey.shade200,
                                  child: Icon(
                                    item.isOwner
                                        ? Icons.workspace_premium_rounded
                                        : Icons.person_rounded,
                                    color: item.isActive
                                        ? badgeColor
                                        : Colors.grey,
                                  ),
                                ),
                                title: Text(item.name, style: TextStyle(
                                  fontSize: 16, fontWeight: FontWeight.w700,
                                  decoration: item.isActive ? null : TextDecoration.lineThrough,
                                )),
                                subtitle: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const SizedBox(height: 4),
                                    Text(item.phone.isEmpty ? item.email : item.phone,
                                      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                                    Text(item.roleLabel, style: TextStyle(fontSize: 13, color: badgeColor)),
                                    if (!item.isOwner && item.isActive && !_offlineMode &&
                                        item.phone.isNotEmpty && user?.role == 'OWNER')
                                      TextButton(
                                        style: TextButton.styleFrom(
                                          foregroundColor: const Color(0xff075bce),
                                          padding: const EdgeInsets.symmetric(vertical: 8),
                                          alignment: Alignment.centerLeft,
                                        ),
                                        onPressed: () => _showCreateStaffDialog(item),
                                        child: Text(item.pending ? 'Mời lại qua Zalo' : 'Mời qua Zalo'),
                                      ),
                                    if (!_offlineMode && item.isActive && !item.pending && item.online != null)
                                      Text(item.online! ? 'Đang kết nối' : 'Ngoại tuyến',style: TextStyle(fontSize:12,color:item.online! ? Colors.green.shade800 : Colors.grey.shade700)),
                                    if (item.pending && item.isActive)
                                      const Text('Chờ kích hoạt', style: TextStyle(color: Colors.orange)),
                                    if (!item.isActive)
                                      const Text(
                                        'Đang bị khóa',
                                        style: TextStyle(
                                          fontSize: 11,
                                          color: Colors.red,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                  ],
                                ),
                                trailing: item.isOwner ? null : PopupMenuButton<String>(
                                  onSelected: (action) {
                                    if (action=='bank') {
                                      _salaryBank(item);
                                    } else if (action == 'resend') {
                                      _showCreateStaffDialog(item);
                                    } else if (action == 'password') {
                                      _changeStaffPassword(item);
                                    } else if (action == 'toggle') {
                                      _toggleStaffActive(item);
                                    } else if (action == 'delete') {
                                      _deleteStaff(item);
                                    }
                                  },
                                  itemBuilder: (_) => [
                                    if (user?.role=='OWNER' && !_offlineMode)
                                      const PopupMenuItem(value:'bank',child:Text('Tài khoản lương')),
                                    if (!_offlineMode && item.phone.isNotEmpty && item.isActive && user?.role == 'OWNER')
                                      PopupMenuItem(value:'resend', child:Text(item.pending?'Mời lại qua Zalo':'Mời riêng qua Zalo')),
                                    if (!item.pending && !item.isOwner)
                                    const PopupMenuItem(
                                      value: 'password',
                                      child: ListTile(
                                        dense: true,
                                        contentPadding: EdgeInsets.zero,
                                        leading: Icon(Icons.lock_reset),
                                        title: Text('Đổi mật khẩu'),
                                      ),
                                    ),
                                    if (!item.isOwner)
                                      PopupMenuItem(
                                        value: 'toggle',
                                        child: ListTile(
                                          dense: true,
                                          contentPadding: EdgeInsets.zero,
                                          leading: Icon(
                                            item.isActive
                                                ? Icons.lock_outline
                                                : Icons.lock_open_outlined,
                                          ),
                                          title: Text(
                                            item.isActive
                                                ? 'Khóa tài khoản'
                                                : 'Mở khóa tài khoản',
                                          ),
                                        ),
                                      ),
                                    if (!item.isOwner)
                                      const PopupMenuItem(
                                        value: 'delete',
                                        child: ListTile(
                                          dense: true,
                                          contentPadding: EdgeInsets.zero,
                                          leading: Icon(
                                            Icons.delete_outline,
                                            color: Colors.red,
                                          ),
                                          title: Text(
                                            'Xóa nhân viên',
                                            style: TextStyle(color: Colors.red),
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
            ),
          ),
        ],
      ),
    );
  }
}

class ZaloInvitationDialog extends StatefulWidget {
  const ZaloInvitationDialog({super.key, required this.name, required this.phone,
    required this.body, required this.until, this.openProfile, this.copyText});
  final String name, phone, body;
  final int until;
  final Future<bool> Function(Uri)? openProfile;
  final Future<void> Function(String)? copyText;

  @override
  State<ZaloInvitationDialog> createState() => _ZaloInvitationDialogState();
}

class _ZaloInvitationDialogState extends State<ZaloInvitationDialog> {
  late final Timer _timer;
  bool _copied = false;
  bool _fallback = false;
  bool get _expired => DateTime.now().millisecondsSinceEpoch >= widget.until;

  @override
  void initState() {
    super.initState();
    final ms = (widget.until - DateTime.now().millisecondsSinceEpoch).clamp(0,600000).toInt();
    _timer = Timer(Duration(milliseconds: ms), () {
      if (mounted && ModalRoute.of(context)?.isCurrent == true) Navigator.pop(context);
    });
  }

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }

  Future<void> _copy() async {
    if (_expired) return;
    try {
      await (widget.copyText?.call(widget.body) ?? Clipboard.setData(ClipboardData(text:widget.body)));
      if (mounted) setState(() => _copied = true);
    } catch (_) {
      if (mounted) setState(() => _fallback = true);
    }
  }

  Future<void> _open() async {
    if (_expired || !RegExp(r'^0[35789]\d{8}$').hasMatch(widget.phone)) return;
    final profile = Uri.https('zalo.me', '/${widget.phone}');
    try {
      if (await (widget.openProfile?.call(profile) ??
          launchUrl(profile, mode: LaunchMode.externalApplication))) return;
    } catch (_) {
      // The user can also find the contact in Zalo manually.
    }
    if (mounted) setState(() => _fallback = true);
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 20),
    scrollable: true,
    title: const Text('Mời riêng qua Zalo',style: TextStyle(fontSize: 19,fontWeight: FontWeight.bold)),
    content: SizedBox(width: 400,child: Column(
      mainAxisSize: MainAxisSize.min,crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color:const Color(0xffeff6ff),borderRadius:BorderRadius.circular(16)),
          child: Row(children: [
            ClipRRect(borderRadius: BorderRadius.circular(12),
              child: Image.asset('assets/images/logo.jpg',width:44,height:44,fit:BoxFit.contain)),
            const SizedBox(width: 10),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start,children: [
              Text(widget.name,style: const TextStyle(fontSize: 17,fontWeight: FontWeight.bold,color:Color(0xff0f172a))),
              SelectableText(widget.phone,style: const TextStyle(fontSize: 16,fontWeight: FontWeight.w600,color:Color(0xff174493))),
            ])),
          ]),
        ),
        const SizedBox(height: 16),
        const Text('Mã dùng một lần, có hiệu lực 10 phút. Chỉ dán vào cuộc trò chuyện riêng sau khi kiểm tra đúng người.'),
        const SizedBox(height: 16),
        FilledButton(style: FilledButton.styleFrom(backgroundColor:const Color(0xff075bce),minimumSize:const Size(0,48)),
          onPressed:_copy,child:Text(_copied?'Đã sao chép · Sao chép lại':'1. Sao chép lời mời',textAlign:TextAlign.center)),
        const SizedBox(height: 8),
        OutlinedButton(style:OutlinedButton.styleFrom(minimumSize:const Size(0,48)),
          onPressed:_open, child:const Text('2. Mở Zalo')),
        const SizedBox(height: 8),
        Semantics(liveRegion:true,child:Text(_copied?'Đã sao chép. Dán và nhấn Gửi trong Zalo.':'Chưa gửi tin nhắn.')),
        TextButton(onPressed:()=>setState(()=>_fallback=!_fallback),
          child:Text(_fallback?'Ẩn nội dung':'Không mở được Zalo?')),
        if (_fallback) ...[
          const Text('Tìm đúng người trong Zalo. Nếu cần, chọn và sao chép nội dung dưới đây.'),
          SelectableText(widget.body),
        ],
      ],
    )),
    actions:[TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Đóng'))],
  );
}
