package com.scribeops.app

import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.scribeops.app.widget.WidgetUpdater
import java.util.concurrent.Executors

/**
 * Everything native the wrapped web app needs, without changes to the web code:
 * - "Continue with Google" opens the system browser instead of the web view ([NativeSignIn]).
 * - WhatsApp share links open WhatsApp's share sheet ([WhatsAppShare]).
 * - API pages (sign-in exchange, downloads) stay inside the app.
 * - Widget taps open a given page; returning to the app refreshes the widget.
 *
 * The web app can call it directly when running in the Android app:
 * - `window.ScribeOpsNative.shareText(text)` (ScribeOpsNativeBridge in packages/shared) opens WhatsApp's share sheet.
 * - `Capacitor.Plugins.ScribeOpsNative.shareToWhatsApp({ text })` and `.refreshWidget()`.
 */
@CapacitorPlugin(name = "ScribeOpsNative")
class NativeBridgePlugin : Plugin() {
    private val io = Executors.newSingleThreadExecutor()

    /** Runs before the web view loads its first page, so window.ScribeOpsNative exists from the start. */
    override fun load() {
        bridge.webView.addJavascriptInterface(JsBridge(), "ScribeOpsNative")
    }

    /** window.ScribeOpsNative. Only shares text, so it is safe to expose to the page. */
    inner class JsBridge {
        @JavascriptInterface
        fun shareText(text: String) {
            WhatsAppShare.share(context, text)
        }
    }

    override fun shouldOverrideLoad(url: Uri): Boolean? {
        val host = url.host?.lowercase()
        if (host != null && host == AppConfig.apiHost?.lowercase() && url.path == "/auth/google/login") {
            NativeSignIn.start(context)
            return true
        }
        if (host == "accounts.google.com") {
            NativeSignIn.start(context)
            return true
        }
        WhatsAppShare.shareText(url)?.let {
            WhatsAppShare.share(context, it)
            return true
        }
        if (host != null && host == AppConfig.apiHost?.lowercase()) return false
        return null
    }

    override fun handleOnNewIntent(intent: Intent) {
        val data = intent.data
        if (NativeSignIn.isCallback(data)) {
            finishSignIn(data!!)
            return
        }
        intent.getStringExtra(AppConfig.EXTRA_PATH)?.let { path ->
            intent.removeExtra(AppConfig.EXTRA_PATH)
            if (path.startsWith("/")) bridge.webView.post { bridge.webView.loadUrl(AppConfig.appUrl + path) }
        }
    }

    override fun handleOnResume() {
        WidgetUpdater.refreshNow(context)
    }

    private fun finishSignIn(uri: Uri) {
        io.execute {
            val target = when (val result = NativeSignIn.complete(context, uri)) {
                is NativeSignIn.Result.SignedIn -> {
                    WidgetUpdater.refreshNow(context)
                    AppConfig.appUrl
                }
                is NativeSignIn.Result.Failed -> "${AppConfig.appUrl}/login?error=${Uri.encode(result.reason)}"
            }
            bridge.webView.post { bridge.webView.loadUrl(target) }
        }
    }

    @PluginMethod
    fun shareToWhatsApp(call: PluginCall) {
        val text = call.getString("text")
        if (text == null) {
            call.reject("text is required")
            return
        }
        WhatsAppShare.share(context, text)
        call.resolve()
    }

    @PluginMethod
    fun refreshWidget(call: PluginCall) {
        WidgetUpdater.refreshNow(context)
        call.resolve(JSObject())
    }
}
