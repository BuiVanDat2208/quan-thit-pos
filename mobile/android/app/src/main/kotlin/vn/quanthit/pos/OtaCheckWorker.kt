package vn.quanthit.pos

import android.app.DownloadManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import androidx.core.content.pm.PackageInfoCompat
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class OtaCheckWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    companion object {
        const val PREFS_NAME = "quanthit_ota_prefs"
        const val KEY_BG_UPDATE_ENABLED = "bg_update_enabled"
        const val KEY_DOWNLOADED_BUILD = "downloaded_build_number"
        const val KEY_DOWNLOADED_VERSION = "downloaded_version"
        const val KEY_DOWNLOADED_APK_PATH = "downloaded_apk_path"
        const val KEY_DOWNLOADED_NOTES = "downloaded_notes"
        const val KEY_PENDING_DOWNLOAD_ID = "pending_download_id"
        const val KEY_PENDING_BUILD = "pending_build_number"
        const val KEY_PENDING_VERSION = "pending_version"
        const val KEY_PENDING_APK_PATH = "pending_apk_path"
        const val KEY_PENDING_NOTES = "pending_notes"

        const val UNIQUE_WORK_NAME = "quanthit_ota_periodic"
        private const val MANIFEST_URL =
            "https://github.com/BuiVanDat2208/quan-thit-pos/releases/download/latest/version.json"

        fun getCurrentVersionCode(context: Context): Long {
            return try {
                val pm = context.packageManager
                val pInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageInfo(
                        context.packageName,
                        PackageManager.PackageInfoFlags.of(0)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    pm.getPackageInfo(context.packageName, 0)
                }
                PackageInfoCompat.getLongVersionCode(pInfo)
            } catch (_: Exception) {
                1L
            }
        }

        fun isDownloadActive(context: Context, downloadId: Long): Boolean {
            if (downloadId <= 0L) return false
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                ?: return false
            val query = DownloadManager.Query().setFilterById(downloadId)
            return try {
                dm.query(query)?.use { cursor ->
                    if (!cursor.moveToFirst()) return false
                    val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    if (statusIdx < 0) return false
                    val status = cursor.getInt(statusIdx)
                    status == DownloadManager.STATUS_PENDING ||
                        status == DownloadManager.STATUS_RUNNING ||
                        status == DownloadManager.STATUS_PAUSED
                } ?: false
            } catch (_: Exception) {
                false
            }
        }

        /**
         * Nếu lượt tải ngầm đã hoàn tất trước khi người dùng mở lại app,
         * đồng bộ sang trạng thái `downloaded_*` để cài ngay trong 0 giây.
         */
        fun promoteCompletedPendingIfReady(context: Context) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val pendingId = prefs.getLong(KEY_PENDING_DOWNLOAD_ID, -1L)
            if (pendingId <= 0L) return

            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                ?: return
            val query = DownloadManager.Query().setFilterById(pendingId)
            try {
                dm.query(query)?.use { cursor ->
                    if (!cursor.moveToFirst()) return
                    val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    if (statusIdx < 0) return
                    if (cursor.getInt(statusIdx) != DownloadManager.STATUS_SUCCESSFUL) return

                    val savedPath = prefs.getString(KEY_PENDING_APK_PATH, null)
                    val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                    val localUriPath = if (uriIdx >= 0) {
                        val rawUri = cursor.getString(uriIdx)
                        if (!rawUri.isNullOrBlank() && rawUri.startsWith("file://")) {
                            Uri.parse(rawUri).path
                        } else {
                            null
                        }
                    } else {
                        null
                    }

                    val resolvedPath = listOfNotNull(savedPath, localUriPath)
                        .firstOrNull { path ->
                            val f = File(path)
                            f.exists() && f.length() > 0L
                        } ?: return

                    val pendingBuild = prefs.getLong(KEY_PENDING_BUILD, 0L)
                    val pendingVersion = prefs.getString(KEY_PENDING_VERSION, "") ?: ""
                    val pendingNotes = prefs.getString(KEY_PENDING_NOTES, "") ?: ""

                    prefs.edit()
                        .putLong(KEY_DOWNLOADED_BUILD, pendingBuild)
                        .putString(KEY_DOWNLOADED_VERSION, pendingVersion)
                        .putString(KEY_DOWNLOADED_APK_PATH, resolvedPath)
                        .putString(KEY_DOWNLOADED_NOTES, pendingNotes)
                        .remove(KEY_PENDING_DOWNLOAD_ID)
                        .apply()
                }
            } catch (_: Exception) {
                // Bỏ qua nếu DownloadManager tạm thời không khả dụng
            }
        }

        fun enqueueSilentDownload(
            context: Context,
            apkUrl: String,
            version: String,
            buildNumber: Long,
            notes: String
        ): Long {
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                ?: return -1L

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val existingPendingId = prefs.getLong(KEY_PENDING_DOWNLOAD_ID, -1L)
            val existingPendingBuild = prefs.getLong(KEY_PENDING_BUILD, 0L)
            if (existingPendingId > 0L &&
                existingPendingBuild == buildNumber &&
                isDownloadActive(context, existingPendingId)
            ) {
                return existingPendingId
            }

            val safeVersion = version.replace(Regex("[^0-9A-Za-z._-]"), "_")
            val fileName = "QuanThit-POS-v$safeVersion-$buildNumber.apk"
            val downloadsDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            val targetFile = if (downloadsDir != null) {
                if (!downloadsDir.exists()) downloadsDir.mkdirs()
                val f = File(downloadsDir, fileName)
                if (f.exists()) {
                    try {
                        f.delete()
                    } catch (_: Exception) {
                    }
                }
                f
            } else {
                null
            }

            val request = DownloadManager.Request(Uri.parse(apkUrl)).apply {
                setTitle("Quán Thịt đang tải bản cập nhật v$version...")
                setDescription("Đang tải ngầm — sẽ thông báo khi tải xong")
                setMimeType("application/vnd.android.package-archive")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                setAllowedOverMetered(true)
                setAllowedOverRoaming(false)
                setDestinationInExternalFilesDir(
                    context,
                    Environment.DIRECTORY_DOWNLOADS,
                    fileName
                )
            }

            val downloadId = dm.enqueue(request)
            prefs.edit()
                .putLong(KEY_PENDING_DOWNLOAD_ID, downloadId)
                .putLong(KEY_PENDING_BUILD, buildNumber)
                .putString(KEY_PENDING_VERSION, version)
                .putString(KEY_PENDING_APK_PATH, targetFile?.absolutePath ?: "")
                .putString(KEY_PENDING_NOTES, notes)
                .apply()

            return downloadId
        }
    }

    override fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val enabled = prefs.getBoolean(KEY_BG_UPDATE_ENABLED, true)
        if (!enabled) return Result.success()

        return try {
            promoteCompletedPendingIfReady(applicationContext)

            val currentBuild = getCurrentVersionCode(applicationContext)
            val jsonText = fetchTextWithRedirects(
                "$MANIFEST_URL?t=${System.currentTimeMillis()}"
            ) ?: return Result.success()

            val obj = JSONObject(jsonText)
            val remoteBuild = readBuildNumber(obj)
            val remoteVersion = obj.optString("version", obj.optString("versionName", "")).trim()
            val apkUrl = obj.optString(
                "apkUrl",
                obj.optString("apk_url", obj.optString("downloadUrl", ""))
            ).trim()
            val notes = obj.optString("notes", obj.optString("changelog", "")).trim()

            if (remoteBuild <= currentBuild || remoteVersion.isEmpty() || apkUrl.isEmpty()) {
                return Result.success()
            }

            // Đã tải ngầm xong đúng bản này rồi -> không tải lại
            val downloadedBuild = prefs.getLong(KEY_DOWNLOADED_BUILD, 0L)
            val downloadedPath = prefs.getString(KEY_DOWNLOADED_APK_PATH, null)
            if (downloadedBuild == remoteBuild &&
                !downloadedPath.isNullOrBlank() &&
                File(downloadedPath).let { it.exists() && it.length() > 0L }
            ) {
                return Result.success()
            }

            // Đang tải bản này -> giữ nguyên lượt tải hiện tại
            val pendingId = prefs.getLong(KEY_PENDING_DOWNLOAD_ID, -1L)
            val pendingBuild = prefs.getLong(KEY_PENDING_BUILD, 0L)
            if (pendingId > 0L &&
                pendingBuild == remoteBuild &&
                isDownloadActive(applicationContext, pendingId)
            ) {
                return Result.success()
            }

            enqueueSilentDownload(
                context = applicationContext,
                apkUrl = apkUrl,
                version = remoteVersion,
                buildNumber = remoteBuild,
                notes = notes
            )
            Result.success()
        } catch (_: Exception) {
            // Không lỗi WorkManager khi mất mạng; sẽ tự kiểm tra lại chu kỳ kế tiếp
            Result.success()
        }
    }

    private fun readBuildNumber(obj: JSONObject): Long {
        val keys = listOf("buildNumber", "build_number", "versionCode")
        for (key in keys) {
            if (!obj.has(key) || obj.isNull(key)) continue
            val raw = obj.opt(key)
            when (raw) {
                is Number -> return raw.toLong()
                is String -> raw.trim().toLongOrNull()?.let { return it }
            }
        }
        return 0L
    }

    private fun fetchTextWithRedirects(initialUrl: String): String? {
        var currentUrl = initialUrl
        for (hop in 0 until 6) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15_000
                    readTimeout = 15_000
                    instanceFollowRedirects = true
                    requestMethod = "GET"
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Cache-Control", "no-cache")
                }
                val code = conn.responseCode
                if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                    code == HttpURLConnection.HTTP_MOVED_TEMP ||
                    code == HttpURLConnection.HTTP_SEE_OTHER ||
                    code == 307 ||
                    code == 308
                ) {
                    val nextLocation = conn.getHeaderField("Location") ?: return null
                    currentUrl = URL(URL(currentUrl), nextLocation).toString()
                    continue
                }
                if (code !in 200..299) return null
                return conn.inputStream.bufferedReader().use { it.readText() }
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }
}
