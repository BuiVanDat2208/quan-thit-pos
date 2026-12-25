import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';

/// Địa chỉ file manifest version.json trên GitHub Releases (tag `latest`).
const String defaultVersionManifestUrl =
    'https://github.com/BuiVanDat2208/quan-thit-pos/releases/download/latest/version.json';

/// Thông tin phiên bản ứng dụng đang cài đặt trên thiết bị.
class AppVersionInfo {
  final String version;
  final int buildNumber;

  const AppVersionInfo({
    required this.version,
    required this.buildNumber,
  });

  String get displayLabel => 'v$version (Build $buildNumber)';
}

/// Thông tin bản phát hành mới nhất đọc từ `version.json`.
class AppUpdateInfo {
  final String version;
  final int buildNumber;
  final String apkUrl;
  final String notes;
  final String publishedAt;
  final bool forceUpdate;

  const AppUpdateInfo({
    required this.version,
    required this.buildNumber,
    required this.apkUrl,
    required this.notes,
    required this.publishedAt,
    this.forceUpdate = false,
  });

  factory AppUpdateInfo.fromJson(Map<String, dynamic> json) {
    final dynamic rawBuild =
        json['buildNumber'] ?? json['build_number'] ?? json['versionCode'] ?? 0;
    final int parsedBuild;
    if (rawBuild is int) {
      parsedBuild = rawBuild;
    } else if (rawBuild is num) {
      parsedBuild = rawBuild.round();
    } else {
      parsedBuild = int.tryParse(rawBuild.toString().trim()) ?? 0;
    }

    final dynamic rawForce = json['forceUpdate'] ?? json['force_update'];
    final bool parsedForce =
        rawForce == true || rawForce?.toString().toLowerCase() == 'true';

    return AppUpdateInfo(
      version: (json['version'] ?? json['versionName'] ?? '').toString().trim(),
      buildNumber: parsedBuild,
      apkUrl:
          (json['apkUrl'] ?? json['apk_url'] ?? json['downloadUrl'] ?? '')
              .toString()
              .trim(),
      notes: (json['notes'] ?? json['changelog'] ?? '').toString().trim(),
      publishedAt:
          (json['publishedAt'] ?? json['published_at'] ?? '').toString().trim(),
      forceUpdate: parsedForce,
    );
  }
}

/// Kết quả đối chiếu phiên bản hiện tại với bản phát hành từ xa.
class AppUpdateCheckResult {
  final String currentVersion;
  final int currentBuildNumber;
  final AppUpdateInfo? remote;

  const AppUpdateCheckResult({
    required this.currentVersion,
    required this.currentBuildNumber,
    this.remote,
  });

  bool get hasUpdate =>
      remote != null && remote!.buildNumber > currentBuildNumber;
}

/// Dịch vụ cập nhật ứng dụng OTA trực tiếp trong app (Android APK).
class AppUpdaterService {
  AppUpdaterService._();

  static final AppUpdaterService instance = AppUpdaterService._();

  static const MethodChannel _channel = MethodChannel('vn.quanthit.pos/updater');

  static const String statusInstalling = 'INSTALLING';
  static const String statusPermissionRequired = 'PERMISSION_REQUIRED';
  static const String statusUnsupportedPlatform = 'UNSUPPORTED_PLATFORM';

  static const String _updateApkFileName = 'QuanThit-POS-update.apk';

  /// Đọc version & buildNumber đang chạy từ `PackageInfo`.
  Future<AppVersionInfo> getCurrentVersionInfo() async {
    final info = await PackageInfo.fromPlatform();
    final build = int.tryParse(info.buildNumber.trim()) ?? 1;
    final ver = info.version.trim().isEmpty ? '1.0.0' : info.version.trim();
    return AppVersionInfo(version: ver, buildNumber: build);
  }

  /// Trả về đường dẫn tệp APK tải về trong thư mục tạm.
  Future<String> getDownloadedApkPath() async {
    final dir = await getTemporaryDirectory();
    return '${dir.path}/$_updateApkFileName';
  }

