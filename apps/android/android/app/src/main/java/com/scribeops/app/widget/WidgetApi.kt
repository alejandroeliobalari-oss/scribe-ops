package com.scribeops.app.widget

import com.scribeops.app.AppConfig
import java.net.HttpURLConnection
import java.net.URL

object WidgetApi {
    sealed interface Response {
        data class Ok(val json: String) : Response
        data object SignedOut : Response
        data class Failed(val reason: String) : Response
    }

    /** GET /api/widget/summary with the session token. Blocking. */
    fun fetchSummary(token: String): Response = try {
        val conn = URL("${AppConfig.apiUrl}/api/widget/summary").openConnection() as HttpURLConnection
        conn.connectTimeout = 15_000
        conn.readTimeout = 15_000
        conn.setRequestProperty("authorization", "Bearer $token")
        conn.setRequestProperty("accept", "application/json")
        when (val code = conn.responseCode) {
            200 -> Response.Ok(conn.inputStream.bufferedReader().use { it.readText() })
            401, 403 -> Response.SignedOut
            else -> Response.Failed("HTTP $code")
        }
    } catch (e: Exception) {
        Response.Failed(e.javaClass.simpleName)
    }
}
