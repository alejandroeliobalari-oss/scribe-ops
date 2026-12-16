package com.scribeops.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WidgetTextTest {
    private val admin = """
        {"role":"admin","generatedAt":"2026-12-16T22:24:12.397Z",
         "today":{"total":14,"covered":12,"open":2},
         "shifts":[{"id":"shf_4","startsAt":"2026-12-18T13:00:00.000Z","endsAt":"2026-12-18T22:00:00.000Z",
                    "siteName":"East Urgent Care","providerName":"Dr. Riley Okafor",
                    "label":"Fri, Dec 18 · 8:00 AM – 5:00 PM","fillMode":"request","pendingRequests":2}],
         "moreShifts":3,"openShiftsTotal":6,"pendingDropRequests":1,"nextShift":null}
    """.trimIndent()

    @Test
    fun parsesTheApiResponse() {
        val s = WidgetSummary.parse(admin)
        assertEquals(WidgetSummary.Coverage(14, 12, 2), s.today)
        assertEquals("Dr. Riley Okafor", s.shifts.single().providerName)
        assertNull(s.nextShift)
    }

    @Test
    fun adminSeesCoverageRequestsAndWhatIsLeft() {
        val c = WidgetText.content(WidgetSummary.parse(admin))
        assertEquals("Open shifts", c.title)
        assertEquals("Today: 12 of 14 covered · 2 open", c.headline)
        assertEquals("Dr. Riley Okafor · East Urgent Care", c.rows.single().title)
        assertEquals("Fri, Dec 18 · 8:00 AM – 5:00 PM · 2 requests", c.rows.single().detail)
        assertEquals("+3 more · 1 drop request to review", c.footer)
        assertNull(c.empty)
    }

    @Test
    fun adminWithNoRequestsYet() {
        val json = admin.replace(Regex("\"shifts\":\\[.*?\\}\\]", RegexOption.DOT_MATCHES_ALL), "\"shifts\":[]")
            .replace("\"moreShifts\":3", "\"moreShifts\":0")
            .replace("\"today\":{\"total\":14,\"covered\":12,\"open\":2}", "\"today\":{\"total\":3,\"covered\":3,\"open\":0}")
        val c = WidgetText.content(WidgetSummary.parse(json))
        assertEquals("Today: all 3 covered", c.headline)
        assertEquals("No requests yet on 6 open shifts", c.empty)
    }

    @Test
    fun scribeSeesNextShiftAndFirstClaim() {
        val json = """
            {"role":"scribe","generatedAt":"x","today":null,
             "shifts":[{"id":"a","startsAt":"","endsAt":"","siteName":"North Clinic","providerName":"Dr. Lee",
                        "label":"Today · 1:00 PM – 10:00 PM","fillMode":"first_claim","pendingRequests":0}],
             "moreShifts":0,"openShiftsTotal":1,"pendingDropRequests":0,
             "nextShift":{"id":"b","startsAt":"","endsAt":"","siteName":"West Clinic","providerName":"Dr. Patel",
                          "label":"Tomorrow · 7:00 AM – 3:00 PM","fillMode":"request","pendingRequests":0}}
        """.trimIndent()
        val c = WidgetText.content(WidgetSummary.parse(json))
        assertEquals("Open shifts for you", c.title)
        assertEquals("Next: Tomorrow · 7:00 AM – 3:00 PM · West Clinic", c.headline)
        assertEquals("Today · 1:00 PM – 10:00 PM · First claim", c.rows.single().detail)
        assertNull(c.footer)
    }
}
