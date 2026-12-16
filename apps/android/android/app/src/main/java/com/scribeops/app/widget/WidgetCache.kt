package com.scribeops.app.widget

import android.content.Context
import com.scribeops.app.TokenStore

/** Last summary we fetched, so the widget can redraw instantly and offline. */
object WidgetCache {
    private const val PREFS = "scribeops_widget"

    sealed interface State {
        data object SignedOut : State
        data object Loading : State
        data class Loaded(val summary: WidgetSummary, val updatedAt: Long, val stale: Boolean) : State
    }

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun save(c: Context, json: String) =
        prefs(c).edit().putString("json", json).putLong("updatedAt", System.currentTimeMillis()).putBoolean("stale", false).apply()

    fun markFailed(c: Context) = prefs(c).edit().putBoolean("stale", true).apply()

    fun clear(c: Context) = prefs(c).edit().clear().apply()

    fun state(c: Context): State {
        val p = prefs(c)
        val json = p.getString("json", null)
        if (json != null) {
            val summary = runCatching { WidgetSummary.parse(json) }.getOrNull()
            if (summary != null) return State.Loaded(summary, p.getLong("updatedAt", 0), p.getBoolean("stale", false))
        }
        return if (TokenStore.token(c) == null) State.SignedOut else State.Loading
    }
}
