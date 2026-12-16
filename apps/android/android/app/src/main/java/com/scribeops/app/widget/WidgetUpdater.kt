package com.scribeops.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.scribeops.app.AppConfig
import com.scribeops.app.MainActivity
import com.scribeops.app.R
import java.util.Date
import java.util.concurrent.TimeUnit

/** Schedules refreshes and draws the widget from [WidgetCache]. */
object WidgetUpdater {
    private const val WORK_NOW = "widget-refresh-now"
    private const val WORK_PERIODIC = "widget-refresh-periodic"
    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    private fun widgetIds(c: Context): IntArray =
        AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, ShiftsWidgetProvider::class.java))

    fun refreshNow(c: Context) {
        if (widgetIds(c).isEmpty()) return
        val req = OneTimeWorkRequestBuilder<WidgetRefreshWorker>().setConstraints(online).build()
        WorkManager.getInstance(c).enqueueUniqueWork(WORK_NOW, ExistingWorkPolicy.REPLACE, req)
    }

    /** Every 15 minutes (Android's minimum) while at least one widget is on the home screen. */
    fun schedulePeriodic(c: Context) {
        val req = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(15, TimeUnit.MINUTES).setConstraints(online).build()
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(WORK_PERIODIC, ExistingPeriodicWorkPolicy.KEEP, req)
    }

    fun cancelPeriodic(c: Context) {
        WorkManager.getInstance(c).cancelUniqueWork(WORK_PERIODIC)
    }

    fun render(c: Context) {
        val ids = widgetIds(c)
        if (ids.isEmpty()) return
        AppWidgetManager.getInstance(c).updateAppWidget(ids, views(c, WidgetCache.state(c)))
    }

    private fun openApp(c: Context, path: String): PendingIntent {
        val intent = Intent(c, MainActivity::class.java)
            .putExtra(AppConfig.EXTRA_PATH, path)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(c, path.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun refreshIntent(c: Context): PendingIntent {
        val intent = Intent(c, ShiftsWidgetProvider::class.java).setAction(ShiftsWidgetProvider.ACTION_REFRESH)
        return PendingIntent.getBroadcast(c, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun views(c: Context, state: WidgetCache.State): RemoteViews {
        val v = RemoteViews(c.packageName, R.layout.widget_shifts)
        v.setOnClickPendingIntent(R.id.widget_root, openApp(c, "/open-shifts"))
        v.setOnClickPendingIntent(R.id.widget_headline, openApp(c, "/"))
        v.setOnClickPendingIntent(R.id.widget_refresh, refreshIntent(c))
        v.removeAllViews(R.id.widget_rows)

        when (state) {
            WidgetCache.State.SignedOut -> {
                v.setTextViewText(R.id.widget_title, "Scribe Ops")
                v.setTextViewText(R.id.widget_headline, "Open the app and sign in to see open shifts.")
                v.setOnClickPendingIntent(R.id.widget_headline, openApp(c, "/"))
                v.setViewVisibility(R.id.widget_empty, View.GONE)
                v.setViewVisibility(R.id.widget_footer, View.GONE)
            }
            WidgetCache.State.Loading -> {
                v.setTextViewText(R.id.widget_title, "Open shifts")
                v.setTextViewText(R.id.widget_headline, "Loading…")
                v.setViewVisibility(R.id.widget_empty, View.GONE)
                v.setViewVisibility(R.id.widget_footer, View.GONE)
            }
            is WidgetCache.State.Loaded -> {
                val content = WidgetText.content(state.summary)
                v.setTextViewText(R.id.widget_title, content.title)
                v.setTextViewText(R.id.widget_headline, content.headline)
                for (row in content.rows) {
                    val r = RemoteViews(c.packageName, R.layout.widget_shift_row)
                    r.setTextViewText(R.id.row_title, row.title)
                    r.setTextViewText(R.id.row_detail, row.detail)
                    r.setOnClickPendingIntent(R.id.row_root, openApp(c, "/open-shifts"))
                    v.addView(R.id.widget_rows, r)
                }
                v.setViewVisibility(R.id.widget_empty, if (content.empty != null) View.VISIBLE else View.GONE)
                v.setTextViewText(R.id.widget_empty, content.empty ?: "")
                val time = DateFormat.getTimeFormat(c).format(Date(state.updatedAt))
                val updated = if (state.stale) "Couldn't refresh · updated $time" else "Updated $time"
                v.setViewVisibility(R.id.widget_footer, View.VISIBLE)
                v.setTextViewText(R.id.widget_footer, listOfNotNull(content.footer, updated).joinToString(" · "))
            }
        }
        return v
    }
}
