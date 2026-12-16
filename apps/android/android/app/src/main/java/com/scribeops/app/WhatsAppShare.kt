package com.scribeops.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Announcements (docs/adr/0002): the web app opens https://wa.me/?text=...; on Android
 * we hand the text to WhatsApp's share sheet so the Admin can pick the scribe group.
 */
object WhatsAppShare {
    private val PACKAGES = listOf("com.whatsapp", "com.whatsapp.w4b")

    /** The message text if [uri] is a "share this text" WhatsApp link (not a chat with one number). */
    fun shareText(uri: Uri): String? {
        val host = uri.host?.lowercase()
        val isShareLink = when {
            uri.scheme == "whatsapp" && host == "send" -> uri.getQueryParameter("phone").isNullOrEmpty()
            host == "wa.me" -> uri.path.isNullOrEmpty() || uri.path == "/"
            host == "api.whatsapp.com" && uri.path == "/send" -> uri.getQueryParameter("phone").isNullOrEmpty()
            else -> false
        }
        return if (isShareLink) uri.getQueryParameter("text") ?: "" else null
    }

    fun share(context: Context, text: String) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        for (pkg in PACKAGES) {
            try {
                context.startActivity(Intent(send).setPackage(pkg))
                return
            } catch (_: ActivityNotFoundException) {
                // Try the next WhatsApp flavour.
            }
        }
        // WhatsApp isn't installed: let the Admin pick another app.
        context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
