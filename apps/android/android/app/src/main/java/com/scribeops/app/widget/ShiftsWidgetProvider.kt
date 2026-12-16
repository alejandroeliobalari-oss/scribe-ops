package com.scribeops.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent

/**
 * Home-screen widget: Open Shifts with pending Shift Requests and today's coverage
 * for the Admin; Open Shifts at their Sites and their next Shift for a Scribe.
 * Data: GET /api/widget/summary. Tapping opens the app.
 */
class ShiftsWidgetProvider : AppWidgetProvider() {
    companion object {
        const val ACTION_REFRESH = "com.scribeops.app.widget.REFRESH"
    }

    override fun onEnabled(context: Context) {
        WidgetUpdater.schedulePeriodic(context)
    }

    override fun onDisabled(context: Context) {
        WidgetUpdater.cancelPeriodic(context)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        WidgetUpdater.render(context)
        WidgetUpdater.schedulePeriodic(context)
        WidgetUpdater.refreshNow(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_REFRESH) {
            WidgetUpdater.refreshNow(context)
            return
        }
        super.onReceive(context, intent)
    }
}
