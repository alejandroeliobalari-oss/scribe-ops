package com.scribeops.app.widget

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.scribeops.app.TokenStore

/** Fetches the summary and redraws every widget. Runs on WorkManager's background thread. */
class WidgetRefreshWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val ctx = applicationContext
        val token = TokenStore.token(ctx)
        if (token == null) {
            WidgetCache.clear(ctx)
            WidgetUpdater.render(ctx)
            return Result.success()
        }
        when (val res = WidgetApi.fetchSummary(token)) {
            is WidgetApi.Response.Ok -> WidgetCache.save(ctx, res.json)
            WidgetApi.Response.SignedOut -> {
                TokenStore.clearToken(ctx)
                WidgetCache.clear(ctx)
            }
            is WidgetApi.Response.Failed -> WidgetCache.markFailed(ctx)
        }
        WidgetUpdater.render(ctx)
        return Result.success()
    }
}
