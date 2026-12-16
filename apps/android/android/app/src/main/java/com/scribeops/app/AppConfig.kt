package com.scribeops.app

import android.net.Uri

/** Deployed URLs, baked in at build time from SCRIBE_APP_URL / SCRIBE_API_URL (see app/build.gradle). */
object AppConfig {
    val appUrl: String = BuildConfig.SCRIBE_APP_URL.trimEnd('/')
    val apiUrl: String = BuildConfig.SCRIBE_API_URL.trimEnd('/')
    val apiHost: String? = Uri.parse(apiUrl).host

    /** Deep link the API sends the system browser to after Google sign-in. */
    const val AUTH_CALLBACK_SCHEME = "scribeops"
    const val AUTH_CALLBACK_HOST = "auth"

    /** Intent extra: web app path to open, e.g. "/open-shifts" (used by the widget). */
    const val EXTRA_PATH = "com.scribeops.app.PATH"
}
