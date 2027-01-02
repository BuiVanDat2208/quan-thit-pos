package vn.quanthit.pos

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Tự động lắng nghe thông báo biến động số dư từ App ngân hàng (MB Bank, VCB, TCB, BIDV, ACB, MoMo...)
 * ngay trên điện thoại Android của Chủ quán (chạy nền kể cả khi tắt màn hình / đóng app)
 * và gửi thẳng lên máy chủ Quán Thịt POS để tự động hoàn tất bill cho TẤT CẢ các máy nhân viên (không cần SePay!).
 */
class BankNotificationListenerService : NotificationListenerService() {

    companion object {
        private const val TAG = "QuanThitBankListener"
        const val PREFS_NAME = "quanthit_bank_listener_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_ACCESS_TOKEN = "access_token"
        const val KEY_ENABLED = "enabled"
        const val KEY_RECENT_EVENTS = "recent_events_json"

        private val BANK_PACKAGES = mapOf(
            "com.mbmobile" to "MB Bank",
            "com.VCB" to "Vietcombank",
            "vn.com.techcombank.bb.app" to "Techcombank",
            "com.techcombank.mobile" to "Techcombank",
            "com.vnpay.bidv" to "BIDV",
            "com.vietinbank.ipay" to "VietinBank",
            "mobile.acb.com.vn" to "ACB",
            "com.tpb.mb.gprsandroid" to "TPBank",
            "com.vnpay.vpbankonline" to "VPBank",
            "com.vnpay.Agribank3g" to "Agribank",
            "com.sacombank.ewallet" to "Sacombank",
            "src.com.sacombank" to "Sacombank",
            "com.vib.myvib2" to "VIB",
            "com.vnpay.hdbank" to "HDBank",
            "com.ocb.omniextra" to "OCB",
            "vn.com.msb.smartBanking" to "MSB",
            "com.mservice.momotransfer" to "MoMo",
            "vn.com.vng.zalopay" to "ZaloPay",
            "xyz.be.cake" to "Cake",
            "vn.timo.app" to "Timo"
        )

        private val SMS_PACKAGES = setOf(
            "com.samsung.android.messaging",
            "com.google.android.apps.messaging",
            "com.android.mms",
            "com.miui.mms"
        )

        private val BANK_SMS_KEYWORDS = listOf(
            "MBBANK", "MB BANK", "VIETCOMBANK", "VCB", "TECHCOMBANK", "TCB",
            "BIDV", "VIETINBANK", "ACB", "TPBANK", "VPBANK", "AGRIBANK",
            "SACOMBANK", "VIB", "HDBANK", "OCB", "MSB"
        )

        private val executor = Executors.newSingleThreadExecutor()
        private val recentDedup = HashMap<String, Long>()

        data class ParsedTransfer(
            val amount: Long,
            val accountNumber: String,
            val content: String,
            val bankApp: String
        )

        /**
         * Phân tích thông báo biến động số dư tiếng Việt (CHỈ nhận tiền VÀO, loại bỏ hoàn toàn tiền RA).
         */
        fun parseIncomingTransfer(rawText: String, bankApp: String): ParsedTransfer? {
            val cleaned = rawText.replace("\r", " ").replace("\n", " ").replace(Regex("\\s+"), " ").trim()
            if (cleaned.isEmpty()) return null

            val lower = cleaned.lowercase(Locale.ROOT)
            // Loại bỏ giao dịch tiền RA (trừ tiền / chuyển đi)
            if (Regex("(?:gd\\s*:?|biến động\\s*:?|số tiền\\s*:?)\\s*-\\s*[0-9]").containsMatchIn(lower)) {
                return null
            }
            if (!lower.contains("+") &&
                (lower.contains("bị trừ") || lower.contains("chuyển đi") || lower.contains("thanh toán thành công"))
            ) {
                return null
            }

            // Ưu tiên 1: Dạng "+158,000VND" / "+158.000 VND" / "+158,000 đ" / "+89,000đ"
            val patterns = listOf(
                Regex("\\+\\s*([0-9][0-9.,]{1,14})\\s*(?:vnd|vnđ|đ|d)\\b", RegexOption.IGNORE_CASE),
                Regex("(?:nhận\\s+được|được\\s+cộng|cộng\\s+thêm|tăng)\\s+([0-9][0-9.,]{1,14})\\s*(?:vnd|vnđ|đ|d)\\b", RegexOption.IGNORE_CASE),
                Regex("(?:gd|biến động|số tiền)\\s*:?\\s*\\+\\s*([0-9][0-9.,]{1,14})", RegexOption.IGNORE_CASE)
            )

            var amount = 0L
            for (p in patterns) {
                val m = p.find(cleaned)
                if (m != null) {
                    val digits = m.groupValues[1].replace(Regex("[^0-9]"), "")
                    val parsed = digits.toLongOrNull() ?: 0L
                    if (parsed >= 1000L && parsed <= 500_000_000L) {
                        amount = parsed
                        break
                    }
                }
            }
            if (amount <= 0L) return null

            // Trích xuất STK nếu có (VD: "TK 6522082003", "Tài khoản 005381111")
            val accRegex = Regex("(?:tk|stk|tài\\s*khoản)\\s*:?\\s*([0-9xX*]{4,20})", RegexOption.IGNORE_CASE)
            val accRaw = accRegex.find(cleaned)?.groupValues?.getOrNull(1)?.trim() ?: ""
            val accountNumber = if (accRaw.contains("*") || accRaw.contains("x", ignoreCase = true)) "" else accRaw

            return ParsedTransfer(
                amount = amount,
                accountNumber = accountNumber,
                content = cleaned,
                bankApp = bankApp
            )
        }

        private fun saveRecentEvent(context: Context, status: String, message: String) {
            try {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val existing = prefs.getString(KEY_RECENT_EVENTS, "[]") ?: "[]"
                val arr = JSONArray(existing)
                val next = JSONArray()
                val now = SimpleDateFormat("HH:mm:ss dd/MM", Locale.getDefault()).format(Date())
                next.put(
                    JSONObject().apply {
                        put("at", now)
                        put("status", status)
                        put("message", message)
                    }
                )
                val limit = minOf(arr.length(), 9)
                for (i in 0 until limit) {
                    next.put(arr.get(i))
                }
                prefs.edit().putString(KEY_RECENT_EVENTS, next.toString()).apply()
            } catch (_: Exception) {
            }
        }

        fun getRecentEventsJson(context: Context): String {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(KEY_RECENT_EVENTS, "[]") ?: "[]"
        }

        fun sendParsedTransferAsync(
            context: Context,
            transfer: ParsedTransfer,
            onDone: ((Boolean, String) -> Unit)? = null
        ) {
            val appCtx = context.applicationContext
            executor.execute {
                val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val enabled = prefs.getBoolean(KEY_ENABLED, true)
                val rawUrl = (prefs.getString(KEY_SERVER_URL, "") ?: "").trim().trimEnd('/')
                val token = (prefs.getString(KEY_ACCESS_TOKEN, "") ?: "").trim()

                if (!enabled || rawUrl.isEmpty() || token.isEmpty()) {
                    val msg = "Chưa đăng nhập Chủ quán ở chế độ Online"
                    saveRecentEvent(appCtx, "SKIPPED", msg)
                    onDone?.invoke(false, msg)
                    return@execute
                }

                // Chống gửi trùng trong 20 giây
                val dedupKey = "${transfer.amount}|${transfer.content.take(60)}"
                val nowMs = System.currentTimeMillis()
                synchronized(recentDedup) {
                    val prev = recentDedup[dedupKey]
                    if (prev != null && nowMs - prev < 20_000L) {
                        onDone?.invoke(true, "Đã xử lý trước đó")
                        return@execute
                    }
                    recentDedup[dedupKey] = nowMs
                    if (recentDedup.size > 40) {
                        recentDedup.entries.removeIf { nowMs - it.value > 60_000L }
                    }
                }

                val endpoint = "$rawUrl/bank-accounts/bank-notification"
                val refId = "MBAPP_${nowMs}_${transfer.amount}"
                val payload = JSONObject().apply {
                    put("amount", transfer.amount)
                    put("content", transfer.content)
                    put("rawText", transfer.content)
                    put("bankApp", transfer.bankApp)
                    put("accountNumber", transfer.accountNumber)
                    put("reference", refId)
                }.toString()

                var success = false
                var resultMsg = ""

                // Thử tối đa 2 lần (dự phòng máy chủ Render vừa thức dậy)
                for (attempt in 1..2) {
                    var conn: HttpURLConnection? = null
                    try {
                        conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 12_000
                            readTimeout = 12_000
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                            setRequestProperty("Authorization", "Bearer $token")
                        }
                        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                            writer.write(payload)
                            writer.flush()
                        }
                        val code = conn.responseCode
                        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                        val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
                        if (code in 200..299) {
                            val json = JSONObject(if (body.isBlank()) "{}" else body)
                            val matched = json.optBoolean("matched", false)
                            val orderCode = json.optString("orderCode", "")
                            success = true
                            resultMsg = if (matched) {
                                "✅ ${transfer.bankApp} +${transfer.amount}đ → Tự động đóng bill #$orderCode"
                            } else {
                                "ℹ️ ${transfer.bankApp} +${transfer.amount}đ (không có đơn chờ khớp)"
                            }
                            saveRecentEvent(appCtx, if (matched) "MATCHED" else "UNMATCHED", resultMsg)
                            break
                        } else {
                            resultMsg = "Lỗi máy chủ HTTP $code"
                        }
                    } catch (e: Exception) {
                        resultMsg = "Lỗi mạng: ${e.message ?: "không kết nối được"}"
                        Log.w(TAG, "Attempt $attempt failed: $resultMsg")
                    } finally {
                        conn?.disconnect()
                    }
                    if (attempt == 1) {
                        try {
                            Thread.sleep(2500L)
                        } catch (_: InterruptedException) {
                        }
                    }
                }

                if (!success) {
                    saveRecentEvent(appCtx, "ERROR", "⚠️ ${transfer.bankApp} +${transfer.amount}đ: $resultMsg")
                }
                onDone?.invoke(success, resultMsg)
            }
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        // Không bao giờ đọc thông báo của chính app Quán Thịt POS
        if (pkg == packageName) return

        val extras = sbn.notification?.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim() ?: ""
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim() ?: ""
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim() ?: ""

        val combined = listOf(title, bigText.ifEmpty { text }, subText)
            .filter { it.isNotEmpty() }
            .joinToString(" | ")
        if (combined.isBlank()) return

        var bankName = BANK_PACKAGES[pkg]
        if (bankName == null && SMS_PACKAGES.contains(pkg)) {
            val upper = combined.uppercase(Locale.ROOT)
            val matchedKw = BANK_SMS_KEYWORDS.firstOrNull { upper.contains(it) }
            if (matchedKw != null) {
                bankName = "SMS $matchedKw"
            }
        }
        if (bankName == null) return

        val parsed = parseIncomingTransfer(combined, bankName) ?: return
        Log.i(TAG, "Detected bank transfer: $bankName +${parsed.amount}đ | ${parsed.content}")
        sendParsedTransferAsync(applicationContext, parsed)
    }
}
