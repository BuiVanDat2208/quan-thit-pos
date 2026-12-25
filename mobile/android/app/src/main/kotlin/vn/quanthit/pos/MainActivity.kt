package vn.quanthit.pos

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.concurrent.TimeUnit

class MainActivity : FlutterActivity() {
    companion object {
        private const val UPDATER_CHANNEL = "vn.quanthit.pos/updater"
    }

    private fun schedulePeriodicOtaWork() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val request = PeriodicWorkRequestBuilder<OtaCheckWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(applicationContext).enqueueUniquePeriodicWork(
            OtaCheckWorker.UNIQUE_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        val prefs = applicationContext.getSharedPreferences(
            OtaCheckWorker.PREFS_NAME,
            Context.MODE_PRIVATE
        )
        if (prefs.getBoolean(OtaCheckWorker.KEY_BG_UPDATE_ENABLED, true)) {
            schedulePeriodicOtaWork()
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, UPDATER_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "canRequestPackageInstalls" -> {
                        val canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                            packageManager.canRequestPackageInstalls()
                        result.success(canInstall)
                    }

                    "openInstallPermissionSettings" -> {
                        try {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                val intent = Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:$packageName")
                                ).apply {
                                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                }
                                startActivity(intent)
                            }
                            result.success(true)
                        } catch (e: Exception) {
                            result.error(
                                "OPEN_SETTINGS_FAILED",
                                e.message ?: "Không thể mở cài đặt quyền cài đặt ứng dụng",
                                null
                            )
                        }
                    }

                    "installApk" -> {
                        val path = call.argument<String>("path")
                        if (path.isNullOrBlank()) {
                            result.error("INVALID_ARGS", "Thiếu đường dẫn tệp APK", null)
                            return@setMethodCallHandler
                        }
                        val file = File(path)
                        if (!file.exists()) {
                            result.error("FILE_NOT_FOUND", "Không tìm thấy tệp APK tại: $path", null)
                            return@setMethodCallHandler
                        }
                        try {
                            val uri = FileProvider.getUriForFile(
                                this,
                                "$packageName.fileprovider",
                                file
                            )
                            val intent = Intent(Intent.ACTION_VIEW).apply {
                                setDataAndType(uri, "application/vnd.android.package-archive")
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }
                            startActivity(intent)
                            result.success(true)
                        } catch (e: Exception) {
                            result.error(
                                "INSTALL_FAILED",
                                e.message ?: "Không thể khởi chạy trình cài đặt APK",
                                null
                            )
                        }
                    }

                    "setBackgroundAutoUpdate" -> {
                        val enabled = call.argument<Boolean>("enabled") ?: true
                        prefs.edit()
                            .putBoolean(OtaCheckWorker.KEY_BG_UPDATE_ENABLED, enabled)
                            .apply()
                        if (enabled) {
                            schedulePeriodicOtaWork()
                        } else {
                            WorkManager.getInstance(applicationContext)
                                .cancelUniqueWork(OtaCheckWorker.UNIQUE_WORK_NAME)
                        }
                        result.success(enabled)
                    }

                    "getBackgroundAutoUpdate" -> {
                        val enabled = prefs.getBoolean(OtaCheckWorker.KEY_BG_UPDATE_ENABLED, true)
                        result.success(enabled)
                    }

                    "getPreDownloadedUpdate" -> {
                        OtaCheckWorker.promoteCompletedPendingIfReady(applicationContext)
                        val currentBuild = OtaCheckWorker.getCurrentVersionCode(applicationContext)
                        val downloadedBuild = prefs.getLong(OtaCheckWorker.KEY_DOWNLOADED_BUILD, 0L)
                        val downloadedPath = prefs.getString(OtaCheckWorker.KEY_DOWNLOADED_APK_PATH, null)
                        val downloadedVersion = prefs.getString(OtaCheckWorker.KEY_DOWNLOADED_VERSION, "") ?: ""
                        val downloadedNotes = prefs.getString(OtaCheckWorker.KEY_DOWNLOADED_NOTES, "") ?: ""

                        if (downloadedBuild > currentBuild &&
                            !downloadedPath.isNullOrBlank() &&
                            File(downloadedPath).let { it.exists() && it.length() > 0L }
                        ) {
                            result.success(
                                mapOf(
                                    "version" to downloadedVersion,
                                    "buildNumber" to downloadedBuild.toInt(),
                                    "path" to downloadedPath,
                                    "notes" to downloadedNotes
                                )
                            )
                        } else {
                            result.success(null)
                        }
                    }

                    "triggerBackgroundDownloadNow" -> {
                        val apkUrl = call.argument<String>("apkUrl")?.trim() ?: ""
                        val version = call.argument<String>("version")?.trim() ?: ""
                        val buildNumber = (call.argument<Number>("buildNumber"))?.toLong() ?: 0L
                        val notes = call.argument<String>("notes")?.trim() ?: ""
                        if (apkUrl.isEmpty() || version.isEmpty()) {
                            result.error("INVALID_ARGS", "Thiếu thông tin apkUrl hoặc version", null)
                            return@setMethodCallHandler
                        }
                        try {
                            val downloadId = OtaCheckWorker.enqueueSilentDownload(
                                context = applicationContext,
                                apkUrl = apkUrl,
                                version = version,
                                buildNumber = buildNumber,
                                notes = notes
                            )
                            result.success(downloadId > 0L)
                        } catch (e: Exception) {
                            result.error(
                                "BG_DOWNLOAD_FAILED",
                                e.message ?: "Không thể khởi chạy tải ngầm APK",
                                null
                            )
                        }
                    }

                    else -> result.notImplemented()
                }
            }
    }
}
