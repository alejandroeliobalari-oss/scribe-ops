package com.scribeops.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.browser.customtabs.CustomTabsIntent
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Google sign-in through the system browser (Google blocks it inside web views).
 * Server side: apps/api/src/auth/native.ts.
 */
object NativeSignIn {
    private fun b64url(bytes: ByteArray) =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    fun start(context: Context) {
        val verifier = b64url(ByteArray(32).also { SecureRandom().nextBytes(it) })
        val challenge = b64url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        TokenStore.saveVerifier(context, verifier)
        val url = Uri.parse("${AppConfig.apiUrl}/auth/native/start").buildUpon()
            .appendQueryParameter("challenge", challenge)
            .build()
        try {
            CustomTabsIntent.Builder().build().launchUrl(context, url)
        } catch (e: ActivityNotFoundException) {
            context.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    fun isCallback(uri: Uri?): Boolean =
        uri != null && uri.scheme == AppConfig.AUTH_CALLBACK_SCHEME && uri.host == AppConfig.AUTH_CALLBACK_HOST

    sealed interface Result {
        data class SignedIn(val token: String) : Result
        data class Failed(val reason: String) : Result
    }

    /** Redeems the one-time code from the callback link. Blocking: call off the main thread. */
    fun complete(context: Context, uri: Uri): Result {
        uri.getQueryParameter("error")?.let { return Result.Failed(it) }
        val code = uri.getQueryParameter("code") ?: return Result.Failed("state")
        val verifier = TokenStore.takeVerifier(context) ?: return Result.Failed("state")
        return try {
            val conn = URL("${AppConfig.apiUrl}/auth/native/redeem").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.doOutput = true
            conn.setRequestProperty("content-type", "application/json")
            conn.outputStream.use {
                it.write(JSONObject().put("code", code).put("verifier", verifier).toString().toByteArray())
            }
            if (conn.responseCode != 200) return Result.Failed("state")
            val token = JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).getString("token")
            TokenStore.saveToken(context, token)
            TokenStore.setWebViewSession(token)
            Result.SignedIn(token)
        } catch (e: Exception) {
            Result.Failed("network")
        }
    }
}