  /// Tải `version.json` với cache-busting và so sánh `buildNumber`.
  Future<AppUpdateCheckResult> checkForUpdate({String? manifestUrl}) async {
    final current = await getCurrentVersionInfo();
    final baseUrl = (manifestUrl ?? defaultVersionManifestUrl).trim();
    final separator = baseUrl.contains('?') ? '&' : '?';
    final url = '$baseUrl${separator}t=${DateTime.now().millisecondsSinceEpoch}';

    final dio = Dio(
      BaseOptions(
        connectTimeout: const Duration(seconds: 15),
        receiveTimeout: const Duration(seconds: 15),
        sendTimeout: const Duration(seconds: 15),
        followRedirects: true,
        maxRedirects: 10,
        headers: const <String, dynamic>{
          'Accept': 'application/json',
          'Cache-Control': 'no-cache',
        },
      ),
    );

    final response = await dio.get<dynamic>(url);
    final dynamic raw = response.data;
    Map<String, dynamic>? map;
    if (raw is Map<String, dynamic>) {
      map = raw;
    } else if (raw is Map) {
      map = Map<String, dynamic>.from(raw);
    } else if (raw is String && raw.trim().isNotEmpty) {
      final dynamic decoded = jsonDecode(raw);
      if (decoded is Map) {
        map = Map<String, dynamic>.from(decoded);
      }
    }

    if (map == null) {
      return AppUpdateCheckResult(
        currentVersion: current.version,
        currentBuildNumber: current.buildNumber,
      );
    }

    final remote = AppUpdateInfo.fromJson(map);
    if (remote.version.isEmpty || remote.apkUrl.isEmpty) {
      return AppUpdateCheckResult(
        currentVersion: current.version,
        currentBuildNumber: current.buildNumber,
      );
    }

    return AppUpdateCheckResult(
      currentVersion: current.version,
      currentBuildNumber: current.buildNumber,
      remote: remote,
    );
  }

  /// Kiểm tra quyền cài đặt ứng dụng không rõ nguồn gốc trên Android 8+.
  Future<bool> canRequestPackageInstalls() async {
    if (!Platform.isAndroid) return false;
    final allowed =
        await _channel.invokeMethod<bool>('canRequestPackageInstalls');
    return allowed ?? false;
  }

  /// Mở màn hình Cài đặt quyền "Cho phép từ nguồn này" trên Android 8+.
  Future<void> openInstallPermissionSettings() async {
    if (!Platform.isAndroid) return;
    await _channel.invokeMethod<bool>('openInstallPermissionSettings');
  }

  /// Gọi trình cài đặt Android cho tệp APK đã tải sẵn tại [filePath].
  Future<String> installApkFile(String filePath) async {
    if (!Platform.isAndroid) {
      return statusUnsupportedPlatform;
    }
    final canInstall = await canRequestPackageInstalls();
    if (!canInstall) {
      await openInstallPermissionSettings();
      return statusPermissionRequired;
    }
    await _channel.invokeMethod<bool>(
      'installApk',
      <String, dynamic>{'path': filePath},
    );
    return statusInstalling;
  }

  /// Tải APK vào thư mục cache tạm và tự động kích hoạt cài đặt trên Android.
  ///
  /// Trả về `'INSTALLING'`, `'PERMISSION_REQUIRED'` hoặc `'UNSUPPORTED_PLATFORM'`.
  Future<String> downloadAndInstall({
    required String apkUrl,
    required void Function(double progress, int received, int total) onProgress,
    CancelToken? cancelToken,
  }) async {
    final filePath = await getDownloadedApkPath();
    final file = File(filePath);
    if (await file.exists()) {
      try {
        await file.delete();
      } catch (_) {
        // Bỏ qua nếu hệ điều hành chưa giải phóng handle cũ
      }
    }

    final dio = Dio(
      BaseOptions(
        connectTimeout: const Duration(seconds: 20),
        receiveTimeout: const Duration(minutes: 10),
        sendTimeout: const Duration(seconds: 20),
        followRedirects: true,
        maxRedirects: 10,
      ),
    );

    await dio.download(
      apkUrl,
      filePath,
      cancelToken: cancelToken,
      deleteOnError: true,
      onReceiveProgress: (int received, int total) {
        final double progress =
            total > 0 ? (received / total).clamp(0.0, 1.0).toDouble() : 0.0;
        onProgress(progress, received, total);
      },
    );

    if (!await file.exists() || await file.length() == 0) {
      throw Exception('Tệp APK tải về bị lỗi hoặc trống.');
    }

    return installApkFile(filePath);
  }
}
