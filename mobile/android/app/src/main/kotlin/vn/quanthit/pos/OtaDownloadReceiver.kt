package vn.quanthit.pos

import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.FileProvider
import java.io.File

class OtaDownloadReceiver : BroadcastReceiver() {

    companion object {
        private const val CHANNEL_ID = "quanthit_ota_ready"
        private const val CHANNEL_NAME = "Cập nhật Quán Thịt"
        private const val NOTIFICATION_ID = 9001
    }

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return

        val completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
        if (completedId <= 0L) return

        val prefs = context.getSharedPreferences(
            OtaCheckWorker.PREFS_NAME,
            Context.MODE_PRIVATE
        )
        val pendingId = prefs.getLong(OtaCheckWorker.KEY_PENDING_DOWNLOAD_ID, -1L)
        if (completedId != pendingId) return

        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
            ?: return
        val query = DownloadManager.Query().setFilterById(completedId)

        var success = false
        var localUriPath: String? = null
        try {
            dm.query(query)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    if (statusIdx >= 0 &&
                        cursor.getInt(statusIdx) == DownloadManager.STATUS_SUCCESSFUL
                    ) {
                        success = true
                        val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                        if (uriIdx >= 0) {
                            val rawUri = cursor.getString(uriIdx)
                            if (!rawUri.isNullOrBlank() && rawUri.startsWith("file://")) {
                                localUriPath = Uri.parse(rawUri).path
                            }
                        }
                    }
                }
            }
        } catch (_: Exception) {
            return
        }

        if (!success) {
            prefs.edit().remove(OtaCheckWorker.KEY_PENDING_DOWNLOAD_ID).apply()
            return
        }

        val savedPath = prefs.getString(OtaCheckWorker.KEY_PENDING_APK_PATH, null)
        val resolvedPath = listOfNotNull(savedPath, localUriPath)
            .firstOrNull { path ->
                val f = File(path)
                f.exists() && f.length() > 0L
            } ?: return

        val apkFile = File(resolvedPath)
        val version = prefs.getString(OtaCheckWorker.KEY_PENDING_VERSION, "") ?: ""
        val buildNumber = prefs.getLong(OtaCheckWorker.KEY_PENDING_BUILD, 0L)
        val notes = prefs.getString(OtaCheckWorker.KEY_PENDING_NOTES, "") ?: ""

        prefs.edit()
            .putLong(OtaCheckWorker.KEY_DOWNLOADED_BUILD, buildNumber)
            .putString(OtaCheckWorker.KEY_DOWNLOADED_VERSION, version)
            .putString(OtaCheckWorker.KEY_DOWNLOADED_APK_PATH, apkFile.absolutePath)
            .putString(OtaCheckWorker.KEY_DOWNLOADED_NOTES, notes)
            .remove(OtaCheckWorker.KEY_PENDING_DOWNLOAD_ID)
            .apply()

        postInstallReadyNotification(context, apkFile, version)
    }

    private fun postInstallReadyNotification(
        context: Context,
        apkFile: File,
        version: String
    ) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Thông báo khi bản cập nhật Quán Thịt đã tải ngầm hoàn tất"
                enableVibration(true)
            }
            nm.createNotificationChannel(channel)
        }

        val installPendingIntent = try {
            val apkUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            PendingIntent.getActivity(
                context,
                NOTIFICATION_ID,
                installIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        } catch (_: Exception) {
            return
        }

        val verLabel = if (version.isNotBlank()) "v$version" else "mới"
        val title = "✅ Quán Thịt $verLabel đã tải xong sẵn sàng!"
        val body = "Đã tải ngầm hoàn tất — Bấm 1 chạm để cài đè ngay (giữ 100% dữ liệu)"

        val smallIcon = if (context.applicationInfo.icon != 0) {
            context.applicationInfo.icon
        } else {
            android.R.drawable.stat_sys_download_done
        }

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(smallIcon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(installPendingIntent)
            .build()

        try {
            nm.notify(NOTIFICATION_ID, notification)
        } catch (_: SecurityException) {
            // Người dùng chưa cấp quyền POST_NOTIFICATIONS trên Android 13+;
            // bản APK đã được lưu và sẽ tự hiện khi mở app.
        }
    }
}
