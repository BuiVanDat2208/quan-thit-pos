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
  final String? createdAt;

  const _StaffItem({
    required this.id,
    required this.name,
    required this.phone,
    required this.email,
    required this.role,
    required this.isActive,
    this.pending = false,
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

  Future<void> _loadStaff() async {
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
        if (mounted) {
          setState(() {
            _staff = list;
            _offlineMode = false;
            _errorText = null;
            _loading = false;
          });
        }
        return;
      } catch (e) {
        if (mounted) {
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
    if (mounted) {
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
    bool configured = false;

    if (online && owner) {
      try {
        final result = await ref.read(apiClientProvider).get('/staff-invitations/status');
        configured = asMap(result.data)['configured'] == true;
      } catch (_) { configured = false; }
    }
    if (!mounted) return;
    final device = !configured;
    bool sms = owner && online;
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
          title: resend!=null ? const Text('Gửi SMS đăng nhập') : const Row(
            children: [
              Icon(Icons.person_add_alt_1_rounded),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Tạo nhân viên bằng SĐT',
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
                      title: const Text('Gửi mật khẩu tạm qua SMS'),
                      subtitle: sms ? Text(device ? 'Bấm Gửi trong Tin nhắn. Mã có hiệu lực 10 phút.' : 'Gửi tự động qua eSMS. Mã có hiệu lực 10 phút.') : null,
                      value: sms, onChanged: saving || resend != null ? null : (v) => setDlg(() {
                        sms = v;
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
                      labelText: sms ? 'Mật khẩu chủ quán' : 'Mật khẩu nhân viên',
                      hintText: sms ? 'Xác nhận gửi SMS' : 'Tối thiểu 8 ký tự',
                      prefixIcon: const Icon(Icons.lock_outline),
                      border: const OutlineInputBorder(),
                      suffixIcon: IconButton(
                        icon: Icon(
                          obscure ? Icons.visibility : Icons.visibility_off,
                        ),
                        onPressed: () => setDlg(() => obscure = !obscure),
                      ),
                    ),
                    validator: (v) => (v == null || v.length < (sms ? 1 : 8))
                        ? (sms ? 'Nhập mật khẩu chủ quán' : 'Mật khẩu tối thiểu 8 ký tự')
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
                        if (sms || !settings.standaloneMode) {
                          final result = await ref.read(apiClientProvider).post(sms ? '/staff-invitations' : '/users', {
                            'fullName': cleanName,
                            'phone': cleanPhone,
                            if (sms) 'confirmPassword': pwd else 'password': pwd,
                            if (sms) 'delivery':device?'device':'esms',
                            if (resend!=null) 'employeeId':resend.id,
                            'role': role,
                            if (storeId != null) 'storeIds': [storeId],
                          });
                          if (sms && device) {
                            draft=asMap(asMap(result.data)['draft']);
                            if(draft?['body']==null || draft?['phone']==null) throw Exception('Chưa tạo được SMS.');
                          } else if (sms && asMap(result.data)['smsAccepted'] != true) {
                            throw Exception('Chưa xác nhận được SMS');
                          }
                        } else {
                          await ref.read(localDbProvider).createLocalStaff(
                                name: cleanName,
                                phone: cleanPhone,
                                password: pwd,
                                role: role,
                              );
                        }

                        if (sms) {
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
                  : Text(sms ? (device ? 'Soạn SMS' : 'Gửi qua eSMS') : 'Tạo nhân viên'),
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
        await _showSmsDraft(draft!);
        if (mounted) await _loadStaff();
        return;
      }
      if (!mounted) return;
      await _loadStaff();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: Colors.green,
            content: Text(sms ? 'eSMS đã tiếp nhận. Mật khẩu tạm có hiệu lực 10 phút.' : 'Đã tạo tài khoản nhân viên.'),
          ),
        );
      }
    }
  }

  Future<void> _showSmsDraft(Map<String,dynamic> draft) async {
    final phone=draft['phone'].toString();
    final body=draft['body'].toString();
    if (!RegExp(r'^0[35789]\d{8}$').hasMatch(phone)) return;
    final separator=Theme.of(context).platform==TargetPlatform.iOS?'&':'?';
    final uri=Uri.parse('sms:$phone${separator}body=${Uri.encodeComponent(body)}');
    bool fallback=false;
    Timer? expire;
    try {
      await showDialog<void>(context:context,builder:(ctx){
        expire ??= Timer(const Duration(minutes:10),(){
          if(ctx.mounted && ModalRoute.of(ctx)?.isCurrent==true) Navigator.of(ctx).pop();
        });
        return StatefulBuilder(builder:(ctx,update)=>AlertDialog(
          scrollable:true,title:const Text('Soạn SMS đăng nhập'),
          content:Column(crossAxisAlignment:CrossAxisAlignment.stretch,mainAxisSize:MainAxisSize.min,children:[
            Container(padding:const EdgeInsets.all(14),decoration:BoxDecoration(color:const Color(0xff831c28),borderRadius:BorderRadius.circular(16)),
              child:Text('Gửi đến $phone',style:const TextStyle(color:Colors.white,fontWeight:FontWeight.bold))),
            const SizedBox(height:12),
            const Text('Kiểm tra số người nhận rồi bấm Gửi trong Tin nhắn. Mã dùng trong 10 phút kể từ lúc tạo.'),
            const SizedBox(height:12),
            FilledButton(onPressed:() async {
              try {
                if(await launchUrl(uri,mode:LaunchMode.externalApplication)) return;
              } catch (_) {}
              if(ctx.mounted) update(()=>fallback=true);
            },child:const Text('Mở Tin nhắn')),
            TextButton(onPressed:()=>update(()=>fallback=!fallback),child:const Text('Không mở được hoặc thiếu nội dung?')),
            if(fallback)...[
              SelectableText(body),
              OutlinedButton(onPressed:() async {
                await Clipboard.setData(ClipboardData(text:body));
                if(ctx.mounted) ScaffoldMessenger.of(ctx).showSnackBar(const SnackBar(content:Text('Đã sao chép. Dán vào Tin nhắn.')));
              },child:const Text('Sao chép nội dung')),
            ],
          ]),
          actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Đóng'))],
        ));
      });
    } finally {expire?.cancel();}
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
        appBar: AppBar(title: const Text('Quản lý nhân viên')),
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

    final activeCount = _staff.where((s) => s.isActive).length;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Quản lý nhân viên'),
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
        label: const Text('Tạo nhân viên bằng SĐT'),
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
            child: Row(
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
                                title: Row(
                                  children: [
                                    Flexible(
                                      child: Text(
                                        item.name,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          decoration: item.isActive
                                              ? null
                                              : TextDecoration.lineThrough,
                                          color: item.isActive
                                              ? null
                                              : Colors.grey,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 7,
                                        vertical: 2,
                                      ),
                                      decoration: BoxDecoration(
                                        color: badgeColor.withOpacity(0.12),
                                        borderRadius:
                                            BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        item.roleLabel,
                                        style: TextStyle(
                                          fontSize: 10,
                                          fontWeight: FontWeight.w700,
                                          color: badgeColor,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                subtitle: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const SizedBox(height: 2),
                                    Text(
                                      item.phone.isNotEmpty
                                          ? 'SĐT: ${item.phone}${item.email.isNotEmpty ? ' • ${item.email}' : ''}'
                                          : item.email,
                                      style: const TextStyle(fontSize: 12.5),
                                    ),
                                    if (item.pending && item.isActive)
                                      const Text('Chờ kích hoạt qua SMS', style: TextStyle(color: Colors.orange)),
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
                                      PopupMenuItem(value:'resend', child:Text(item.pending?'Gửi lại SMS':'Gửi SMS đăng nhập')),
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
