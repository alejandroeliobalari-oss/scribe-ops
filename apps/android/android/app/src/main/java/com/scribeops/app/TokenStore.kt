package com.scribeops.app

import android.content.Context
import android.webkit.CookieManager

/**
 * The session token the widget uses as a bearer token, plus the PKCE verifier
 * of a sign-in in progress. Kept in app-private storage, excluded from backups
 * (android:allowBackup="false").
 */
object TokenStore {
    private const val PREFS = "scribeops_auth"
    private const val KEY_TOKEN = "token"
    private const val KEY_VERIFIER = "verifier"
    const val SESSION_COOKIE = "so_session"

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Saved token, or the web view's session cookie if the app signed in some other way. */
    fun token(context: Context): String? =
        prefs(context).getString(KEY_TOKEN, null) ?: runCatching { cookieToken() }.getOrNull()

    fun saveToken(context: Context, token: String) = prefs(context).edit().putString(KEY_TOKEN, token).apply()

    fun clearToken(context: Context) = prefs(context).edit().remove(KEY_TOKEN).apply()

    fun saveVerifier(context: Context, verifier: String) = prefs(context).edit().putString(KEY_VERIFIER, verifier).apply()

    /** Returns and forgets the verifier, so a sign-in link can be used only once. */
    fun takeVerifier(context: Context): String? {
        val p = prefs(context)
        val v = p.getString(KEY_VERIFIER, null)
        p.edit().remove(KEY_VERIFIER).apply()
        return v
    }

    private fun cookieToken(): String? {
        val cookies = CookieManager.getInstance().getCookie(AppConfig.apiUrl) ?: return null
        return cookies.split(';')
            .map { it.trim() }
            .firstOrNull { it.startsWith("$SESSION_COOKIE=") }
            ?.substringAfter('=')
            ?.takeIf { it.isNotEmpty() }
    }

    /** Puts the session into the web view so the web app is signed in too. */
    fun setWebViewSession(token: String) {
        val secure = AppConfig.apiUrl.startsWith("https://")
        val cookie = buildString {
            append("$SESSION_COOKIE=$token; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax")
            if (secure) append("; Secure")
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setCookie(AppConfig.apiUrl, cookie)
            flush()
        }
    }
}
