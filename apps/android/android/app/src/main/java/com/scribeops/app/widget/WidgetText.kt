package com.scribeops.app.widget

/** What the widget says, kept free of Android types so it can be unit tested. */
data class WidgetContent(
    val title: String,
    /** Admin: today's coverage. Scribe: their next Shift. */
    val headline: String,
    val rows: List<Row>,
    /** Shown instead of rows when there are none. */
    val empty: String?,
    val footer: String?,
) {
    data class Row(val title: String, val detail: String)
}

object WidgetText {
    fun plural(n: Int, one: String, many: String = "${one}s") = "$n ${if (n == 1) one else many}"

    fun content(s: WidgetSummary): WidgetContent {
        val rows = s.shifts.map { shift ->
            val extra = when {
                s.isAdmin -> plural(shift.pendingRequests, "request")
                shift.fillMode == "first_claim" -> "First claim"
                else -> null
            }
            WidgetContent.Row(
                title = "${shift.providerName} · ${shift.siteName}",
                detail = listOfNotNull(shift.label, extra).joinToString(" · "),
            )
        }
        val footer = buildList {
            if (s.moreShifts > 0) add("+${s.moreShifts} more")
            if (s.isAdmin && s.pendingDropRequests > 0) add("${plural(s.pendingDropRequests, "drop request")} to review")
        }.joinToString(" · ").ifEmpty { null }

        return if (s.isAdmin) {
            val today = s.today
            WidgetContent(
                title = "Open shifts",
                headline = when {
                    today == null || today.total == 0 -> "No shifts today"
                    today.open == 0 -> "Today: all ${today.total} covered"
                    else -> "Today: ${today.covered} of ${today.total} covered · ${today.open} open"
                },
                rows = rows,
                empty = if (rows.isNotEmpty()) null
                else if (s.openShiftsTotal == 0) "No open shifts"
                else "No requests yet on ${plural(s.openShiftsTotal, "open shift")}",
                footer = footer,
            )
        } else {
            WidgetContent(
                title = "Open shifts for you",
                headline = s.nextShift?.let { "Next: ${it.label} · ${it.siteName}" } ?: "No upcoming shifts",
                rows = rows,
                empty = if (rows.isEmpty()) "No open shifts at your sites" else null,
                footer = footer,
            )
        }
    }
}
