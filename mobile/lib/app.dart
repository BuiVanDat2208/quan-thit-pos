import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'providers/app_providers.dart';
import 'screens/home_shell.dart';
import 'screens/login_screen.dart';

/// Thương hiệu màu đỏ thẫm chuẩn logo QUÁN THỊT — SINCE 2020.
const Color quanThitPrimary = Color(0xFFC41E22);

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
      // Drop all protected routes and dialogs when the session ends.
      key: ValueKey(auth.isAuthenticated),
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
                      width: 104,
                      height: 104,
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(24),
                        border: Border.all(
                          color: quanThitPrimary.withOpacity(0.22),
                          width: 1.5,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: quanThitPrimary.withOpacity(0.18),
                            blurRadius: 16,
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
              : TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0.65, end: 1.0),
                  duration: const Duration(milliseconds: 180),
                  curve: Curves.easeOut,
                  builder: (_, opacity, child) => Opacity(opacity: opacity, child: child),
                  child: const LoginScreen(),
                ),
    );
  }
}
