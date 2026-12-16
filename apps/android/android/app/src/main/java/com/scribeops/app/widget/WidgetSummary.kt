package com.scribeops.app.widget

import org.json.JSONObject

/** Mirrors WidgetSummary in packages/shared/src/widget.ts (GET /api/widget/summary). */
data class WidgetSummary(
    val role: String,
    val generatedAt: String,
    val today: Coverage?,
    val shifts: List<Shift>,
    val moreShifts: Int,
    val openShiftsTotal: Int,
    val pendingDropRequests: Int,
    val nextShift: Shift?,
) {
    data class Coverage(val total: Int, val covered: Int, val open: Int)

    data class Shift(
        val id: String,
        val siteName: String,
        val providerName: String,
        val label: String,
        val fillMode: String,
        val pendingRequests: Int,
    )

    val isAdmin get() = role == "admin"

    companion object {
        fun parse(json: String): WidgetSummary {
            val o = JSONObject(json)
            val shifts = o.getJSONArray("shifts")
            return WidgetSummary(
                role = o.getString("role"),
                generatedAt = o.getString("generatedAt"),
                today = o.optJSONObject("today")?.let { Coverage(it.getInt("total"), it.getInt("covered"), it.getInt("open")) },
                shifts = (0 until shifts.length()).map { shift(shifts.getJSONObject(it)) },
                moreShifts = o.optInt("moreShifts"),
                openShiftsTotal = o.optInt("openShiftsTotal"),
                pendingDropRequests = o.optInt("pendingDropRequests"),
                nextShift = o.optJSONObject("nextShift")?.let(::shift),
            )
        }

        private fun shift(o: JSONObject) = Shift(
            id = o.getString("id"),
            siteName = o.getString("siteName"),
            providerName = o.getString("providerName"),
            label = o.getString("label"),
            fillMode = o.optString("fillMode", "request"),
            pendingRequests = o.optInt("pendingRequests"),
        )
    }
}
