import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'providers/app_providers.dart';
import 'screens/home_shell.dart';
import 'screens/login_screen.dart';

/// Thương hiệu màu đỏ cam ấm hiện đại của Quan Thit POS.
const Color quanThitPrimary = Color(0xFFD9381E);

class QuanThitApp extends ConsumerStatefulWidget {
  const QuanThitApp({super.key});

  @override
  ConsumerState<QuanThitApp> createState() => _QuanThitAppState();
}

class _QuanThitAppState extends ConsumerState<QuanThitApp> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).bootstrap());
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final colorScheme = ColorScheme.fromSeed(
      seedColor: quanThitPrimary,
      primary: quanThitPrimary,
      brightness: Brightness.light,
    );

    return MaterialApp(
      title: 'Quan Thit',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: colorScheme,
        scaffoldBackgroundColor: const Color(0xFFFAF8F6),
        appBarTheme: AppBarTheme(
          centerTitle: false,
          elevation: 0,
          backgroundColor: colorScheme.surface,
          foregroundColor: colorScheme.onSurface,
          surfaceTintColor: quanThitPrimary,
        ),
        chipTheme: ChipThemeData(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
          ),
        ),
        outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
          ),
        ),
      ),
      home: !auth.initialized
          ? Scaffold(
              body: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: quanThitPrimary.withOpacity(0.12),
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.local_fire_department_rounded,
                        size: 52,
                        color: quanThitPrimary,
                      ),
                    ),
                    const SizedBox(height: 16),
                    const CircularProgressIndicator(color: quanThitPrimary),
                    const SizedBox(height: 12),
                    const Text(
                      'Đang khởi động Quan Thit...',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Bán nhanh • Thu chuẩn • Quản gọn',
                      style: TextStyle(
                        fontSize: 12,
                        color: Colors.grey.shade600,
                      ),
                    ),
                  ],
                ),
              ),
            )
          : auth.isAuthenticated
              ? const HomeShell()
              : const LoginScreen(),
    );
  }
}
