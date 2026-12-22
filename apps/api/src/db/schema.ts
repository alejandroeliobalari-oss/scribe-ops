/**
 * Database schema. Entity names follow GLOSSARY.md. Every org-owned table
 * carries org_id, and every query must filter on it (see routes/_scoped.ts).
 * Never add a column for patient information (docs/adr/0004).
 */
import { sql } from "drizzle-orm";
import { integer, primaryKey, real, sqliteTable, text, index, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

/** Keep in step with ROLES in packages/shared/src/domain.ts. */
const ROLES = ["account_manager", "senior_chief", "chief_scribe", "scribe", "client", "provider"] as const;

const id = () => text("id").primaryKey();
const orgId = () => text("org_id").notNull().references(() => orgs.id);
const createdAt = () => text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);

/** A company using Roster (docs/adr/0067). */
export const orgs = sqliteTable(
  "orgs",
  {
    id: id(),
    name: text("name").notNull(),
    /**
     * The company's address: `<slug>.<ROSTER_DOMAIN>`. Lowercase letters, digits and dashes.
     * Every company has one (the migration backfills, createCompany sets it); the column allows
     * null only so test fixtures can insert bare orgs.
     */
    slug: text("slug"),
    /** active, suspended (sign-in shows a notice, jobs skip it) or closed. */
    status: text("status", { enum: ["active", "suspended", "closed"] }).notNull().default("active"),
    /** Who started the company (sign-up, M4); null for companies made before sign-up existed. */
    createdByUserId: text("created_by_user_id"),
    /** Version of the company logo (company_logos, docs/adr/0073); null shows the Roster wordmark. */
    logoKey: text("logo_key"),
    /** Optional brand colour, `#rrggbb`. */
    brandColor: text("brand_color"),
    /** Sign-in rule: staff (managers and Scribes) must use one of these email domains. JSON array; null or [] = any. */
    signInDomains: text("sign_in_domains", { mode: "json" }).$type<string[]>(),
    /** IANA time zone; "today", reminder hours and org-wide dates follow it (docs/adr/0068). */
    timezone: text("timezone").notNull().default("America/New_York"),
    /** The name automatic emails come from (docs/adr/0073); null = the connected Gmail account's own name. */
    noticeSenderName: text("notice_sender_name"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("orgs_slug_uq").on(t.slug)],
);

/** The company's logo as a data URL (docs/adr/0073), kept apart from orgs because orgs is read on every request. */
export const companyLogos = sqliteTable("company_logos", {
  orgId: text("org_id").primaryKey().references(() => orgs.id, { onDelete: "cascade" }),
  dataUrl: text("data_url").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/**
 * A company's own text and WhatsApp numbers (docs/adr/0073), assigned by Roster staff because the
 * numbers live on Roster's provider accounts. No row, or a null, means Roster's shared number.
 */
export const companyNumbers = sqliteTable(
  "company_numbers",
  {
    orgId: text("org_id").primaryKey().references(() => orgs.id, { onDelete: "cascade" }),
    /** E.164. */
    smsNumber: text("sms_number"),
    /** Meta's id for the number, which its webhook names. */
    whatsappPhoneNumberId: text("whatsapp_phone_number_id"),
    /** The number people see (E.164). */
    whatsappNumber: text("whatsapp_number"),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [uniqueIndex("company_numbers_sms_uq").on(t.smsNumber), uniqueIndex("company_numbers_wa_uq").on(t.whatsappPhoneNumberId)],
);

/**
 * One-time sign-in codes (docs/adr/0067). Google sign-in finishes on one address and hands the
 * person to their company's address with a code; the code works once, for a minute. Also holds
 * "pick your company" tickets when one email belongs to several companies.
 */
export const authHandoffs = sqliteTable(
  "auth_handoffs",
  {
    /** SHA-256 of the code; the raw code only travels in the redirect. */
    id: id(),
    kind: text("kind", { enum: ["handoff", "pick", "signup", "support"] }).notNull(),
    /** handoff: the user to start a session for. pick: null. */
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** handoff: the user's company, checked against the address that redeems it. */
    orgId: text("org_id").references(() => orgs.id, { onDelete: "cascade" }),
    /** pick and signup: the verified Google identity. support: the staff member (docs/adr/0071). JSON { email, name, googleSub }. */
    identity: text("identity", { mode: "json" }).$type<{ email: string; name: string; googleSub: string | null }>(),
    /** Where to go after: "gmail" when the first sign-in should connect Gmail (docs/adr/0037), "today" after signing up a company (docs/adr/0072). */
    next: text("next"),
    expiresAt: integer("expires_at").notNull(),
    usedAt: integer("used_at"),
  },
  (t) => [index("auth_handoffs_expires_idx").on(t.expiresAt)],
);

/**
 * First-run setup (docs/adr/0072): one row per company that signed up. `marks` holds what a
 * manager said about a step ("done" or "skipped"); most steps are done when the data is there.
 */
export const companySetup = sqliteTable("company_setup", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  marks: text("marks", { mode: "json" }).$type<Record<string, "done" | "skipped">>().notNull().default({}),
  finishedAt: text("finished_at"),
  createdAt: createdAt(),
});

export const users = sqliteTable(
  "users",
  {
    id: id(),
    orgId: orgId(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: text("role", { enum: ROLES }).notNull(),
    googleSub: text("google_sub"),
    /** Set when a manager is removed from the team: they can no longer sign in. Rows stay for history. */
    removedAt: text("removed_at"),
    /** Managers: the page Roster opens on, "calendar" or "today" (MET1, docs/adr/0031). Null = calendar. */
    /** The page Roster opens on (EVE10, docs/adr/0043): a nav item id such as "today" or "coverage"; null = Calendar. */
    startPage: text("start_page"),
    /** Client logins (role "client", docs/adr/0036): the Client whose metrics they see. Null for everyone else; a Client login whose Client was deleted can't sign in. */
    clientId: text("client_id").references((): AnySQLiteColumn => clients.id, { onDelete: "set null" }),
    /** New chief setup (ONB5, docs/adr/0042): the Scribe record of a manager who was a Scribe. It stays active and linked. */
    scribeRecordId: text("scribe_record_id"),
    /** Custom roles (docs/adr/0065): the custom role this manager has; null = the built-in role for `role`. */
    roleId: text("role_id").references((): AnySQLiteColumn => orgRoles.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_org_email_uq").on(t.orgId, t.email), index("users_email_idx").on(t.email), index("users_client_idx").on(t.clientId)],
);

export const sessions = sqliteTable("sessions", {
  /** SHA-256 of the session token; the raw token is only in the cookie/bearer header. */
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
  /** Session controls (docs/adr/0016): when it started, last used (ms, updated at most every 5 minutes), and a device name like "Chrome on Mac". */
  createdAt: text("created_at"),
  lastSeenAt: integer("last_seen_at"),
  device: text("device"),
});

/** A group of Providers run by one or more Chief Scribes; Sites are shared by all (docs/adr/0011). */
export const divisions = sqliteTable("divisions", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  /** The Client this Division works for (docs/adr/0035). None = not placed yet. */
  clientId: text("client_id").references((): AnySQLiteColumn => clients.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** Which Divisions a Chief Scribe manages. One person may manage several. */
export const managerDivisions = sqliteTable(
  "manager_divisions",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    divisionId: text("division_id").notNull().references(() => divisions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.divisionId] })],
);

export const sites = sqliteTable("sites", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  address: text("address"),
  timezone: text("timezone").notNull().default("America/New_York"),
  /** Site info shown to Scribes (POR9): which door, where to park, who to call, which EHR. */
  entrance: text("entrance"),
  parking: text("parking"),
  clinicContact: text("clinic_contact"),
  ehr: text("ehr"),
  /** Badge notes (SCR4): where to get or show a badge. */
  badge: text("badge"),
  /** Where the Site is, for clock-in location checks (docs/adr/0019); null = not set. */
  latitude: real("latitude"),
  longitude: real("longitude"),
  /** New site checklist (PRO6, docs/adr/0030): item key to the date it was ticked. */
  checklist: text("checklist", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
  createdAt: createdAt(),
});

export const providers = sqliteTable("providers", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  /** The Division whose Chief Scribes run this Provider's Shifts at any Site. Null = senior roles only. */
  divisionId: text("division_id").references(() => divisions.id, { onDelete: "set null" }),
  email: text("email"),
  /** The provider's team (office manager, MAs): they get a copy of every provider email (Automatic emails). */
  teamEmails: text("team_emails", { mode: "json" }).$type<string[]>().notNull().default([]),
  phone: text("phone"),
  specialty: text("specialty"),
  /** Language the Provider needs the Scribe to speak, e.g. "Spanish". Limits portal pickups (docs/adr/0014). */
  language: text("language"),
  /** Scribe gender the Provider prefers. Scribes who don't match can't pick up in the portal (docs/adr/0014). */
  genderPreference: text("gender_preference", { enum: ["female", "male"] }),
  /** Skill tags the Provider needs, e.g. ["ED"] (PEO6, docs/adr/0019). */
  neededSkills: text("needed_skills", { mode: "json" }).$type<string[]>().notNull().default([]),
  /** Provider onboarding checklist (PRO6): item key to the date it was done. */
  onboarding: text("onboarding", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
  /** SHA-256 of the read-only schedule link's token (PRO5); null = no link. */
  shareTokenHash: text("share_token_hash"),
  shareTokenCreatedAt: text("share_token_created_at"),
  /** Provider start and end dates (PRO5, docs/adr/0025): no Shifts are generated outside them; null = open-ended. */
  startDate: text("start_date"),
  endDate: text("end_date"),
  createdAt: createdAt(),
});

export const providerSites = sqliteTable(
  "provider_sites",
  {
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.siteId] })],
);

export const scribes = sqliteTable(
  "scribes",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").references(() => users.id),
    name: text("name").notNull(),
    workEmail: text("work_email").notNull(),
    personalEmail: text("personal_email"),
    phone: text("phone"),
    startDate: text("start_date"),
    /** Last Day Available: the scribe's last day before leaving. Null when unknown/not leaving. */
    lastDayAvailable: text("last_day_available"),
    /** When the scribe last confirmed their LDA (directly or via an approved Suggestion). */
    ldaConfirmedAt: text("lda_confirmed_at"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    /** First solo day. Before it the Scribe is In Training and can't pick up shifts; null = not in training. */
    soloFrom: text("solo_from"),
    /** On Probation: can't pick up shifts in the scribe portal. */
    onProbation: integer("on_probation", { mode: "boolean" }).notNull().default(false),
    /** Preferred days, sites and hours, as JSON (ScribePreferences, POR3). Null = none stated. */
    preferences: text("preferences"),
    /** Secret token of the Scribe's private calendar feed (POR1); null = off. Reset to revoke. */
    calendarFeedToken: text("calendar_feed_token"),
    /** Languages the Scribe speaks besides English, e.g. ["Spanish"]; matched to Provider and Shift language needs. */
    languages: text("languages", { mode: "json" }).$type<string[]>().notNull().default([]),
    /** Recorded only to match a Provider's gender preference; null = not on file. */
    gender: text("gender", { enum: ["female", "male"] }),
    /** People tools (docs/adr/0019): payroll employee id, skill tags, onboarding stage, probation reason and review date. */
    employeeId: text("employee_id"),
    skills: text("skills", { mode: "json" }).$type<string[]>().notNull().default([]),
    onboardingStage: text("onboarding_stage", { enum: ["offer", "paperwork", "training", "shadowing", "solo"] }),
    onboardingStageAt: text("onboarding_stage_at"),
    probationReason: text("probation_reason"),
    probationReviewOn: text("probation_review_on"),
    /** Float Scribe (OPE8): works across Divisions; ranked first when a Division's own Scribes can't take a Shift. */
    isFloat: integer("is_float", { mode: "boolean" }).notNull().default(false),
    /** Home ZIP code only (PRO7), for distance to Sites in same-day Smart Assign. Never a street address. */
    homeZip: text("home_zip"),
    /** Open Shift alerts (OPE5): "all" eligible ones, or only for followed Providers and Sites. */
    openShiftAlerts: text("open_shift_alerts", { enum: ["all", "followed"] }).notNull().default("all"),
    /** The Scribe hid their phone from other Scribes in the portal directory (docs/adr/0023). */
    phoneHidden: integer("phone_hidden", { mode: "boolean" }).notNull().default(false),
    /** The Scribe turned off the Sunday schedule email (POR2, docs/adr/0027). */
    weeklyEmailOff: integer("weekly_email_off", { mode: "boolean" }).notNull().default(false),
    /** When the profile photo last changed (POR11); null = no photo. The image is in scribe_photos. */
    photoUpdatedAt: text("photo_updated_at"),
    /** Emergency contact (TRU1, docs/adr/0042): the Scribe keeps it up to date in the portal. */
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactPhone: text("emergency_contact_phone"),
    /** When the Scribe last confirmed phone, personal email and emergency contact (TRU1); asked again after 6 months. */
    detailsConfirmedAt: text("details_confirmed_at"),
    /** Portal invite campaign (SEC2): when the last invite went out, how many, and when the portal first ran installed. */
    portalInvitedAt: text("portal_invited_at"),
    portalInviteCount: integer("portal_invite_count").notNull().default(0),
    appInstalledAt: text("app_installed_at"),
    /**
     * I want more hours (SCR2, docs/adr/0049): set by the Scribe in the portal; null = off.
     * from/until bound it (null = open-ended); maxExtraHours is extra hours a week they'd take.
     */
    moreHours: text("more_hours", { mode: "json" }).$type<{ from: string | null; until: string | null; maxExtraHours: number | null; since: string }>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("scribes_org_work_email_uq").on(t.orgId, t.workEmail), index("scribes_work_email_idx").on(t.workEmail), uniqueIndex("scribes_calendar_feed_uq").on(t.calendarFeedToken)],
);

export const siteTrainings = sqliteTable(
  "site_trainings",
  {
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
    trainedOn: text("trained_on"),
  },
  (t) => [primaryKey({ columns: [t.scribeId, t.siteId] })],
);

/** A Scribe's Divisions (docs/adr/0023): their Chief Scribes manage the Scribe. None = senior roles only. */
export const scribeDivisions = sqliteTable(
  "scribe_divisions",
  {
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    divisionId: text("division_id").notNull().references(() => divisions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.scribeId, t.divisionId] }), index("scribe_divisions_division_idx").on(t.divisionId)],
);

export const weeklyPatterns = sqliteTable("weekly_patterns", {
  id: id(),
  orgId: orgId(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  siteId: text("site_id").notNull().references(() => sites.id),
  /** JSON array of weekday numbers, 0 = Sunday. */
  weekdays: text("weekdays", { mode: "json" }).$type<number[]>().notNull(),
  /** "weekly" (every `every_weeks` weeks from valid_from's week) or "monthly" (nth weekdays of each month). */
  repeat: text("repeat", { enum: ["weekly", "monthly"] }).notNull().default("weekly"),
  everyWeeks: integer("every_weeks").notNull().default(1),
  /** Monthly only: JSON array of weeks of the month, 1-5, -1 = last. */
  monthWeeks: text("month_weeks", { mode: "json" }).$type<number[]>().notNull().default([]),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  scribeId: text("scribe_id").references(() => scribes.id),
  validFrom: text("valid_from").notNull(),
  validUntil: text("valid_until"),
  /** Virtual (remote) Shifts (SCH6, docs/adr/0025): every Shift it makes is remote. */
  remote: integer("remote", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

export const shifts = sqliteTable(
  "shifts",
  {
    id: id(),
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id),
    siteId: text("site_id").notNull().references(() => sites.id),
    scribeId: text("scribe_id").references(() => scribes.id),
    startsAt: text("starts_at").notNull(),
    endsAt: text("ends_at").notNull(),
    status: text("status", { enum: ["assigned", "open", "cancelled"] }).notNull(),
    fillMode: text("fill_mode", { enum: ["request", "first_claim"] }).notNull().default("request"),
    patternId: text("pattern_id").references(() => weeklyPatterns.id),
    /** The slot a Weekly Pattern generated this Shift for (its original starts_at); kept when the Admin moves the Shift, so the generator never recreates it. */
    patternStartsAt: text("pattern_starts_at"),
    isException: integer("is_exception", { mode: "boolean" }).notNull().default(false),
    openedAt: text("opened_at"),
    filledAt: text("filled_at"),
    /** Set while the assigned Scribe has Posted the Shift for another Scribe to take (scribe portal). */
    postedAt: text("posted_at"),
    /** Shift Incentive: extra pay for working this Shift, in cents; null = none. */
    incentiveCents: integer("incentive_cents"),
    /** Optional detail for the Shift Incentive, e.g. "per hour" or "if picked up by Friday". */
    incentiveNote: text("incentive_note"),
    /** Precharted: the provider's charts for this Shift are prepared ahead. */
    precharted: integer("precharted", { mode: "boolean" }).notNull().default(false),
    /** Language for this Shift when it differs from the Provider's; null = the Provider's. */
    language: text("language"),
    /** Gender preference for this Shift when it differs from the Provider's; null = the Provider's. */
    genderPreference: text("gender_preference", { enum: ["female", "male"] }),
    /** Personal Incentive: cents the posting Scribe pays the coverer themselves (not the company). */
    personalIncentiveCents: integer("personal_incentive_cents"),
    /** The posting Scribe's notes for whoever covers, e.g. about the Provider. */
    postNote: text("post_note"),
    /** The Time Off Request this Shift is being covered for. */
    timeOffRequestId: text("time_off_request_id"),
    /** Advance time off: the Chief Scribe responsible for finding coverage. */
    coverageOwnerUserId: text("coverage_owner_user_id").references(() => users.id, { onDelete: "set null" }),
    notes: text("notes"),
    /**
     * Draft: built but not yet published to Scribes (docs/adr/0013). Hidden from the Scribe Portal,
     * Open Shift lists, Announcements, notifications and automatic emails until published.
     * Filter with published() from shifts/published.ts.
     */
    draft: integer("draft", { mode: "boolean" }).notNull().default(false),
    /** The Closure that cancelled this Shift; deleting the Closure restores it. */
    closureId: text("closure_id"),
    /** Why it was cancelled (Provider cancellations, packages/shared/src/cancellations.ts); cleared on restore. */
    cancelReason: text("cancel_reason", { enum: ["provider_cancelled", "provider_out", "site_closed", "holiday", "other"] }),
    /** When the Provider or clinic told us they cancelled; drives the Same day / Prior day notice. */
    cancelNoticeAt: text("cancel_notice_at"),
    cancelledAt: text("cancelled_at"),
    /** Why it's open (OPE7, docs/adr/0026): stamped when it opens, or set by a manager. Null = work it out. */
    openReason: text("open_reason", { enum: ["time_off", "call_out", "departure", "new_provider", "other"] }),
    openReasonSource: text("open_reason_source", { enum: ["auto", "manager"] }),
    /** Virtual (remote) Shift (SCH6, docs/adr/0025): worked from home; no travel time or clock-in location check. */
    remote: integer("remote", { mode: "boolean" }).notNull().default(false),
    /** When a draft Shift was published (MET6, docs/adr/0030); null = visible since it was created. */
    publishedAt: text("published_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("shifts_org_starts_idx").on(t.orgId, t.startsAt),
    uniqueIndex("shifts_pattern_start_uq").on(t.patternId, t.startsAt),
    uniqueIndex("shifts_pattern_slot_uq").on(t.patternId, t.patternStartsAt),
  ],
);

const requestStatus = () =>
  text("status", { enum: ["pending", "approved", "denied", "withdrawn"] }).notNull().default("pending");

export const shiftRequests = sqliteTable("shift_requests", {
  id: id(),
  orgId: orgId(),
  shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
  scribeId: text("scribe_id").notNull().references(() => scribes.id),
  status: requestStatus(),
  /** Partial Pickup (OPE11): the part of the Shift the Scribe offers to take; null = all of it. */
  partStartsAt: text("part_starts_at"),
  partEndsAt: text("part_ends_at"),
  createdAt: createdAt(),
});

export const dropRequests = sqliteTable("drop_requests", {
  id: id(),
  orgId: orgId(),
  shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
  scribeId: text("scribe_id").notNull().references(() => scribes.id),
  reason: text("reason"),
  isCallOut: integer("is_call_out", { mode: "boolean" }).notNull().default(false),
  status: requestStatus(),
  createdAt: createdAt(),
});

export const preferenceDocuments = sqliteTable("preference_documents", {
  id: id(),
  orgId: orgId(),
  providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  /** Key of the object in the DOCS R2 bucket. */
  r2Key: text("r2_key").notNull(),
  uploadedBy: text("uploaded_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

export const introMeetings = sqliteTable("intro_meetings", {
  id: id(),
  orgId: orgId(),
  scribeId: text("scribe_id").notNull().references(() => scribes.id),
  status: text("status", { enum: ["link_sent", "booked", "done", "cancelled"] }).notNull(),
  /** Hash of the Booking Link token. */
  bookingTokenHash: text("booking_token_hash"),
  startsAt: text("starts_at"),
  calendarEventId: text("calendar_event_id"),
  /** End of the booked Intro Meeting. */
  endsAt: text("ends_at"),
  /** Google Meet link of the booked Intro Meeting. */
  meetLink: text("meet_link"),
  createdAt: createdAt(),
});

/** Reusable email text. System templates (key set) drive automatic emails; others are for manual sends. */
export const emailTemplates = sqliteTable(
  "email_templates",
  {
    id: id(),
    orgId: orgId(),
    /** Fixed key for templates the app sends automatically; null for custom ones. */
    systemKey: text("system_key", {
      enum: ["provider_notice", "provider_unfilled", "shift_reminder", "booking_invite", "lda_request", "pickup_confirmation", "posted_shift_taken", "provider_weekly_preview", "provider_coverage_found", "provider_still_open", "assigned_confirmation", "scribe_released"],
    }),
    name: text("name").notNull(),
    subject: text("subject").notNull(),
    /** Body with {{placeholders}}, e.g. {{provider.name}}, {{shift.date}}. */
    body: text("body").notNull(),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("email_templates_org_system_uq").on(t.orgId, t.systemKey)],
);

/** A to-do for the Admin, created by hand or from an approved Suggestion. */
export const tasks = sqliteTable(
  "tasks",
  {
    id: id(),
    orgId: orgId(),
    title: text("title").notNull(),
    /** Summary only; never raw email text or patient information. */
    details: text("details"),
    status: text("status", { enum: ["open", "done", "dismissed"] }).notNull().default("open"),
    dueDate: text("due_date"),
    /** "HH:MM" deadline on dueDate in the org's time zone; null = end of that day. */
    dueTime: text("due_time"),
    /** The manager a senior role assigned this Task to, and who assigned it. */
    assignedTo: text("assigned_to").references(() => users.id, { onDelete: "set null" }),
    assignedBy: text("assigned_by").references(() => users.id, { onDelete: "set null" }),
    /** An assignee who moves an assigned Task's deadline says why; the assigner is told (Ale, 2026-12-18). */
    deadlineReason: text("deadline_reason"),
    deadlineMovedBy: text("deadline_moved_by").references(() => users.id, { onDelete: "set null" }),
    deadlineMovedAt: text("deadline_moved_at"),
    /** change_request: a Chief Scribe asked a senior role to update Sites, Providers or Scribes (docs/adr/0011). */
    source: text("source", { enum: ["manual", "email", "whatsapp", "change_request", "feedback", "rule", "chat", "provider_portal"] }).notNull().default("manual"),
    /** The Task rule that added it (source "rule", docs/adr/0037). */
    ruleId: text("rule_id"),
    /** The manager who created it by hand or as a Change Request; null for automatic Tasks. */
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    providerId: text("provider_id").references(() => providers.id),
    scribeId: text("scribe_id").references(() => scribes.id),
    shiftId: text("shift_id").references(() => shifts.id),
    /** Gmail message id the task came from, for "open in Gmail". */
    gmailMessageId: text("gmail_message_id"),
    /** The chat message an AI-made Task came from (docs/adr/0038). No FK: the message can be removed. */
    chatMessageId: text("chat_message_id"),
    /** Made by AI and not yet looked at: the Tasks page shows the AI tag with Keep and Dismiss. */
    aiReview: integer("ai_review", { mode: "boolean" }).notNull().default(false),
    completedAt: text("completed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("tasks_org_status_idx").on(t.orgId, t.status), index("tasks_assigned_idx").on(t.assignedTo)],
);

/**
 * A change the AI proposes after reading an email. Nothing changes until the
 * Admin approves it (docs/adr/0006). payload holds the proposed change, typed by kind.
 */
export const suggestions = sqliteTable(
  "suggestions",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", {
      enum: ["lda_update", "create_task", "drop_request", "shift_request", "provider_contact_update", "preference_note", "new_scribe", "reassign_shifts", "schedule_change"],
    }).notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "expired"] }).notNull().default("pending"),
    /** One-line, human-readable description shown in the review queue. */
    summary: text("summary").notNull(),
    /** AI's short reason, quoting at most a phrase of the source (no patient information). */
    rationale: text("rationale"),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    confidence: integer("confidence"),
    gmailMessageId: text("gmail_message_id"),
    scribeId: text("scribe_id").references(() => scribes.id),
    providerId: text("provider_id").references(() => providers.id),
    decidedBy: text("decided_by").references(() => users.id),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("suggestions_org_status_idx").on(t.orgId, t.status),
    uniqueIndex("suggestions_message_kind_uq").on(t.orgId, t.gmailMessageId, t.kind),
  ],
);

/** Gmail messages already processed, so the AI never reads one twice. Stores ids only. */
export const processedEmails = sqliteTable(
  "processed_emails",
  {
    gmailMessageId: text("gmail_message_id").notNull(),
    orgId: orgId(),
    outcome: text("outcome", { enum: ["suggestions", "ignored", "error"] }).notNull(),
    processedAt: createdAt(),
  },
  // Per company (docs/adr/0069): a message id is only unique within one mailbox.
  (t) => [primaryKey({ columns: [t.orgId, t.gmailMessageId] })],
);

export const automationLog = sqliteTable(
  "automation_log",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["provider_notice", "shift_reminder", "announcement", "booking_invite", "lda_request", "suggestion_approved", "task_from_email", "task_from_whatsapp", "pickup_email", "provider_preview", "task_auto_closed", "rule_fired"] }).notNull(),
    /** Shift, scribe or meeting the automation was about. */
    subjectId: text("subject_id"),
    createdAt: createdAt(),
  },
  (t) => [index("automation_org_created_idx").on(t.orgId, t.createdAt)],
);

/**
 * Per-org settings for the AI assistant (workstream: AI assistant). One row per org,
 * created on first read with the defaults below.
 */
export const assistantSettings = sqliteTable("assistant_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  /** Send an LDA Request to every active Scribe this often. */
  ldaRequestEveryWeeks: integer("lda_request_every_weeks").notNull().default(4),
  /** Also send one this many days before a known LDA. */
  ldaRequestDaysBefore: integer("lda_request_days_before").notNull().default(14),
  ldaRequestsEnabled: integer("lda_requests_enabled", { mode: "boolean" }).notNull().default(true),
  inboxEnabled: integer("inbox_enabled", { mode: "boolean" }).notNull().default(true),
  /** Unix seconds: the inbox reader asks Gmail for messages after this time. */
  inboxCursor: integer("inbox_cursor"),
  lastInboxRunAt: text("last_inbox_run_at"),
  /** Short reason the last inbox run failed (e.g. Gmail not connected); never email content. */
  lastInboxError: text("last_inbox_error"),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/**
 * The Admin Google account the app sends email and reads the calendar as (docs/adr/0005).
 * One per org. The refresh token is AES-GCM encrypted with TOKEN_ENCRYPTION_KEY.
 * Read only through src/google/token.ts.
 */
export const googleConnections = sqliteTable("google_connections", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  email: text("email").notNull(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  accessToken: text("access_token"),
  accessTokenExpiresAt: integer("access_token_expires_at"),
  /** Space-separated scopes Google granted. */
  scopes: text("scopes").notNull(),
  connectedBy: text("connected_by").notNull().references(() => users.id),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/** Per-org settings for automatic emails and Booking Link availability (Settings > Email). */
export const emailSettings = sqliteTable("email_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  providerNoticesOn: integer("provider_notices_on", { mode: "boolean" }).notNull().default(true),
  shiftRemindersOn: integer("shift_reminders_on", { mode: "boolean" }).notNull().default(true),
  pickupEmailsOn: integer("pickup_emails_on", { mode: "boolean" }).notNull().default(true),
  /** When the starter email rules were added for this org (docs/adr/0038); null = not yet. */
  rulesSeededAt: text("rules_seeded_at"),
  /** Local hour (site time zone) on the day before a Shift when its Shift Reminder goes out. */
  reminderHour: integer("reminder_hour").notNull().default(17),
  /** Booking Link availability, in bookingTimezone. JSON weekday numbers, 0 = Sunday. */
  bookingWeekdays: text("booking_weekdays", { mode: "json" }).$type<number[]>().notNull().default(sql`'[1,2,3,4,5]'`),
  bookingStartTime: text("booking_start_time").notNull().default("09:00"),
  bookingEndTime: text("booking_end_time").notNull().default("17:00"),
  bookingTimezone: text("booking_timezone").notNull().default("America/New_York"),
  meetingMinutes: integer("meeting_minutes").notNull().default(30),
  /** How many days ahead the Booking Link offers slots. */
  bookingHorizonDays: integer("booking_horizon_days").notNull().default(14),
  /** Minimum hours between now and the first bookable slot. */
  bookingMinNoticeHours: integer("booking_min_notice_hours").notNull().default(12),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/**
 * Every email the app sends or prepares, manual or automatic. When Google is not connected,
 * automatic emails wait here as needs_manual and the Admin opens them as Gmail drafts.
 * Holds staff/provider/shift details only, never patient information.
 */
export const emailOutbox = sqliteTable(
  "email_outbox",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", {
      enum: ["manual", "provider_notice", "shift_reminder", "booking_invite", "pickup_email", "open_shift_digest", "segment_message", "provider_preview", "clinic_notice", "notification", "briefing", "leadership_report", "provider_pulse", "scribe_intro", "weekly_schedule", "scribe_shift_email", "rule_email", "portal_invite", "welcome", "client_monthly", "sign_in_link", "provider_portal"],
    }).notNull(),
    toEmail: text("to_email").notNull(),
    toName: text("to_name"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** bounced: Gmail accepted it but a bounce came back (found by the delivery check, notifications/delivery.ts). */
    status: text("status", { enum: ["sent", "needs_manual", "opened_manually", "failed", "dismissed", "bounced"] }).notNull(),
    error: text("error"),
    templateId: text("template_id"),
    /** Shift, scribe or meeting the email was about. */
    subjectId: text("subject_id"),
    /** Stops the same automatic email from going out twice (e.g. two events for one change). */
    dedupeKey: text("dedupe_key"),
    gmailMessageId: text("gmail_message_id"),
    sentBy: text("sent_by").references(() => users.id),
    sentAt: text("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("email_outbox_org_created_idx").on(t.orgId, t.createdAt),
    uniqueIndex("email_outbox_dedupe_uq").on(t.orgId, t.dedupeKey),
  ],
);

/**
 * A connected Google spreadsheet. Its tabs are read by the AI (Tab Readings) when Ale presses Check.
 * Sheet rows are never stored; only readings, links and per-field provenance are (docs/adr/0004).
 */
export const sheetSources = sqliteTable(
  "sheet_sources",
  {
    id: id(),
    orgId: orgId(),
    spreadsheetId: text("spreadsheet_id").notNull(),
    title: text("title").notNull(),
    /** Tab gids Ale switched off. */
    excludedSheetIds: text("excluded_sheet_ids", { mode: "json" }).$type<number[]>().notNull().default(sql`'[]'`),
    lastCheckedAt: text("last_checked_at"),
    lastAppliedAt: text("last_applied_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sheet_sources_org_spreadsheet_uq").on(t.orgId, t.spreadsheetId)],
);

/** Latest Tab Reading per tab, reused while the tab's title and header rows stay the same. */
export const sheetTabReadings = sqliteTable(
  "sheet_tab_readings",
  {
    sourceId: text("source_id").notNull().references(() => sheetSources.id, { onDelete: "cascade" }),
    sheetId: integer("sheet_id").notNull(),
    orgId: orgId(),
    /** readingSignature() of the tab when it was read. */
    signature: text("signature").notNull(),
    /** TabReading without the excluded flag. */
    reading: text("reading", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    readAt: text("read_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.sheetId] })],
);

/**
 * Which Provider, Scribe or Site a tab's row was matched to at the last apply. inSheet=false is the
 * "Not in Sheet" flag; records are never deactivated for it.
 */
export const sheetLinks = sqliteTable(
  "sheet_links",
  {
    sourceId: text("source_id").notNull().references(() => sheetSources.id, { onDelete: "cascade" }),
    sheetId: integer("sheet_id").notNull(),
    orgId: orgId(),
    target: text("target", { enum: ["sites", "providers", "scribes"] }).notNull(),
    /** sites.id, providers.id or scribes.id, per target. */
    entityId: text("entity_id").notNull(),
    /** "email:<lowercased>" or "name:<normalised>". */
    matchKey: text("match_key").notNull(),
    inSheet: integer("in_sheet", { mode: "boolean" }).notNull().default(true),
    lastSeenAt: text("last_seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.sheetId, t.target, t.entityId] }), index("sheet_links_org_idx").on(t.orgId, t.target)],
);

/** The cell each field of a Provider, Scribe or Site was last applied from. */
export const sheetProvenance = sqliteTable(
  "sheet_provenance",
  {
    orgId: orgId(),
    target: text("target", { enum: ["sites", "providers", "scribes"] }).notNull(),
    entityId: text("entity_id").notNull(),
    field: text("field").notNull(),
    value: text("value").notNull(),
    sourceId: text("source_id").notNull().references(() => sheetSources.id, { onDelete: "cascade" }),
    spreadsheetId: text("spreadsheet_id").notNull(),
    spreadsheetTitle: text("spreadsheet_title").notNull(),
    sheetId: integer("sheet_id").notNull(),
    sheetTitle: text("sheet_title").notNull(),
    cell: text("cell").notNull(),
    appliedAt: text("applied_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.target, t.entityId, t.field] }), index("sheet_provenance_org_idx").on(t.orgId)],
);

/**
 * Activity Log: every change anyone makes, and what the system does on its own
 * (emails, automations). Written by activity/middleware.ts for API writes and by
 * activity/record.ts elsewhere. Stores names of changed fields, never their values,
 * and never patient information (docs/adr/0004).
 */
export const activityLog = sqliteTable(
  "activity_log",
  {
    id: id(),
    orgId: orgId(),
    actorType: text("actor_type", { enum: ["admin", "scribe", "system", "public"] }).notNull(),
    /** The signed-in user who acted; null for the system and public pages. */
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    /** Name at the time, so the entry still reads right if the user is renamed or removed. */
    actorName: text("actor_name").notNull(),
    /** Stable key, e.g. "shift.update" or "portal.pickup.claim". */
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    summary: text("summary").notNull(),
    /** What it was about, resolved at write time, e.g. "Dr. Lee · Mon Dec 18 · Sam Rivera". */
    subject: text("subject"),
    fields: text("fields", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    createdAt: createdAt(),
  },
  (t) => [
    index("activity_org_created_idx").on(t.orgId, t.createdAt),
    index("activity_entity_idx").on(t.orgId, t.entityType, t.entityId),
  ],
);

/** In-app notifications, one row per recipient (the bell). */
export const notifications = sqliteTable(
  "notifications",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    /** Same key for the same user = one notification, even if two code paths raise it. */
    dedupeKey: text("dedupe_key"),
    /** One-tap actions (approve/deny) shown in the bell and on the push notification. */
    actions: text("actions", { mode: "json" }).$type<{ action: "approve" | "deny"; title: string; path: string }[]>(),
    /** Urgent: may also go out as a text to users who opted in. */
    urgent: integer("urgent", { mode: "boolean" }).notNull().default(false),
    readAt: text("read_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_created_idx").on(t.userId, t.createdAt),
    uniqueIndex("notifications_user_dedupe_uq").on(t.userId, t.dedupeKey),
  ],
);

/**
 * Time Off Requests (docs/adr/0012): a Scribe asks for fewer than 30 days off. With at least
 * 2 months' notice it is approved at once and the Chief Scribe finds coverage; with less, the
 * Scribe Posts the Shifts and it is approved when every one is covered.
 */
export const timeOffRequests = sqliteTable(
  "time_off_requests",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    notice: text("notice", { enum: ["advance", "short", "call_out", "leave"] }).notNull(),
    /** pending_leave: a Leave of Absence (OFF4) waiting for Workday; its Shifts are marked Pending leave. */
    status: text("status", { enum: ["finding_coverage", "pending_leave", "approved", "withdrawn", "denied"] }).notNull(),
    /** Optional short reason. Never health details (docs/adr/0004). */
    reason: text("reason"),
    /** Partial day (OFF2): "HH:MM" Site-local; both null for whole days. */
    startTime: text("start_time"),
    endTime: text("end_time"),
    /** Optional category for reports only (OFF5); never shown to other Scribes. */
    reasonCategory: text("reason_category", { enum: ["vacation", "illness", "family", "appointment", "school", "religious", "other"] }),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("time_off_scribe_idx").on(t.scribeId, t.startDate), index("time_off_org_status_idx").on(t.orgId, t.status)],
);

/** Settings > Schedule: overtime limits for Shift Warnings. One row per org, created on first save. */
export const scheduleSettings = sqliteTable("schedule_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  weeklyHoursLimit: integer("weekly_hours_limit").notNull().default(40),
  dailyHoursLimit: integer("daily_hours_limit"),
  /**
   * Draft schedules (docs/adr/0013): Shifts on Site-local dates after this are drafts until
   * published. Null = draft schedules off; every Shift is published as soon as it is made.
   */
  publishedThrough: text("published_through"),
  /** Warn when back-to-back Shifts at different Sites leave fewer minutes than this; null = off. */
  travelMinutes: integer("travel_minutes"),
});

/**
 * Feature flags (packages/shared/src/flags.ts, docs/adr/0015): an org-wide choice (division_id "")
 * or a choice for one Division. No row = the flag's default.
 */
export const featureFlags = sqliteTable(
  "feature_flags",
  {
    orgId: orgId(),
    flag: text("flag").notNull(),
    /** "" = the whole org (SQLite treats NULLs as distinct in a primary key). */
    divisionId: text("division_id").notNull().default(""),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.flag, t.divisionId] })],
);

/** Settings > Security (docs/adr/0016): idle sign-out, data retention, where error alerts go. One row per org. */
export const securitySettings = sqliteTable("security_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  idleTimeoutMinutes: integer("idle_timeout_minutes").notNull().default(60),
  /** Days to keep each kind of record (null = forever); see RETENTION_KINDS in packages/shared/src/security.ts. */
  retention: text("retention", { mode: "json" }).$type<Record<string, number | null>>().notNull().default(sql`'{}'`),
  alertEmail: text("alert_email"),
  /** Idle sign-out is on (was the "Idle sign-out" feature until Settings > Features was removed). */
  idleSignOutOn: integer("idle_sign_out_on", { mode: "boolean" }).notNull().default(false),
  /** Nightly copies to Cloudflare R2 (was the "Nightly backups" feature). Off until Roster is paid for. */
  nightlyBackupsOn: integer("nightly_backups_on", { mode: "boolean" }).notNull().default(false),
});

/**
 * Nightly and manual database backups (ops/backup.ts). Platform-level, not per org: a backup
 * holds every org, so only its status is shown in the app; restores follow docs/runbooks/restore.md.
 */
export const backupRuns = sqliteTable(
  "backup_runs",
  {
    id: id(),
    trigger: text("trigger", { enum: ["nightly", "manual"] }).notNull(),
    status: text("status", { enum: ["running", "ok", "failed", "no_storage"] }).notNull(),
    /** R2 object key of the backup file. */
    objectKey: text("object_key"),
    sizeBytes: integer("size_bytes"),
    tables: integer("tables"),
    rows: integer("rows"),
    error: text("error"),
    startedAt: text("started_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    finishedAt: text("finished_at"),
  },
  (t) => [index("backup_runs_started_idx").on(t.startedAt)],
);

/** Error monitoring (ops/errors.ts): one row per distinct failure, counted, with when it was last alerted. */
export const opsErrors = sqliteTable(
  "ops_errors",
  {
    id: id(),
    /** The org it happened in, when known (null for cron jobs that span orgs). */
    orgId: text("org_id").references(() => orgs.id),
    /** Where it happened, e.g. "api POST /api/shifts" or "cron assistant". */
    where: text("where").notNull(),
    /** First line of the error message, cut to 300 characters. Never request bodies. */
    message: text("message").notNull(),
    signature: text("signature").notNull(),
    count: integer("count").notNull().default(1),
    firstAt: text("first_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    lastAt: text("last_at").notNull(),
    alertedAt: text("alerted_at"),
  },
  (t) => [uniqueIndex("ops_errors_sig_uq").on(t.signature), index("ops_errors_org_last_idx").on(t.orgId, t.lastAt)],
);

/** Fixed-window request counters for public pages (ops/rate-limit.ts). Expired rows are deleted nightly. */
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

/**
 * Closures (holidays, Site closures, Provider out of office): days the generator makes no
 * Shifts. A Closure matches a Shift on a date in [start_date, end_date] whose Site (when
 * site_id is set) and Provider (when provider_id is set) match; neither set = the whole org.
 */
export const closures = sqliteTable(
  "closures",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["holiday", "site_closure", "provider_out"] }).notNull(),
    name: text("name").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    siteId: text("site_id").references(() => sites.id, { onDelete: "cascade" }),
    providerId: text("provider_id").references(() => providers.id, { onDelete: "cascade" }),
    /** Provider out only: when the Provider told us they cancelled their clinic; null = a planned absence. */
    noticeAt: text("notice_at"),
    createdAt: createdAt(),
  },
  (t) => [index("closures_org_dates_idx").on(t.orgId, t.startDate)],
);

/** Shift Presets: saved one-off Shift shapes (e.g. "Half day AM") to add in one tap. */
export const shiftPresets = sqliteTable("shift_presets", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  siteId: text("site_id").references(() => sites.id, { onDelete: "cascade" }),
  providerId: text("provider_id").references(() => providers.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

/** Saved calendar filters, per manager. `params` is the calendar's query string (site, provider, scribe, view). */
export const savedViews = sqliteTable(
  "saved_views",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    params: text("params").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("saved_views_user_idx").on(t.userId)],
);

// ---------------------------------------------------------------------------
// Notifications and messaging (workstream 6). See packages/shared/src/messaging.ts.

/** A browser or installed app that allowed push for a user (one row per device). */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    lastSuccessAt: text("last_success_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);

/** Each user's notification channels; no row = defaults (push on, email and SMS off). */
export const notificationPrefs = sqliteTable("notification_prefs", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  orgId: orgId(),
  push: integer("push", { mode: "boolean" }).notNull().default(true),
  email: integer("email", { mode: "boolean" }).notNull().default(false),
  /** Opt-in texts for urgent notifications (Ale, 2026-12-17). */
  sms: integer("sms", { mode: "boolean" }).notNull().default(false),
  muted: text("muted", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  /** Number for texts (managers; Scribes default to their directory phone). */
  smsPhone: text("sms_phone"),
  /** Kinds turned off per channel: { push: [], email: [], sms: [] } (EVE8, docs/adr/0044). */
  channelOff: text("channel_off", { mode: "json" }).$type<{ push: string[]; email: string[]; sms: string[] }>(),
  /** Quiet hours, "HH:MM" org time; phone notifications wait until quietEnd. */
  quietStart: text("quiet_start"),
  quietEnd: text("quiet_end"),
  /** One email a day instead of one each time. */
  digest: integer("digest", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/**
 * Push and SMS sends that didn't fit in the request that raised them (Workers cap outgoing
 * requests per invocation). The 5-minute cron sends what's left. Rows are deleted once sent.
 */
export const notificationQueue = sqliteTable(
  "notification_queue",
  {
    id: id(),
    orgId: orgId(),
    notificationId: text("notification_id").notNull().references(() => notifications.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: ["push", "email", "sms"] }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    /** Held until then (quiet hours, EVE8); null = send as soon as possible. */
    notBefore: text("not_before"),
    createdAt: createdAt(),
  },
  (t) => [index("notification_queue_created_idx").on(t.createdAt)],
);

/** Settings > Notifications and messaging. One row per org, created on first save. */
export const messagingSettings = sqliteTable("messaging_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  providerPreviewOn: integer("provider_preview_on", { mode: "boolean" }).notNull().default(true),
  providerPreviewWeekday: integer("provider_preview_weekday").notNull().default(5),
  providerPreviewHour: integer("provider_preview_hour").notNull().default(12),
  clinicNoticesOn: integer("clinic_notices_on", { mode: "boolean" }).notNull().default(true),
  smsOn: integer("sms_on", { mode: "boolean" }).notNull().default(false),
  smsProvider: text("sms_provider", { enum: ["telnyx", "twilio"] }),
  whatsappNumberOn: integer("whatsapp_number_on", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/** People at a Site (clinic manager, front desk), optionally emailed when coverage changes. */
export const clinicContacts = sqliteTable(
  "clinic_contacts",
  {
    id: id(),
    orgId: orgId(),
    siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title"),
    email: text("email"),
    phone: text("phone"),
    notifyCoverage: integer("notify_coverage", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("clinic_contacts_site_idx").on(t.siteId)],
);

/** Shift Comments: a short thread on a Shift between managers and its Scribe. Never patient information. */
export const shiftComments = sqliteTable(
  "shift_comments",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id").notNull().references(() => users.id),
    authorName: text("author_name").notNull(),
    authorRole: text("author_role", { enum: ["manager", "scribe"] }).notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("shift_comments_shift_idx").on(t.shiftId, t.createdAt)],
);

/** Notices: policy or schedule notices for a Segment of Scribes, optionally to acknowledge. */
export const notices = sqliteTable(
  "notices",
  {
    id: id(),
    orgId: orgId(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** The Segment as chosen (JSON). */
    segment: text("segment", { mode: "json" }).$type<unknown>().notNull(),
    audience: text("audience").notNull(),
    requireAck: integer("require_ack", { mode: "boolean" }).notNull().default(false),
    /** A Document centre entry the Notice links to (POR5, docs/adr/0027). */
    documentId: text("document_id"),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdByName: text("created_by_name").notNull(),
    archivedAt: text("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notices_org_created_idx").on(t.orgId, t.createdAt)],
);

/** Who a Notice went to (fixed when it is sent), and when they acknowledged it. */
export const noticeRecipients = sqliteTable(
  "notice_recipients",
  {
    noticeId: text("notice_id").notNull().references(() => notices.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    acknowledgedAt: text("acknowledged_at"),
  },
  (t) => [primaryKey({ columns: [t.noticeId, t.scribeId] }), index("notice_recipients_scribe_idx").on(t.scribeId)],
);

/** Send-later reminders: "remind me at 7 am to send this Announcement". */
export const announcementReminders = sqliteTable(
  "announcement_reminders",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    shiftIds: text("shift_ids", { mode: "json" }).$type<string[]>().notNull(),
    remindAt: text("remind_at").notNull(),
    note: text("note"),
    sentAt: text("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [index("announcement_reminders_due_idx").on(t.sentAt, t.remindAt)],
);

/** WhatsApp Business messages already turned into Tasks (Meta retries webhooks). Text is never stored. */
export const whatsappInbound = sqliteTable("whatsapp_inbound", {
  messageId: text("message_id").primaryKey(),
  orgId: orgId(),
  fromScribeId: text("from_scribe_id"),
  createdAt: createdAt(),
});

/** Recurring Unavailability (OFF6): "every Tuesday after 3 pm". Information only, never blocks. */
export const recurringUnavailability = sqliteTable(
  "recurring_unavailability",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    /** 0 = Sunday. */
    weekday: integer("weekday").notNull(),
    /** Site-local "HH:MM"; both null = all day. */
    startTime: text("start_time"),
    endTime: text("end_time"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("recurring_unavailability_scribe_idx").on(t.scribeId)],
);

/** Blackout Dates (OFF3): planned time off can't be requested on these days. */
export const blackoutDates = sqliteTable(
  "blackout_dates",
  {
    id: id(),
    orgId: orgId(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    label: text("label").notNull(),
    /** Only this Division's Providers; null = everyone. */
    divisionId: text("division_id").references(() => divisions.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("blackout_org_idx").on(t.orgId, t.startDate)],
);

/** Settings > Time off: notice and Call-out windows, pay period. One row per org, created on first save. */
export const timeOffRules = sqliteTable("time_off_rules", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  advanceNoticeMonths: integer("advance_notice_months").notNull().default(2),
  callOutDays: integer("call_out_days").notNull().default(1),
  payPeriodDays: integer("pay_period_days").notNull().default(14),
  payPeriodAnchor: text("pay_period_anchor").notNull().default("2026-01-04"),
  /** OFF3: days before the last Advance day to remind Scribes of a busy date; 0 = off. */
  advanceReminderDays: integer("advance_reminder_days").notNull().default(7),
  /** OFF4: Workday leave steps shown to Scribes, one per line; null = the default steps. */
  leaveSteps: text("leave_steps"),
});

/**
 * Time Card Corrections (docs/adr/0018): a Scribe's corrected in/out times for a past Shift,
 * approved by the Chief Scribe of its Provider's Division. Shift details are copied in, so the
 * record survives the Shift being edited or deleted.
 */
export const timeCardCorrections = sqliteTable(
  "time_card_corrections",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    shiftId: text("shift_id").references(() => shifts.id, { onDelete: "set null" }),
    providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
    providerName: text("provider_name"),
    siteName: text("site_name"),
    siteTimezone: text("site_timezone").notNull(),
    workDate: text("work_date").notNull(),
    scheduledStart: text("scheduled_start").notNull(),
    scheduledEnd: text("scheduled_end").notNull(),
    clockIn: text("clock_in").notNull(),
    clockOut: text("clock_out").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    reason: text("reason").notNull(),
    /** Optional detail. Never patient information (docs/adr/0004). */
    note: text("note"),
    status: text("status", { enum: ["pending", "approved", "denied", "withdrawn"] }).notNull().default("pending"),
    periodStart: text("period_start").notNull(),
    periodEnd: text("period_end").notNull(),
    /** Sent after the pay period's cutoff: needs a historical correction in Workday. */
    late: integer("late", { mode: "boolean" }).notNull().default(false),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedByName: text("decided_by_name"),
    decisionNote: text("decision_note"),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("time_card_scribe_idx").on(t.scribeId, t.workDate), index("time_card_org_status_idx").on(t.orgId, t.status, t.workDate)],
);

/** Settings > Time off > Time card corrections: reminder days and hour. One row per org, created on first save. */
export const timeCardSettings = sqliteTable("time_card_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  /** Comma-separated days before the cutoff, e.g. "2,0". */
  reminderDaysBefore: text("reminder_days_before").notNull().default("2,0"),
  reminderHour: integer("reminder_hour").notNull().default(8),
});

/** Kudos (POR11): a manager's thank-you to a Scribe, usually for covering a Shift. */
export const kudos = sqliteTable(
  "kudos",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    shiftId: text("shift_id").references(() => shifts.id, { onDelete: "set null" }),
    fromUserId: text("from_user_id").references(() => users.id, { onDelete: "set null" }),
    fromName: text("from_name").notNull(),
    message: text("message").notNull(),
    /** Peer shout-out (SCR5, docs/adr/0049): the Scribe who sent it; null = from a manager. */
    fromScribeId: text("from_scribe_id").references(() => scribes.id, { onDelete: "set null" }),
    /** A manager hid it (SCR5): no longer shown to the Scribe or on the profile. */
    hiddenAt: text("hidden_at"),
    hiddenBy: text("hidden_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("kudos_scribe_idx").on(t.scribeId, t.createdAt)],
);

/**
 * End-of-shift check-out (SCR3, docs/adr/0049): after a Shift, the Scribe taps what went wrong
 * (or "All good"). One per Shift and Scribe. Never patient information.
 */
export const shiftCheckOuts = sqliteTable(
  "shift_check_outs",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    /** Issue keys (CHECK_OUT_ISSUES); empty = all good. */
    issues: text("issues", { mode: "json" }).$type<string[]>().notNull().default([]),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("shift_check_outs_uq").on(t.shiftId, t.scribeId), index("shift_check_outs_org_idx").on(t.orgId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Coverage (workstream 4: open shifts and coverage, docs/adr/0015).

/** Settings > Coverage: escalation timings, Fair First Claim, the morning digest and on/off switches. One row per org. */
export const coverageSettings = sqliteTable("coverage_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  escalationOn: integer("escalation_on", { mode: "boolean" }).notNull().default(true),
  /** Re-announce an Open Shift still unfilled this many hours after it opened. */
  reannounceAfterHours: integer("reannounce_after_hours").notNull().default(24),
  /** Alert the Chief Scribe this many hours after it opened. */
  alertChiefAfterHours: integer("alert_chief_after_hours").notNull().default(48),
  /** Skip the wait when the Shift starts within this many hours. */
  urgentWithinHours: integer("urgent_within_hours").notNull().default(48),
  /** Fair First Claim: most First Claim pickups per Scribe per Sunday-to-Saturday week; null = no cap. */
  fairClaimLimit: integer("fair_claim_limit").default(3),
  /** Count only Shifts with a Shift Incentive towards the cap. */
  fairClaimBonusOnly: integer("fair_claim_bonus_only", { mode: "boolean" }).notNull().default(true),
  /** Daily Open Shift Digest email to eligible Scribes. Off until Ale turns it on. */
  digestOn: integer("digest_on", { mode: "boolean" }).notNull().default(false),
  /** Local hour (org time zone) the digest goes out. */
  digestHour: integer("digest_hour").notNull().default(7),
  /** How many days ahead the digest lists. */
  digestDays: integer("digest_days").notNull().default(7),
  standbyOn: integer("standby_on", { mode: "boolean" }).notNull().default(true),
  swapsOn: integer("swaps_on", { mode: "boolean" }).notNull().default(true),
  callOutsOn: integer("call_outs_on", { mode: "boolean" }).notNull().default(true),
  /** Minutes the Chief Scribe has to answer a call-out before the Scribe is asked to attest and it posts. */
  callOutPromptMinutes: integer("call_out_prompt_minutes").notNull().default(30),
  /** Pickup Waitlist (OPE6): minutes waitlisted Scribes have a reopened Shift to themselves. */
  waitlistHoldMinutes: integer("waitlist_hold_minutes").notNull().default(60),
});

/**
 * Call-out (OPE2, Ale 2026-12-17): a Scribe can't make a Shift today or tomorrow. Their Chief Scribe
 * is told at once and approves; if the chief hasn't answered in time, the Scribe attests they told
 * the chief and the Provider. Either way the day's Shifts are then Posted as Short Notice Time Off.
 */
export const callOuts = sqliteTable(
  "call_outs",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    /** Site-local date of the Shift: every Shift that day is covered. */
    date: text("date").notNull(),
    /** Optional short reason. Never health details (docs/adr/0004). */
    reason: text("reason"),
    /** Partial-day call-out (OFF2): "HH:MM" Site-local; null = the whole day. */
    startTime: text("start_time"),
    endTime: text("end_time"),
    reasonCategory: text("reason_category"),
    status: text("status", { enum: ["awaiting_chief", "approved", "attested", "denied", "withdrawn"] }).notNull(),
    /** When the Scribe was asked to attest (the chief hadn't answered in time). */
    promptedAt: text("prompted_at"),
    attestedAt: text("attested_at"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    timeOffRequestId: text("time_off_request_id").references(() => timeOffRequests.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("call_outs_org_status_idx").on(t.orgId, t.status), index("call_outs_scribe_idx").on(t.scribeId, t.date)],
);

/** Preferred and do-not-pair Scribes per Provider (PRO1). A do-not-pair Scribe is never suggested and can't pick up the Provider's Shifts. */
export const providerScribePrefs = sqliteTable(
  "provider_scribe_prefs",
  {
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["preferred", "avoid"] }).notNull(),
    /** Short work-related reason. Never patient information (docs/adr/0004). */
    note: text("note"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.scribeId] }), index("provider_scribe_prefs_org_idx").on(t.orgId)],
);

/** Standby list (OPE5): a Scribe is free and willing to be called on this date. */
export const standby = sqliteTable(
  "standby",
  {
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.scribeId, t.date] }), index("standby_org_date_idx").on(t.orgId, t.date)],
);

/**
 * Shift Swap (OPE3): two Scribes trade Shifts. The partner agrees, then a manager approves and
 * the two Shifts exchange Scribes in one step.
 */
export const shiftSwaps = sqliteTable(
  "shift_swaps",
  {
    id: id(),
    orgId: orgId(),
    fromScribeId: text("from_scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    fromShiftId: text("from_shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    toScribeId: text("to_scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    toShiftId: text("to_shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["awaiting_partner", "awaiting_manager", "approved", "declined", "denied", "withdrawn", "expired"] }).notNull(),
    note: text("note"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("shift_swaps_org_status_idx").on(t.orgId, t.status)],
);

/**
 * What was done to fill an Open Shift (OPE9, OPE1): Announcements, re-announcements, Chief Scribe
 * alerts, offers to other Divisions, digests. Also how the escalation ladder knows a step is done.
 */
export const coverageLog = sqliteTable(
  "coverage_log",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["announced", "reannounced", "chief_alerted", "standby_pinged", "call_out"] }).notNull(),
    /** Who did it; null for the escalation ladder. */
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("coverage_log_shift_idx").on(t.shiftId, t.kind), index("coverage_log_org_created_idx").on(t.orgId, t.createdAt)],
);

/** First Claim pickups, for Fair First Claim (OPE6). */
export const claimLog = sqliteTable(
  "claim_log",
  {
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    /** Sunday (YYYY-MM-DD) of the Shift's week, Site time. */
    weekOf: text("week_of").notNull(),
    hadIncentive: integer("had_incentive", { mode: "boolean" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.shiftId, t.scribeId] }), index("claim_log_scribe_week_idx").on(t.scribeId, t.weekOf)],
);

/**
 * Auto-drafted week (SCH9): proposed assignments of Open Shifts, ranked by Smart Assign. Nothing
 * changes until a manager approves a row (docs/adr/0006, 0013).
 */
export const coverageDrafts = sqliteTable(
  "coverage_drafts",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    reasons: text("reasons", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    status: text("status", { enum: ["proposed", "approved", "rejected", "stale"] }).notNull().default("proposed"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("coverage_drafts_org_status_idx").on(t.orgId, t.status), index("coverage_drafts_shift_idx").on(t.shiftId)],
);

/** Reports (workstream 8): Monday briefing (AI1) and monthly leadership report (MET4). One row per org, created on first save. */
export const reportSettings = sqliteTable("report_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  briefingOn: integer("briefing_on", { mode: "boolean" }).notNull().default(true),
  /** Local hour (org time zone) on Monday when the briefing goes out. */
  briefingHour: integer("briefing_hour").notNull().default(7),
  monthlyReportOn: integer("monthly_report_on", { mode: "boolean" }).notNull().default(true),
  /** Who gets the monthly report (Ale, 2026-12-17: Senior Account Managers and Senior Chief Scribes). */
  monthlyRecipients: text("monthly_recipients", { enum: ["account_managers", "account_managers_and_senior_chiefs", "senior_chiefs"] })
    .notNull()
    .default("account_managers_and_senior_chiefs"),
  /** Monthly one-question rating email to every Provider on the 1st (was the "Provider pulse" feature). */
  providerPulseOn: integer("provider_pulse_on", { mode: "boolean" }).notNull().default(false),
  /** Automatic scribe intro emails to Providers (PRO8); they email people, so they start off. */
  scribeIntrosOn: integer("scribe_intros_on", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

// ---------------------------------------------------------------------------
// Admin tools (workstream 8).

/** Cover when away (ADM6): while from_user is away, to_user gets their notifications and, for Chief Scribes, their Divisions. */
export const delegations = sqliteTable(
  "delegations",
  {
    id: id(),
    orgId: orgId(),
    fromUserId: text("from_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    toUserId: text("to_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Inclusive dates, org time zone. */
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("delegations_org_dates_idx").on(t.orgId, t.endsOn), index("delegations_to_idx").on(t.toUserId)],
);

/** Per-division settings (ADM7): overrides of Settings > Schedule and the WhatsApp group for Announcements. Null = the org setting. */
export const divisionSettings = sqliteTable("division_settings", {
  divisionId: text("division_id").primaryKey().references(() => divisions.id, { onDelete: "cascade" }),
  orgId: orgId(),
  weeklyHoursLimit: integer("weekly_hours_limit"),
  dailyHoursLimit: integer("daily_hours_limit"),
  /** Name of the WhatsApp group this Division's Announcements go to, shown when announcing. */
  announcementGroup: text("announcement_group"),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/**
 * Restore deleted records (ADM9): a copy of a Shift, Provider or Task taken just before it was deleted,
 * so a senior manager can bring it back. Rows hold what the record held (staff and schedule data only).
 */
export const deletedRecords = sqliteTable(
  "deleted_records",
  {
    id: id(),
    orgId: orgId(),
    entityType: text("entity_type", { enum: ["shift", "provider", "task"] }).notNull(),
    entityId: text("entity_id").notNull(),
    /** One line, e.g. "Dr. Lee · Mon Dec 18, 8:00 AM". */
    label: text("label").notNull(),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    deletedBy: text("deleted_by").references(() => users.id, { onDelete: "set null" }),
    deletedByName: text("deleted_by_name"),
    restoredAt: text("restored_at"),
    createdAt: createdAt(),
  },
  (t) => [index("deleted_records_org_created_idx").on(t.orgId, t.createdAt)],
);

/** Automation rules (AI8, docs/adr/0022): "when this happens, do that". Only notify or add a Task. */
export const automationRules = sqliteTable(
  "automation_rules",
  {
    id: id(),
    orgId: orgId(),
    trigger: text("trigger", {
      // Keep in step with RULE_TRIGGERS in packages/shared/src/automation.ts.
      enum: ["scribe_on_probation", "scribe_deactivated", "scribe_last_day_set", "call_out", "time_off_requested", "open_shift_soon", "missed_clock_in", "late_correction", "requirement_expiring", "swap_proposed"],
    }).notNull(),
    action: text("action", { enum: ["notify_chiefs", "notify_seniors", "notify_user", "create_task"] }).notNull(),
    targetUserId: text("target_user_id").references(() => users.id, { onDelete: "set null" }),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    /** Set on the first run, which only records what already matches, so a new rule doesn't fire for old events. */
    primedAt: text("primed_at"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("automation_rules_org_idx").on(t.orgId)],
);

/** What each rule has already acted on (e.g. "scr_1" for a probation), so it acts once per event. */
export const automationRuleHits = sqliteTable(
  "automation_rule_hits",
  {
    ruleId: text("rule_id").notNull().references(() => automationRules.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    /** False for the first run's baseline: recorded, not acted on. */
    acted: integer("acted", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.key] })],
);

/**
 * Task rules (docs/adr/0037): one manager's own "when this happens, add a task" rule. Watches
 * email in that person's inbox or a Roster event; adds a Task they own. Shapes in
 * packages/shared/src/task-rules.ts.
 */
export const taskRules = sqliteTable(
  "task_rules",
  {
    id: id(),
    orgId: orgId(),
    ownerUserId: text("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** "email_received", or one of RULE_TRIGGERS. */
    trigger: text("trigger").notNull(),
    conditions: text("conditions", { mode: "json" }).notNull().$type<Record<string, unknown>>(),
    task: text("task", { mode: "json" }).notNull().$type<Record<string, unknown>>(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    /** Run order within the owner's rules; for one email, only the first rule that matches adds a task. */
    position: integer("position").notNull().default(0),
    /** "ai_watch": the rule behind "AI watches my inbox" (one per person). */
    kind: text("kind", { enum: ["rule", "ai_watch", "ai_watch_chat"] }).notNull().default("rule"),
    /** Event rules: set on the first run, which only records what already matches. Email rules only look at mail received after createdAt. */
    primedAt: text("primed_at"),
    createdAt: createdAt(),
    updatedAt: text("updated_at"),
  },
  (t) => [index("task_rules_org_owner_idx").on(t.orgId, t.ownerUserId)],
);

/** What each Task rule already acted on: a Gmail message id or an event key. */
export const taskRuleHits = sqliteTable(
  "task_rule_hits",
  {
    ruleId: text("rule_id").notNull().references(() => taskRules.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    acted: integer("acted", { mode: "boolean" }).notNull().default(true),
    /** TaskRuleOutcome: task, no_match, baseline, capped, same_conversation, earlier_rule, automatic. */
    outcome: text("outcome").notNull().default("task"),
    /** AI read this email for the rule (counts toward TASK_RULE_AI_PER_DAY). */
    usedAi: integer("used_ai", { mode: "boolean" }).notNull().default(false),
    taskId: text("task_id"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.key] })],
);

/**
 * The inbox one person's email rules read (docs/adr/0037). With a refresh token: their own Gmail
 * (read-only), connected on first sign-in or in Settings > You. Without: the org's Google connection, used only
 * by the person who connected it. Only message ids are ever kept, never email text.
 */
export const ruleInboxes = sqliteTable("rule_inboxes", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  orgId: orgId(),
  email: text("email"),
  refreshTokenEnc: text("refresh_token_enc"),
  accessToken: text("access_token"),
  accessTokenExpiresAt: integer("access_token_expires_at"),
  /** Unix seconds: mail after this has been looked at (fallback when the history id is too old). */
  cursor: integer("cursor"),
  /** Gmail history id to read changes from (users.history.list); null until the first run. */
  historyId: text("history_id"),
  /** Chat rules: the newest chat message (createdAt ISO) already checked for this person (docs/adr/0038). */
  chatCursor: text("chat_cursor"),
  lastRunAt: text("last_run_at"),
  lastError: text("last_error"),
  connectedAt: text("connected_at"),
});

// ---------------------------------------------------------------------------
// Attendance, people and providers (workstream 7, docs/adr/0019)

/** Settings > Attendance. One row per org, created on first save; defaults in DEFAULT_ATTENDANCE_SETTINGS. */
export const attendanceSettings = sqliteTable("attendance_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  clockInMode: text("clock_in_mode", { enum: ["tap", "note_location", "require_location"] }).notNull().default("note_location"),
  radiusMeters: integer("radius_meters").notNull().default(300),
  earlyMinutes: integer("early_minutes").notNull().default(30),
  lateGraceMinutes: integer("late_grace_minutes").notNull().default(5),
  missingAfterMinutes: integer("missing_after_minutes").notNull().default(30),
  reconcileMinutes: integer("reconcile_minutes").notNull().default(30),
  probationDays: integer("probation_days").notNull().default(90),
  stalledDays: integer("stalled_days").notNull().default(14),
  /** Clock-ins with no scheduled Shift wait for a manager before they count. Off (Ale, 2026-12-17): they count at once and are listed for review. */
  freeClockApproval: integer("free_clock_approval", { mode: "boolean" }).notNull().default(false),
  /** The starter Requirement Types and Time Codes were added once; deleting them all doesn't bring them back. */
  requirementsSeeded: integer("requirements_seeded", { mode: "boolean" }).notNull().default(false),
  timeCodesSeeded: integer("time_codes_seeded", { mode: "boolean" }).notNull().default(false),
  // Round two (workstream 4, docs/adr/0028)
  /** TIM7: earlier than earlyMinutes is blocked, or allowed and flagged. */
  earlyClockIn: text("early_clock_in", { enum: ["block", "flag"] }).notNull().default("block"),
  /** TIM2: nudge a Scribe still clocked in this long after the Shift ends. */
  clockOutNudgeMinutes: integer("clock_out_nudge_minutes").notNull().default(30),
  /** TIM5: attendance points are optional and off until a manager turns them on here. */
  pointsEnabled: integer("points_enabled", { mode: "boolean" }).notNull().default(false),
  /** TIM5: attendance points per occurrence, roll-off and alert level. */
  pointsLate: real("points_late").notNull().default(0.5),
  pointsNoShow: real("points_no_show").notNull().default(2),
  pointsCallOut: real("points_call_out").notNull().default(1),
  pointsRollOffMonths: integer("points_roll_off_months").notNull().default(12),
  pointsAlertAt: real("points_alert_at").notNull().default(6),
});

/**
 * Time Code: a kind of clock-in an admin defines (Ale, 2026-12-17), e.g. Clinic, Training,
 * Staff meeting, Compliance training. "shift" codes attach to a scheduled Shift (Training ones
 * to Training Shifts); "free" codes are clocked any time. providerIds limits a code to some
 * Providers ([] = any). workdayCode is the matching Workday time code, for the payroll export.
 */
export const timeCodes = sqliteTable("time_codes", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  workdayCode: text("workday_code"),
  kind: text("kind", { enum: ["shift", "free"] }).notNull(),
  forTraining: integer("for_training", { mode: "boolean" }).notNull().default(false),
  /** Check the phone's location against the Site (off for e.g. precharting or online training). */
  checkLocation: integer("check_location", { mode: "boolean" }).notNull().default(true),
  providerIds: text("provider_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

/**
 * Attendance Record: one per Shift worked (or missed). Clock times are UTC ISO. Only the
 * distance from the Site is kept, never the phone's coordinates. Status: present/late from
 * the clock-in, no_show/excused (or a correction) set by a manager.
 */
export const attendanceRecords = sqliteTable(
  "attendance_records",
  {
    id: id(),
    orgId: orgId(),
    /** Null for a free clock-in (a Time Code not tied to a Shift, e.g. a staff meeting). */
    shiftId: text("shift_id").references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    timeCodeId: text("time_code_id").references(() => timeCodes.id, { onDelete: "set null" }),
    /** Optional Provider for a free clock-in. */
    providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
    /** Org-local date the time was worked. */
    workDate: text("work_date"),
    /** Free clock-ins: pending until a manager approves (Settings > Attendance); null = no approval needed. */
    approval: text("approval", { enum: ["pending", "approved", "denied"] }),
    approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
    clockInAt: text("clock_in_at"),
    clockOutAt: text("clock_out_at"),
    inDistanceM: integer("in_distance_m"),
    outDistanceM: integer("out_distance_m"),
    farFromSite: integer("far_from_site", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: ["present", "late", "no_show", "excused"] }),
    lateMinutes: integer("late_minutes").notNull().default(0),
    /** TIM7: minutes before the start the Scribe clocked in, when earlier than the early window (flagged). */
    earlyMinutes: integer("early_minutes").notNull().default(0),
    /** clock = the Scribe tapped; manager = a manager set or corrected it. */
    source: text("source", { enum: ["clock", "manager"] }).notNull().default("clock"),
    note: text("note"),
    markedBy: text("marked_by").references(() => users.id, { onDelete: "set null" }),
    markedAt: text("marked_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("attendance_shift_uq").on(t.shiftId), index("attendance_org_scribe_idx").on(t.orgId, t.scribeId, t.workDate)],
);

/** Overtime Approval (TIM4): a Shift assignment that crosses the overtime limit waits for a senior role. */
export const overtimeApprovals = sqliteTable(
  "overtime_approvals",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    status: text("status", { enum: ["pending", "approved", "denied"] }).notNull().default("pending"),
    requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("overtime_shift_scribe_uq").on(t.shiftId, t.scribeId), index("overtime_org_status_idx").on(t.orgId, t.status)],
);

/** Training Shift (PEO1): the trainee's Shift, shadowing a trainer on the same Provider at the same time. */
export const trainingShifts = sqliteTable(
  "training_shifts",
  {
    shiftId: text("shift_id").primaryKey().references(() => shifts.id, { onDelete: "cascade" }),
    orgId: orgId(),
    traineeScribeId: text("trainee_scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    trainerScribeId: text("trainer_scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    trainerShiftId: text("trainer_shift_id").references(() => shifts.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["shadow", "reverse_shadow"] }).notNull().default("shadow"),
    createdAt: createdAt(),
  },
  (t) => [index("training_trainee_idx").on(t.orgId, t.traineeScribeId)],
);

/** Requirement Type (PEO3): a badge, training or screening Scribes must keep current. Names and dates only. */
export const requirementTypes = sqliteTable("requirement_types", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  renewalMonths: integer("renewal_months"),
  remindDaysBefore: integer("remind_days_before").notNull().default(30),
  requiredForStart: integer("required_for_start", { mode: "boolean" }).notNull().default(false),
  /** Credential Types (docs/adr/0058): a worker's own entry must attach a document. */
  uploadRequired: integer("upload_required", { mode: "boolean" }).notNull().default(false),
  /** Workers may add it in the portal; it counts once a manager approves. Off = managers only. */
  workerMayAdd: integer("worker_may_add", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

export const scribeRequirements = sqliteTable(
  "scribe_requirements",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    typeId: text("type_id").notNull().references(() => requirementTypes.id, { onDelete: "cascade" }),
    completedOn: text("completed_on"),
    expiresOn: text("expires_on"),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: text("updated_at"),
    /** How the approved entry got here: a manager typed it, a worker's upload was approved, or a spreadsheet import. */
    source: text("source", { enum: ["manager", "worker", "import"] }).notNull().default("manager"),
    /** The document behind it (an approved worker upload), in the DOCS bucket. */
    r2Key: text("r2_key"),
    fileName: text("file_name"),
    contentType: text("content_type"),
    sizeBytes: integer("size_bytes"),
  },
  (t) => [uniqueIndex("scribe_requirement_uq").on(t.scribeId, t.typeId), index("scribe_requirements_expiry_idx").on(t.orgId, t.expiresOn)],
);

/**
 * Credential Submission (docs/adr/0058): a worker's own entry for a Credential Type, with an
 * optional document. It counts only once a manager approves it; then it is copied into
 * scribe_requirements. Dates and a document only, never results (docs/adr/0004).
 */
export const credentialSubmissions = sqliteTable(
  "credential_submissions",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    typeId: text("type_id").notNull().references(() => requirementTypes.id, { onDelete: "cascade" }),
    completedOn: text("completed_on").notNull(),
    expiresOn: text("expires_on"),
    r2Key: text("r2_key"),
    fileName: text("file_name"),
    contentType: text("content_type"),
    sizeBytes: integer("size_bytes"),
    status: text("status", { enum: ["pending", "approved", "declined", "withdrawn"] }).notNull().default("pending"),
    reason: text("reason"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("credential_submissions_status_idx").on(t.orgId, t.status), index("credential_submissions_scribe_idx").on(t.scribeId, t.typeId)],
);

/** Offboarding checklist (PEO4), started when a Scribe's Last Day Available is confirmed. */
export const offboardingItems = sqliteTable(
  "offboarding_items",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    doneAt: text("done_at"),
    doneBy: text("done_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("offboarding_item_uq").on(t.scribeId, t.key)],
);

/** Manager Notes (PEO5): private 1:1 and coaching notes; managers only, never patient information. */
export const scribeNotes = sqliteTable(
  "scribe_notes",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("scribe_notes_scribe_idx").on(t.scribeId, t.createdAt)],
);

/** Provider Pulse (PRO4): one monthly one-question rating per Provider, answered on a signed link. */
export const providerPulses = sqliteTable(
  "provider_pulses",
  {
    id: id(),
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    /** "YYYY-MM". */
    period: text("period").notNull(),
    tokenHash: text("token_hash").notNull(),
    rating: integer("rating"),
    comment: text("comment"),
    sentAt: text("sent_at"),
    answeredAt: text("answered_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("provider_pulse_period_uq").on(t.providerId, t.period), uniqueIndex("provider_pulse_token_uq").on(t.tokenHash)],
);

// ---- Workstream round 2, WS1: scheduling and calendar (docs/adr/0025) ------------------------

/**
 * Day Notes (SCH9) and the Daily Ops Log (COM4): one model, two kinds. A "note" is one editable
 * note per day for everyone (division_id "") or one Division; a "log" is an entry in a Division's
 * ops log for that day (many per day). Managers only; never patient information (docs/adr/0004).
 */
export const dayNotes = sqliteTable(
  "day_notes",
  {
    id: id(),
    orgId: orgId(),
    /** "YYYY-MM-DD", the org's calendar day. */
    date: text("date").notNull(),
    /** "" = every Division (notes only). */
    divisionId: text("division_id").notNull().default(""),
    kind: text("kind", { enum: ["note", "log"] }).notNull(),
    body: text("body").notNull(),
    authorUserId: text("author_user_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    updatedAt: text("updated_at"),
    createdAt: createdAt(),
  },
  (t) => [index("day_notes_org_date_idx").on(t.orgId, t.date)],
);

/**
 * What each Scribe was last told at a publish (SCH2): their Shifts from the publish day through
 * `through`, as JSON, so the next publish can tell them only what changed.
 */
export const scheduleSnapshots = sqliteTable(
  "schedule_snapshots",
  {
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    through: text("through").notNull(),
    shifts: text("shifts", { mode: "json" }).$type<{ id: string; startsAt: string; endsAt: string; siteId: string; providerId: string; tz: string }[]>().notNull(),
    publishedAt: text("published_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.scribeId] })],
);

/** Suggested regular schedules (SCH8) a manager dismissed, by suggestion key, so they stay hidden. */
export const patternSuggestionDismissals = sqliteTable(
  "pattern_suggestion_dismissals",
  {
    orgId: orgId(),
    key: text("key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

// ---------------------------------------------------------------------------
// Open shifts and coverage, round two (workstream 2, docs/adr/0026)

/** Running Late (OPE3): a Scribe said they'll be late to a Shift. One per Shift (the latest wins). */
export const lateNotices = sqliteTable(
  "late_notices",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    /** 5, 10, 15 or 30 (= 30 or more). */
    minutes: integer("minutes").notNull(),
    clinicToldAt: text("clinic_told_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("late_notices_shift_uq").on(t.shiftId), index("late_notices_org_created_idx").on(t.orgId, t.createdAt)],
);

/** Follows (OPE5): a Scribe follows a Provider or a Site for open-shift alerts. */
export const scribeFollows = sqliteTable(
  "scribe_follows",
  {
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["provider", "site"] }).notNull(),
    targetId: text("target_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.scribeId, t.kind, t.targetId] }), index("scribe_follows_target_idx").on(t.orgId, t.kind, t.targetId)],
);

/**
 * Pickup Waitlist (OPE6): Scribes whose request for a Shift lost. If the Shift opens again they
 * are offered it first: offerUntil holds it for them alone.
 */
export const pickupWaitlist = sqliteTable(
  "pickup_waitlist",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["waiting", "offered", "done"] }).notNull().default("waiting"),
    offeredAt: text("offered_at"),
    offerUntil: text("offer_until"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pickup_waitlist_uq").on(t.shiftId, t.scribeId), index("pickup_waitlist_due_idx").on(t.status, t.offerUntil)],
);

/** Centre of a US ZIP code (PRO7), looked up once and kept. Not org data: a public fact. */
export const zipLocations = sqliteTable("zip_locations", {
  zip: text("zip").primaryKey(),
  latitude: real("latitude"),
  longitude: real("longitude"),
  /** False when the lookup found no such ZIP. */
  found: integer("found", { mode: "boolean" }).notNull(),
  fetchedAt: text("fetched_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/** Site Emergency (COM1): a Site closed for today, who was told, and who has read it. */
export const siteEmergencies = sqliteTable(
  "site_emergencies",
  {
    id: id(),
    orgId: orgId(),
    siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
    /** Site-local date. */
    date: text("date").notNull(),
    message: text("message").notNull(),
    closureId: text("closure_id").references(() => closures.id, { onDelete: "set null" }),
    cancelled: integer("cancelled").notNull().default(0),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdByName: text("created_by_name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("site_emergencies_org_date_idx").on(t.orgId, t.date)],
);

export const siteEmergencyRecipients = sqliteTable(
  "site_emergency_recipients",
  {
    emergencyId: text("emergency_id").notNull().references(() => siteEmergencies.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["scribe", "provider"] }).notNull(),
    /** Scribe or Provider id. */
    personId: text("person_id").notNull(),
    name: text("name").notNull(),
    /** Providers confirm on a link in the email: SHA-256 of its token. */
    tokenHash: text("token_hash"),
    unreachable: integer("unreachable", { mode: "boolean" }).notNull().default(false),
    readAt: text("read_at"),
  },
  (t) => [primaryKey({ columns: [t.emergencyId, t.kind, t.personId] }), uniqueIndex("site_emergency_token_uq").on(t.tokenHash)],
);

/** Reply YES (COM6): an urgent Open Shift text sent to a Scribe, answerable for 12 hours. */
export const smsOffers = sqliteTable(
  "sms_offers",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    /** E.164 number the text went to. */
    phone: text("phone").notNull(),
    /** The number it was sent from (E.164); null = Roster's shared number. */
    fromNumber: text("from_number"),
    sentAt: text("sent_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    answeredAt: text("answered_at"),
    outcome: text("outcome"),
  },
  (t) => [index("sms_offers_phone_idx").on(t.phone, t.sentAt)],
);

// Time off, attendance and payroll, round two (workstream 4, docs/adr/0028)

/** Pay holidays (TIM4): days whose hours are flagged on the timesheet; also busy dates for OFF3 reminders. */
export const payHolidays = sqliteTable(
  "pay_holidays",
  {
    id: id(),
    orgId: orgId(),
    date: text("date").notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pay_holidays_org_date_uq").on(t.orgId, t.date)],
);

/** Pay period close (TIM3): a Chief Scribe (or senior role) signs off their checklist for a period. */
export const payPeriodSignoffs = sqliteTable(
  "pay_period_signoffs",
  {
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    periodEnd: text("period_end").notNull(),
    signedByName: text("signed_by_name").notNull(),
    signedAt: text("signed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.periodEnd] })],
);

/**
 * Scribe Change Requests (docs/adr/0023): a Chief Scribe asks the Chief Scribes of another
 * Scribe's Divisions (or the senior roles) to change that Scribe. `changes` holds only the
 * fields that differ (ScribeChangeSet); `before` the values at the time of asking, for the diff.
 * Approving applies `changes`. Who decides follows the Scribe's Divisions at the time of deciding.
 */
export const scribeChangeRequests = sqliteTable(
  "scribe_change_requests",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    requestedBy: text("requested_by").notNull().references(() => users.id),
    changes: text("changes", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    before: text("before", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    note: text("note").notNull().default(""),
    status: text("status", { enum: ["pending", "approved", "declined", "withdrawn"] }).notNull().default("pending"),
    decidedBy: text("decided_by").references(() => users.id),
    decidedAt: text("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [index("scribe_change_requests_org_status_idx").on(t.orgId, t.status), index("scribe_change_requests_scribe_idx").on(t.scribeId)],
);

// ---------------------------------------------------------------------------
// Chat (docs/adr/0024). No patient information (docs/adr/0004).

/**
 * A chat channel. The Main chat ("everyone") and Announcements exist once per org; one
 * "division" channel per Division; "topic" channels are made by managers; "direct" is two people.
 */
export const chatChannels = sqliteTable(
  "chat_channels",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["everyone", "announcements", "client", "division", "topic", "direct"] }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    divisionId: text("division_id").references(() => divisions.id, { onDelete: "cascade" }),
    /** A Client's home chat, or a topic channel kept to one Client (docs/adr/0035). */
    clientId: text("client_id").references((): AnySQLiteColumn => clients.id, { onDelete: "cascade" }),
    /** A home chat for a group at the wall Level when the wall isn't at Clients (docs/adr/0056). */
    nodeId: text("node_id").references((): AnySQLiteColumn => orgNodes.id, { onDelete: "cascade" }),
    /** Topic channels: only managers post. */
    managersOnly: integer("managers_only", { mode: "boolean" }).notNull().default(false),
    /** Makes Main, Announcements, each Division channel and each pair's direct channel unique. */
    uniqueKey: text("unique_key"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    archivedAt: text("archived_at"),
    /** Denormalised from the newest message, for the channel list. */
    lastMessageAt: text("last_message_at"),
    lastMessagePreview: text("last_message_preview"),
    lastMessageAuthor: text("last_message_author"),
    /** The newest message's running number (docs/adr/0060). Bumped before each insert, so numbers never repeat. */
    lastSeq: integer("last_seq").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("chat_channels_key_uq").on(t.orgId, t.uniqueKey), index("chat_channels_org_idx").on(t.orgId, t.kind)],
);

/** The two people in a direct channel. */
export const chatMembers = sqliteTable(
  "chat_members",
  {
    channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.userId] }), index("chat_members_user_idx").on(t.userId)],
);

/** Each person's place in a channel: read up to, muted, and whether an unread alert already went out. */
export const chatReads = sqliteTable(
  "chat_reads",
  {
    channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: text("last_read_at"),
    /** Read up to this message number (docs/adr/0060). Unread = newer messages by others. */
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    /** Snoozed with no end ("Always"). */
    muted: integer("muted", { mode: "boolean" }).notNull().default(false),
    /** Snoozed until this time (ISO); alerts come back by themselves after it (inbox #53). */
    snoozedUntil: text("snoozed_until"),
    /** While snoozed, an @mention of this person still alerts them. */
    mentionsThrough: integer("mentions_through", { mode: "boolean" }).notNull().default(true),
    /** Set when an alert went out; cleared when they open the channel. One alert per channel until then. */
    alertPending: integer("alert_pending", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.userId] })],
);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: id(),
    orgId: orgId(),
    channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    /** Null for cards Roster posts itself (new open shifts). */
    authorUserId: text("author_user_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    authorRole: text("author_role", { enum: ["manager", "scribe", "system"] }).notNull(),
    body: text("body"),
    /** An Open Shift (or Posted Shift) card. */
    shiftId: text("shift_id").references(() => shifts.id, { onDelete: "set null" }),
    /** Stops the same automatic card being posted twice. */
    dedupeKey: text("dedupe_key"),
    pinnedAt: text("pinned_at"),
    pinnedBy: text("pinned_by").references(() => users.id, { onDelete: "set null" }),
    /** Removed messages keep their row (so the thread reads right) but lose their words. */
    removedAt: text("removed_at"),
    removedBy: text("removed_by", { enum: ["author", "manager"] }),
    /** Running number in the channel, 1, 2, 3... (docs/adr/0060). Clients catch up with ?after=. */
    seq: integer("seq"),
    /** Made on the sender's device, so a retried send returns the first copy instead of a second. */
    sendKey: text("send_key"),
    /** A thread reply: the channel message it answers (docs/adr/0061). One level only. */
    parentId: text("parent_id"),
    /** On a thread's first message: how many replies, and when the last one came. */
    replyCount: integer("reply_count").notNull().default(0),
    lastReplyAt: text("last_reply_at"),
    /** The author changed the words; the old words are not kept. */
    editedAt: text("edited_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("chat_messages_channel_idx").on(t.channelId, t.createdAt),
    index("chat_messages_parent_idx").on(t.parentId, t.seq),
    uniqueIndex("chat_messages_dedupe_uq").on(t.orgId, t.dedupeKey),
    uniqueIndex("chat_messages_seq_uq").on(t.channelId, t.seq),
    uniqueIndex("chat_messages_send_key_uq").on(t.channelId, t.authorUserId, t.sendKey),
    /** "Drafts and sent": my own messages, newest first (docs/adr/0063). */
    index("chat_messages_author_idx").on(t.authorUserId, t.createdAt),
  ],
);

/** One person's reaction to a chat message (docs/adr/0061). The emoji is one of CHAT_REACTIONS. */
export const chatReactions = sqliteTable(
  "chat_reactions",
  {
    messageId: text("message_id").notNull().references(() => chatMessages.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji] })],
);

/**
 * People who follow a chat thread (docs/adr/0061): who started it, replied or was mentioned in it.
 * Replies alert them (once until they open it) and the thread is in their Threads view.
 */
export const chatThreadFollows = sqliteTable(
  "chat_thread_follows",
  {
    rootId: text("root_id").notNull().references(() => chatMessages.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    following: integer("following", { mode: "boolean" }).notNull().default(true),
    /** Read replies up to this message number. */
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    alertPending: integer("alert_pending", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.rootId, t.userId] }), index("chat_thread_follows_user_idx").on(t.userId, t.following)],
);

/** A half-written chat message, per person per chat, synced between their devices (docs/adr/0063). Only text that passed the patient information check. */
export const chatDrafts = sqliteTable(
  "chat_drafts",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    orgId: orgId(),
    body: text("body").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.channelId] })],
);

/** A message someone saved for later (docs/adr/0063). Private to them. */
export const chatSaved = sqliteTable(
  "chat_saved",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull().references(() => chatMessages.id, { onDelete: "cascade" }),
    orgId: orgId(),
    channelId: text("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    savedAt: text("saved_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.messageId] }), index("chat_saved_user_idx").on(t.userId, t.savedAt)],
);

// ---- Admin and reliability (round two, workstream 8, docs/adr/0032) ----------

/** Job heartbeat (OPS1): one row per scheduled job, updated when it finishes. Not per org: jobs run for every org. */
export const jobRuns = sqliteTable("job_runs", {
  /** e.g. "cron shift generator". */
  job: text("job").primaryKey(),
  /** The Cron Trigger it runs under, for how often it should run. */
  cron: text("cron").notNull(),
  lastStartedAt: text("last_started_at"),
  lastFinishedAt: text("last_finished_at"),
  lastOk: integer("last_ok", { mode: "boolean" }).notNull().default(true),
  /** First line of the last failure, ids and emails blanked (ops/errors.ts). */
  lastError: text("last_error"),
  lastDurationMs: integer("last_duration_ms"),
  runs: integer("runs").notNull().default(0),
  failures: integer("failures").notNull().default(0),
  /** Companies the last run worked on (ops/org-batch.ts, docs/adr/0069): how many, and how many there are. */
  lastOrgCount: integer("last_org_count"),
  orgsTotal: integer("orgs_total"),
  /** Their ids, JSON, at most 50. */
  lastOrgs: text("last_orgs"),
});

/**
 * Where each per-company job loop got to (docs/adr/0069). When there are more companies than one run
 * may take (JOB_ORGS_PER_RUN), a loop takes the next slice after `afterOrgId` and wraps around.
 */
export const jobOrgCursors = sqliteTable("job_org_cursors", {
  /** The loop's name, e.g. "task-age". */
  loop: text("loop").primaryKey(),
  afterOrgId: text("after_org_id"),
  updatedAt: text("updated_at").notNull(),
});

/** Free-plan limits watch (OPS2): one count per UTC day and metric; org "" = the whole Cloudflare account. */
export const usageDaily = sqliteTable(
  "usage_daily",
  {
    day: text("day").notNull(),
    metric: text("metric").notNull(),
    orgId: text("org_id").notNull().default(""),
    value: integer("value").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric, t.orgId] })],
);

/** Settings history (ADM4): one row per settings row a save changed, with the row before and after (null = no row, the defaults). */
export const settingsChanges = sqliteTable(
  "settings_changes",
  {
    id: id(),
    orgId: orgId(),
    area: text("area").notNull(),
    /** JSON of the row's key columns other than org, e.g. {"flag":"attendance","divisionId":""}. */
    rowKey: text("row_key").notNull(),
    before: text("before", { mode: "json" }).$type<Record<string, unknown> | null>(),
    after: text("after", { mode: "json" }).$type<Record<string, unknown> | null>(),
    changedBy: text("changed_by").references(() => users.id, { onDelete: "set null" }),
    changedByName: text("changed_by_name"),
    /** This change undid another one. */
    revertOf: text("revert_of"),
    revertedAt: text("reverted_at"),
    revertedByName: text("reverted_by_name"),
    createdAt: createdAt(),
  },
  (t) => [index("settings_changes_org_idx").on(t.orgId, t.createdAt), index("settings_changes_row_idx").on(t.orgId, t.area, t.rowKey)],
);

/** Quarterly access review (ADM2): one per org per quarter. */
export const accessReviews = sqliteTable(
  "access_reviews",
  {
    id: id(),
    orgId: orgId(),
    /** "2027-Q1". */
    quarter: text("quarter").notNull(),
    startedAt: text("started_at").notNull(),
    completedAt: text("completed_at"),
    completedByName: text("completed_by_name"),
  },
  (t) => [uniqueIndex("access_reviews_quarter_uq").on(t.orgId, t.quarter)],
);

export const accessReviewItems = sqliteTable(
  "access_review_items",
  {
    reviewId: text("review_id").notNull().references(() => accessReviews.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    decision: text("decision", { enum: ["keep", "remove"] }).notNull(),
    /** Role and Divisions when decided, so the record stays true after later changes. */
    role: text("role").notNull(),
    divisions: text("divisions", { mode: "json" }).$type<string[]>().notNull().default([]),
    decidedByName: text("decided_by_name"),
    decidedAt: text("decided_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.reviewId, t.userId] })],
);

/** Manager handover (ADM1): what moved from one manager to another. */
export const managerHandovers = sqliteTable(
  "manager_handovers",
  {
    id: id(),
    orgId: orgId(),
    fromUserId: text("from_user_id").references(() => users.id, { onDelete: "set null" }),
    fromName: text("from_name").notNull(),
    toUserId: text("to_user_id").references(() => users.id, { onDelete: "set null" }),
    toName: text("to_name").notNull(),
    byName: text("by_name"),
    moved: text("moved", { mode: "json" }).$type<{ divisions: number; tasks: number; rules: number; delegations: number }>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("manager_handovers_org_idx").on(t.orgId, t.createdAt)],
);

// Workstream 5 round two: people, training and quality (docs/adr/0029). Never patient information.

/** Settings > People (PeopleSettings in @scribe-ops/shared): cleanup months, quality scale and target, hiring and sign-off numbers. */
export const peopleSettings = sqliteTable("people_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  cleanupMonths: integer("cleanup_months").notNull().default(6),
  qualityScale: text("quality_scale", { enum: ["percent", "points"] }).notNull().default("percent"),
  qualityTarget: real("quality_target").notNull().default(90),
  trainingWeeks: integer("training_weeks").notNull().default(3),
  recruitingWeeks: integer("recruiting_weeks").notNull().default(4),
  hoursPerScribe: integer("hours_per_scribe").notNull().default(32),
  signoffsForSolo: integer("signoffs_for_solo").notNull().default(3),
  /** Null = the starter list. */
  signoffItems: text("signoff_items", { mode: "json" }).$type<string[]>(),
});

/** Chart Audit (PEO3): a numeric chart quality score for a Scribe, with a short work-only note. */
export const chartAudits = sqliteTable(
  "chart_audits",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    auditedOn: text("audited_on").notNull(),
    /** Optional score; a QAA Eval is mostly its infraction counts. */
    score: real("score"),
    charts: integer("charts"),
    /** QAA Eval infraction counts by item id (QAA_ITEMS), e.g. {"hipaa_breach":1}. Counts only, never chart content. */
    counts: text("counts", { mode: "json" }).$type<Record<string, number>>().notNull().default({}),
    /** Total of counts, kept for reports. */
    deficiencies: integer("deficiencies").notNull().default(0),
    providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
    note: text("note"),
    auditorUserId: text("auditor_user_id").references(() => users.id, { onDelete: "set null" }),
    auditorName: text("auditor_name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("chart_audits_scribe_idx").on(t.orgId, t.scribeId, t.auditedOn)],
);

/** Provider Rating (PEO4): a Provider's 1-5 rating of a Scribe who worked with them that week, from their link page. */
export const providerScribeRatings = sqliteTable(
  "provider_scribe_ratings",
  {
    id: id(),
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    /** Monday of the week, "YYYY-MM-DD". */
    week: text("week").notNull(),
    rating: integer("rating").notNull(),
    comment: text("comment"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("provider_scribe_rating_uq").on(t.providerId, t.scribeId, t.week), index("provider_scribe_ratings_scribe_idx").on(t.orgId, t.scribeId)],
);

/** Trainer Sign-off (PEO5): the trainer's checklist after a Training Shift. Items are copied as signed. */
export const trainingSignoffs = sqliteTable(
  "training_signoffs",
  {
    shiftId: text("shift_id").primaryKey().references(() => shifts.id, { onDelete: "cascade" }),
    orgId: orgId(),
    traineeScribeId: text("trainee_scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    items: text("items", { mode: "json" }).$type<{ label: string; checked: boolean }[]>().notNull(),
    note: text("note"),
    signedByUserId: text("signed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    signedByName: text("signed_by_name").notNull(),
    signedAt: text("signed_at").notNull(),
  },
  (t) => [index("training_signoffs_trainee_idx").on(t.orgId, t.traineeScribeId)],
);

/** Trainer (PEO6): a Scribe who can train, how many trainees at once and on which weekdays. */
export const trainers = sqliteTable("trainers", {
  scribeId: text("scribe_id").primaryKey().references(() => scribes.id, { onDelete: "cascade" }),
  orgId: orgId(),
  maxTrainees: integer("max_trainees").notNull().default(1),
  /** Weekdays, 0 = Sunday; [] = any day. */
  days: text("days", { mode: "json" }).$type<number[]>().notNull().default([]),
  note: text("note"),
  createdAt: createdAt(),
});

/** Coaching Goal (PEO8): a goal for a Scribe with a follow-up date; the owner is reminded when it's due. */
export const coachingGoals = sqliteTable(
  "coaching_goals",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    goal: text("goal").notNull(),
    followUpOn: text("follow_up_on").notNull(),
    status: text("status", { enum: ["open", "met", "dropped"] }).notNull().default("open"),
    outcome: text("outcome"),
    ownerUserId: text("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    ownerName: text("owner_name").notNull(),
    closedAt: text("closed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("coaching_goals_org_idx").on(t.orgId, t.status, t.followUpOn), index("coaching_goals_scribe_idx").on(t.scribeId)],
);

/** Departed Scribe data cleanup (ADM6): when the personal fields were removed, and which. */
export const departedCleanups = sqliteTable("departed_cleanups", {
  scribeId: text("scribe_id").primaryKey().references(() => scribes.id, { onDelete: "cascade" }),
  orgId: orgId(),
  fields: text("fields", { mode: "json" }).$type<string[]>().notNull(),
  removedAt: text("removed_at").notNull(),
});

// ---------------------------------------------------------------------------
// Round two, workstream 6: providers, clients and reports (docs/adr/0030).

/** A light Client grouping (PRO3): a name and a set of Sites, for the business review pack and commitments. */
export const clients = sqliteTable("clients", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  /** Contract renewal and next business review dates (SAM6, docs/adr/0045). No pricing or billing. */
  renewalOn: text("renewal_on"),
  nextReviewOn: text("next_review_on"),
  /** Send the monthly client email without review (CLI2, docs/adr/0046). Off: the account manager reviews each draft. */
  monthlyEmailAuto: integer("monthly_email_auto", { mode: "boolean" }).notNull().default(false),
  /**
   * "Our own" (docs/adr/0070): the company's own locations, for a company that staffs clients and
   * itself. A group for structure, wall and reports; no client logins, emails, surveys or health.
   */
  internal: integer("internal", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

/**
 * Org structure (docs/adr/0056): the company's own Levels (top first) and a tree of Nodes. The
 * Client and Division Levels are anchored: their Nodes are the rows of `clients` and `divisions`
 * (same id). divisions.client_id, client_sites, manager_divisions and manager_clients are kept in
 * step from this tree by structure/service.ts, so code that reads them is unchanged.
 */
export const orgLevels = sqliteTable(
  "org_levels",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    plural: text("plural").notNull(),
    /** 0 = top. */
    position: integer("position").notNull(),
    anchor: text("anchor", { enum: ["client", "division"] }),
    /** The Level that walls workers apart (at most one per org). */
    walls: integer("walls", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("org_levels_org_idx").on(t.orgId)],
);

export const orgNodes = sqliteTable(
  "org_nodes",
  {
    id: id(),
    orgId: orgId(),
    levelId: text("level_id").notNull().references(() => orgLevels.id, { onDelete: "cascade" }),
    /** A Node at a higher Level; null = not placed. */
    parentId: text("parent_id").references((): AnySQLiteColumn => orgNodes.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("org_nodes_org_idx").on(t.orgId), index("org_nodes_parent_idx").on(t.parentId)],
);

/** The Node a Site belongs to (any Level); none = open to everyone. */
export const siteNodes = sqliteTable(
  "site_nodes",
  {
    siteId: text("site_id").primaryKey().references(() => sites.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull().references(() => orgNodes.id, { onDelete: "cascade" }),
    orgId: orgId(),
  },
  (t) => [index("site_nodes_node_idx").on(t.nodeId)],
);

/** The Nodes a manager is assigned to; they reach everything under each. */
export const managerNodes = sqliteTable(
  "manager_nodes",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull().references(() => orgNodes.id, { onDelete: "cascade" }),
    orgId: orgId(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.nodeId] }), index("manager_nodes_org_idx").on(t.orgId)],
);

/** Which Client a Site belongs to: at most one. */
export const clientSites = sqliteTable(
  "client_sites",
  {
    siteId: text("site_id").primaryKey().references(() => sites.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    orgId: orgId(),
  },
  (t) => [index("client_sites_client_idx").on(t.clientId)],
);

/**
 * The Clients a Senior Chief Scribe is assigned (docs/adr/0035; Ale, 2026-12-17). None = every
 * Client. The Senior Account Manager always sees every Client; Chief Scribes go by their Divisions.
 */
export const managerClients = sqliteTable(
  "manager_clients",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] })],
);

/** Coverage commitment (PRO4): a target coverage % for a Provider, Site or Client. */
export const coverageCommitments = sqliteTable(
  "coverage_commitments",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["provider", "site", "client"] }).notNull(),
    targetId: text("target_id").notNull(),
    targetPct: integer("target_pct").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("coverage_commitment_target_uq").on(t.orgId, t.kind, t.targetId)],
);

/** Scribe intro emails (PRO8): one per Provider and new regular Scribe. */
export const scribeIntros = sqliteTable(
  "scribe_intros",
  {
    id: id(),
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    firstShift: text("first_shift").notNull(),
    outboxId: text("outbox_id"),
    status: text("status", { enum: ["sent", "needs_manual", "failed"] }).notNull(),
    sentAt: text("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("scribe_intro_uq").on(t.providerId, t.scribeId)],
);

/** Report builder (MET3): a saved dataset, grouping, filters and measures, shared with every manager. */
export const savedReports = sqliteTable(
  "saved_reports",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    /** ReportSpec JSON (packages/shared/src/client-reports.ts). */
    spec: text("spec", { mode: "json" }).$type<unknown>().notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name"),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    createdAt: createdAt(),
  },
  (t) => [index("saved_reports_org_idx").on(t.orgId)],
);

/** Live Google Sheet report (MET2): a saved report rewritten into its own spreadsheet every night. */
export const liveSheetReports = sqliteTable(
  "live_sheet_reports",
  {
    id: id(),
    orgId: orgId(),
    savedReportId: text("saved_report_id").notNull().references(() => savedReports.id, { onDelete: "cascade" }),
    spreadsheetId: text("spreadsheet_id").notNull(),
    url: text("url").notNull(),
    /** Whose Division scope the nightly refresh uses (the manager who turned it on). */
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    lastRefreshedAt: text("last_refreshed_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("live_sheet_report_uq").on(t.savedReportId)],
);

// ---------------------------------------------------------------------------
// Scribe portal, round two (workstream 3, docs/adr/0027)

/** Settings > Scribe portal: Sunday email, pulse, exit survey, pay day. */
export const portalSettings = sqliteTable("portal_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  weeklyEmailOn: integer("weekly_email_on", { mode: "boolean" }).notNull().default(true),
  weeklyEmailHour: integer("weekly_email_hour").notNull().default(17),
  pulseOn: integer("pulse_on", { mode: "boolean" }).notNull().default(true),
  pulseQuestion: text("pulse_question").notNull().default("How are you feeling about work this month?"),
  pulseMinGroup: integer("pulse_min_group").notNull().default(5),
  exitSurveyOn: integer("exit_survey_on", { mode: "boolean" }).notNull().default(true),
  payDayOffset: integer("pay_day_offset").notNull().default(6),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/** Provider handoff notes (POR1): one tip per Scribe and Provider, shown on the prep card. A chief can hide one. */
export const handoffNotes = sqliteTable(
  "handoff_notes",
  {
    id: id(),
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    /** Patient-safe tip, 500 characters at most. */
    body: text("body").notNull(),
    hiddenAt: text("hidden_at"),
    hiddenBy: text("hidden_by").references(() => users.id, { onDelete: "set null" }),
    hiddenByName: text("hidden_by_name"),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("handoff_notes_provider_scribe_uq").on(t.providerId, t.scribeId), index("handoff_notes_org_idx").on(t.orgId, t.updatedAt)],
);

/** Document centre (POR5): links and short text pages for Scribes. No uploads (no R2). */
export const portalDocuments = sqliteTable(
  "portal_documents",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["link", "page"] }).notNull(),
    title: text("title").notNull(),
    category: text("category", { enum: ["handbook", "policy", "workday", "training", "other"] }).notNull(),
    url: text("url"),
    body: text("body"),
    summary: text("summary"),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedByName: text("updated_by_name"),
    archivedAt: text("archived_at"),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    createdAt: createdAt(),
  },
  (t) => [index("portal_documents_org_idx").on(t.orgId, t.category)],
);

/** Monthly scribe pulse (POR7): the question asked in one org-local month. */
export const pulseQuestions = sqliteTable(
  "pulse_questions",
  {
    id: id(),
    orgId: orgId(),
    /** "YYYY-MM". */
    period: text("period").notNull(),
    question: text("question").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pulse_questions_period_uq").on(t.orgId, t.period)],
);

/**
 * Pulse answers are only counts per Division and score: no row per answer, no time, no Scribe,
 * so nobody (not even the database) can tell who gave which score. division_id "" = no Division.
 */
export const pulseTallies = sqliteTable(
  "pulse_tallies",
  {
    questionId: text("question_id").notNull().references(() => pulseQuestions.id, { onDelete: "cascade" }),
    divisionId: text("division_id").notNull(),
    score: integer("score").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.questionId, t.divisionId, t.score] })],
);

/** Who already answered a month's pulse (so they're asked once); never linked to the score. */
export const pulseResponders = sqliteTable(
  "pulse_responders",
  {
    questionId: text("question_id").notNull().references(() => pulseQuestions.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.questionId, t.scribeId] })],
);

/** Exit survey (POR8): three answers, or a decline, per Scribe and Last Day Available. */
export const exitSurveys = sqliteTable(
  "exit_surveys",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    lastDayAvailable: text("last_day_available").notNull(),
    declined: integer("declined", { mode: "boolean" }).notNull().default(false),
    reason: text("reason", { enum: ["school", "new_job", "moving", "schedule", "pay", "workload", "management", "personal", "other"] }),
    recommend: integer("recommend"),
    change: text("change"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("exit_surveys_scribe_lda_uq").on(t.scribeId, t.lastDayAvailable), index("exit_surveys_org_idx").on(t.orgId, t.createdAt)],
);

/** Profile photos (POR11): resized in the browser to 256 px, stored small here (no R2). */
export const scribePhotos = sqliteTable("scribe_photos", {
  scribeId: text("scribe_id").primaryKey().references(() => scribes.id, { onDelete: "cascade" }),
  orgId: orgId(),
  /** data: URL of a JPEG, WebP or PNG. */
  dataUrl: text("data_url").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});
// ---- AI, automation and manager messaging (round two, workstream 7, docs/adr/0031) ----

/** Stale request nudges (AI1): which stage of reminder went out for each waiting item, so each is sent once. */
export const staleNudges = sqliteTable(
  "stale_nudges",
  {
    orgId: orgId(),
    /** "pickup:srq_1". */
    itemKey: text("item_key").notNull(),
    /** 1 = owner reminded, 2 = senior roles told. */
    stage: integer("stage").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.itemKey, t.stage] })],
);

/** Unusual-pattern alerts (AI4): a call-out or lateness rate that jumped, found by the daily job. */
export const unusualAlerts = sqliteTable(
  "unusual_alerts",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["call_outs", "lateness"] }).notNull(),
    scope: text("scope", { enum: ["site", "scribe"] }).notNull(),
    subjectId: text("subject_id").notNull(),
    subjectName: text("subject_name").notNull(),
    recentEvents: integer("recent_events").notNull(),
    recentShifts: integer("recent_shifts").notNull(),
    baselineEvents: integer("baseline_events").notNull(),
    baselineShifts: integer("baseline_shifts").notNull(),
    /** Monday of the week it was found: one alert per subject per week at most. */
    week: text("week").notNull(),
    dismissedAt: text("dismissed_at"),
    dismissedBy: text("dismissed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("unusual_alerts_uq").on(t.orgId, t.kind, t.scope, t.subjectId, t.week), index("unusual_alerts_org_idx").on(t.orgId, t.createdAt)],
);

/** Mentions (COM5): a manager @mentioned in a Shift Comment, Task or Chat message. */
export const mentions = sqliteTable(
  "mentions",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    byUserId: text("by_user_id").references(() => users.id, { onDelete: "set null" }),
    byName: text("by_name").notNull(),
    where: text("where", { enum: ["shift_comment", "task", "chat"] }).notNull(),
    /** The Shift, Task or chat channel it was in. */
    entityId: text("entity_id").notNull(),
    /** The comment or message, for dedupe; the Task id again for Tasks. */
    sourceId: text("source_id").notNull(),
    excerpt: text("excerpt").notNull(),
    link: text("link").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("mentions_source_user_uq").on(t.sourceId, t.userId), index("mentions_user_idx").on(t.userId, t.createdAt), index("mentions_entity_idx").on(t.orgId, t.where, t.entityId)],
);

/**
 * Email rules (docs/adr/0038): when <trigger>, only if <conditions>, send <template> to <recipients>.
 * Starter rules (starter_key) are the emails Roster used to send on its own; all are editable.
 */
export const emailRules = sqliteTable(
  "email_rules",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    position: integer("position").notNull().default(0),
    trigger: text("trigger", { enum: ["shift_opened", "shift_covered", "scribe_added", "scribe_removed", "scribe_replaced", "days_before"] }).notNull(),
    daysBefore: integer("days_before"),
    shiftState: text("shift_state", { enum: ["any", "open", "filled"] }).notNull().default("any"),
    conditions: text("conditions", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
    templateId: text("template_id").references(() => emailTemplates.id, { onDelete: "set null" }),
    recipients: text("recipients", { mode: "json" }).$type<string[]>().notNull().default([]),
    extraEmails: text("extra_emails", { mode: "json" }).$type<string[]>().notNull().default([]),
    delayHours: integer("delay_hours").notNull().default(0),
    starterKey: text("starter_key"),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index("email_rules_org_idx").on(t.orgId, t.trigger)],
);

/** Email rules with a delay: the change waits here until due_at, then is checked again and sent. */
export const emailRuleQueue = sqliteTable(
  "email_rule_queue",
  {
    id: id(),
    orgId: orgId(),
    ruleId: text("rule_id").notNull().references(() => emailRules.id, { onDelete: "cascade" }),
    shiftId: text("shift_id").notNull(),
    trigger: text("trigger").notNull(),
    fromScribeId: text("from_scribe_id"),
    toScribeId: text("to_scribe_id"),
    via: text("via"),
    dueAt: text("due_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("email_rule_queue_due_idx").on(t.dueAt), uniqueIndex("email_rule_queue_once").on(t.ruleId, t.shiftId, t.trigger, t.dueAt)],
);

/**
 * New hire in one step (ONB3) and New chief setup (ONB5), docs/adr/0042: one row per run, with each
 * step's outcome so a failed step can be retried on its own. `input` keeps what the form sent.
 */
export const onboardingRuns = sqliteTable(
  "onboarding_runs",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["new_hire", "new_chief"] }).notNull(),
    /** The Scribe (new_hire) or the manager's user (new_chief). */
    subjectId: text("subject_id").notNull(),
    subjectName: text("subject_name").notNull(),
    input: text("input", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    steps: text("steps", { mode: "json" }).$type<Record<string, unknown>[]>().notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: text("updated_at"),
  },
  (t) => [index("onboarding_runs_org_idx").on(t.orgId, t.createdAt)],
);

/** First-week checklist (ONB4): one per new Scribe, shown in the portal until every item is ticked. */
export const firstWeekChecklists = sqliteTable(
  "first_week_checklists",
  {
    scribeId: text("scribe_id").primaryKey().references(() => scribes.id, { onDelete: "cascade" }),
    orgId: orgId(),
    /** Item key → when it was ticked (by the Scribe, or by Roster when it could tell). */
    ticks: text("ticks", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    startedAt: createdAt(),
    completedAt: text("completed_at"),
    /** The training path and the version they started on (docs/adr/0057); null = the org's first default version. */
    pathId: text("path_id"),
    versionId: text("version_id"),
  },
  (t) => [index("first_week_org_idx").on(t.orgId), index("first_week_version_idx").on(t.versionId)],
);

/**
 * Training path (readiness WS4, docs/adr/0057): a named, ordered list of onboarding steps a
 * company edits in Settings > Training steps. One path is the default for new hires.
 */
export const trainingPaths = sqliteTable(
  "training_paths",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    archivedAt: text("archived_at"),
  },
  (t) => [index("training_paths_org_idx").on(t.orgId)],
);

/** A version of a path's steps: at most one draft per path, one published, the rest retired (still used by people who started on them). */
export const trainingPathVersions = sqliteTable(
  "training_path_versions",
  {
    id: id(),
    orgId: orgId(),
    pathId: text("path_id")
      .notNull()
      .references(() => trainingPaths.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    status: text("status", { enum: ["draft", "published", "retired"] }).notNull(),
    steps: text("steps", { mode: "json" }).$type<Record<string, unknown>[]>().notNull(),
    publishedAt: text("published_at"),
    publishedBy: text("published_by").references(() => users.id, { onDelete: "set null" }),
    publishedByName: text("published_by_name"),
    createdAt: createdAt(),
    updatedAt: text("updated_at"),
  },
  (t) => [uniqueIndex("training_path_version_uq").on(t.pathId, t.number), index("training_path_versions_org_idx").on(t.orgId, t.pathId, t.status)],
);

/**
 * "Report a problem" (EVE5, docs/adr/0043): a manager's bug report or idea from any page. It is
 * filed as a GitHub issue in the change inbox when GitHub is reachable, else as a Task. The
 * optional screenshot stays here (the repository is public), linked from the issue for managers.
 */
export const problemReports = sqliteTable(
  "problem_reports",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["bug", "idea"] }).notNull(),
    text: text("text").notNull(),
    /** Path and search of the page it was sent from, e.g. "/coverage?from=2026-12-01". */
    page: text("page").notNull(),
    /** "Android phone, 390×844, Chrome 131". */
    device: text("device").notNull(),
    /** A JPEG data URL, at most ~900 KB; null = none attached. */
    screenshot: text("screenshot"),
    /** Older reports only: the GitHub issue or Task they became before the feedback board (docs/adr/0055). */
    issueNumber: integer("issue_number"),
    issueUrl: text("issue_url"),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** Feedback board delivery (docs/adr/0055): pending until the intake has it, retried hourly; failed = the intake refused it for good. */
    boardStatus: text("board_status", { enum: ["pending", "sent", "failed"] }).notNull().default("pending"),
    /** The AI scoped version (JSON of ProblemScoped), written once on the first try; null = not written. */
    scoped: text("scoped"),
    boardAttempts: integer("board_attempts").notNull().default(0),
    boardSentAt: text("board_sent_at"),
    /** Last reason it didn't go, e.g. "503" or "not set up"; never shown to reporters. */
    boardError: text("board_error"),
    createdAt: createdAt(),
  },
  (t) => [index("problem_reports_org_idx").on(t.orgId, t.createdAt), index("problem_reports_board_idx").on(t.boardStatus, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Senior Account Manager tools (ideas round three, workstream 4, docs/adr/0045).

/** A client concern (SAM3): raised by a manager, or by a client login (CLI4, source "client"). No patient information. */
export const clientConcerns = sqliteTable(
  "client_concerns",
  {
    id: id(),
    orgId: orgId(),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    details: text("details"),
    raisedOn: text("raised_on").notNull(),
    providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    dueOn: text("due_on"),
    status: text("status", { enum: ["open", "in_progress", "resolved"] }).notNull().default("open"),
    resolution: text("resolution"),
    /** What the client login sees about how it was resolved; null = nothing shared. */
    sharedResolution: text("shared_resolution"),
    resolvedOn: text("resolved_on"),
    source: text("source", { enum: ["manager", "client"] }).notNull().default("manager"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("client_concerns_client_idx").on(t.orgId, t.clientId, t.status)],
);

/** Notes from a call or meeting with a client (SAM4); a follow-up date adds a Task. */
export const clientMeetings = sqliteTable(
  "client_meetings",
  {
    id: id(),
    orgId: orgId(),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    metOn: text("met_on").notNull(),
    kind: text("kind", { enum: ["meeting", "call", "visit", "email"] }).notNull().default("meeting"),
    attendees: text("attendees"),
    notes: text("notes").notNull(),
    followUpOn: text("follow_up_on"),
    followUp: text("follow_up"),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("client_meetings_client_idx").on(t.orgId, t.clientId, t.metOn)],
);

/** A provider a client asked for (SAM5), from request to live; "live" links the real Provider. */
export const clientPipeline = sqliteTable(
  "client_pipeline",
  {
    id: id(),
    orgId: orgId(),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    providerName: text("provider_name").notNull(),
    specialty: text("specialty"),
    siteId: text("site_id").references(() => sites.id, { onDelete: "set null" }),
    divisionId: text("division_id").references(() => divisions.id, { onDelete: "set null" }),
    wantedFrom: text("wanted_from"),
    notes: text("notes"),
    stage: text("stage", { enum: ["requested", "hiring", "training", "live", "cancelled"] }).notNull().default("requested"),
    /** Stage to the date it was reached. */
    stageDates: text("stage_dates", { mode: "json" }).$type<Record<string, string>>().notNull().default({}),
    stageOn: text("stage_on").notNull(),
    providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
    source: text("source", { enum: ["manager", "client"] }).notNull().default("manager"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("client_pipeline_client_idx").on(t.orgId, t.clientId, t.stage)],
);

// ---------------------------------------------------------------------------
// Notifications and follow-up, ideas round three WS3 (docs/adr/0044)

/** When each manager last looked at a page (EVE3): changes since then get marked. */
export const pageSeen = sqliteTable(
  "page_seen",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    orgId: orgId(),
    page: text("page").notNull(),
    seenAt: text("seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.page] })],
);

/**
 * A Task, approval or change request one manager snoozed (EVE9). Hidden from that manager's lists
 * and counts until `until`; then a notification brings it back (endedAt set). Per person: snoozing
 * hides nothing from anyone else.
 */
export const snoozes = sqliteTable(
  "snoozes",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    itemType: text("item_type").notNull(),
    itemId: text("item_id").notNull(),
    until: text("until").notNull(),
    title: text("title").notNull(),
    link: text("link").notNull(),
    endedAt: text("ended_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("snoozes_user_item_uq").on(t.userId, t.itemType, t.itemId), index("snoozes_until_idx").on(t.endedAt, t.until)],
);

/**
 * Feature usage (TRU2): one row per person per page per day, no more. Read for the System health
 * report; rows older than 90 days are deleted nightly. No third-party analytics.
 */
export const pageViews = sqliteTable(
  "page_views",
  {
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    area: text("area").notNull(),
    page: text("page").notNull(),
    day: text("day").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.area, t.page, t.day] }), index("page_views_org_day_idx").on(t.orgId, t.day)],
);

// ---------------------------------------------------------------------------
// Chief daily operations (round-three ideas WS6, docs/adr/0047).

/** Settings > Filling shifts, "Chief daily operations": office hours, risk check and confirmations. One row per org. */
export const chiefOpsSettings = sqliteTable("chief_ops_settings", {
  orgId: text("org_id").primaryKey().references(() => orgs.id),
  officeStart: text("office_start").notNull().default("08:00"),
  officeEnd: text("office_end").notNull().default("17:00"),
  officeDays: text("office_days", { mode: "json" }).$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  onCallFirstMinutes: integer("on_call_first_minutes").notNull().default(15),
  riskCheckOn: integer("risk_check_on", { mode: "boolean" }).notNull().default(true),
  riskCheckHour: integer("risk_check_hour").notNull().default(15),
  newScribeShifts: integer("new_scribe_shifts").notNull().default(5),
  confirmationsOn: integer("confirmations_on", { mode: "boolean" }).notNull().default(true),
  confirmDaysAhead: integer("confirm_days_ahead").notNull().default(7),
  unconfirmedWarnDays: integer("unconfirmed_warn_days").notNull().default(2),
});

/** On-call chief rota (CHF1): who is on call for a Division from that date's office close until the next opening. */
export const onCallShifts = sqliteTable(
  "on_call_shifts",
  {
    id: id(),
    orgId: orgId(),
    date: text("date").notNull(),
    divisionId: text("division_id").notNull().references(() => divisions.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("on_call_one_per_division").on(t.orgId, t.date, t.divisionId), index("on_call_user_idx").on(t.userId, t.date)],
);

/** Chief backup on days off (SEN5): while user_id is off, backup_user_id covers them automatically. */
export const chiefBackups = sqliteTable(
  "chief_backups",
  {
    userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    orgId: orgId(),
    backupUserId: text("backup_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  // Read on every manager request (auth/session.ts): who am I the backup for.
  (t) => [index("chief_backups_backup_idx").on(t.backupUserId)],
);

/** A manager's marked day off (SEN5), for managers without a scribe record or time off request. */
export const managerDaysOff = sqliteTable(
  "manager_days_off",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("manager_day_off_uq").on(t.userId, t.date), index("manager_days_off_org_date_idx").on(t.orgId, t.date)],
);

/** Call-out call list (CHF3): one tap per call, saved on the Shift's history. */
export const callListOutcomes = sqliteTable(
  "call_list_outcomes",
  {
    id: id(),
    orgId: orgId(),
    shiftId: text("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    outcome: text("outcome", { enum: ["no_answer", "left_message", "declined", "said_yes"] }).notNull(),
    /** Optional short note. Never health details (docs/adr/0004). */
    note: text("note"),
    byUserId: text("by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("call_list_shift_idx").on(t.shiftId, t.createdAt)],
);

/** Shift confirmations (SEC3): the Scribe said they'll be there. Only counts while scribe_id is still on the Shift. */
export const shiftConfirmations = sqliteTable(
  "shift_confirmations",
  {
    shiftId: text("shift_id").primaryKey().references(() => shifts.id, { onDelete: "cascade" }),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    via: text("via", { enum: ["portal", "notification"] }).notNull().default("portal"),
    confirmedAt: text("confirmed_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index("shift_confirmations_scribe_idx").on(t.scribeId)],
);

// ---------------------------------------------------------------------------
// Client tools, ideas round three WS5 (docs/adr/0046).

/** A Client login's own choices (ONB6, CLI2): when they closed the welcome, and whether they get the monthly email. */
export const clientLoginPrefs = sqliteTable("client_login_prefs", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  orgId: orgId(),
  welcomedAt: text("welcomed_at"),
  monthlyEmail: integer("monthly_email", { mode: "boolean" }).notNull().default(true),
});

/** The monthly client email (CLI2): one per Client per month, drafted on the 2nd, sent by the account manager. */
export const clientMonthlyEmails = sqliteTable(
  "client_monthly_emails",
  {
    id: id(),
    orgId: orgId(),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    /** YYYY-MM the email is about. */
    month: text("month").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["draft", "sent"] }).notNull().default("draft"),
    byAi: integer("by_ai", { mode: "boolean" }).notNull().default(false),
    sentAt: text("sent_at"),
    sentBy: text("sent_by").references(() => users.id, { onDelete: "set null" }),
    sentTo: integer("sent_to").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_monthly_emails_uq").on(t.clientId, t.month), index("client_monthly_emails_org_idx").on(t.orgId, t.month)],
);

/** A client's ask for coverage (CLI3): a new Provider (joins the pipeline) or an extra clinic day. */
export const clientCoverageAsks = sqliteTable(
  "client_coverage_asks",
  {
    id: id(),
    orgId: orgId(),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["new_provider", "extra_day"] }).notNull(),
    providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
    providerName: text("provider_name"),
    specialty: text("specialty"),
    siteId: text("site_id").references(() => sites.id, { onDelete: "set null" }),
    fromDate: text("from_date").notNull(),
    toDate: text("to_date"),
    notes: text("notes"),
    status: text("status", { enum: ["received", "in_progress", "done", "declined"] }).notNull().default("received"),
    /** What the client sees about it. */
    statusNote: text("status_note"),
    /** Set once a manager picks the status; until then a new provider's status follows its pipeline stage. */
    statusByHand: integer("status_by_hand", { mode: "boolean" }).notNull().default(false),
    pipelineId: text("pipeline_id").references(() => clientPipeline.id, { onDelete: "set null" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("client_coverage_asks_client_idx").on(t.orgId, t.clientId, t.createdAt)],
);

/** One answer to the quarterly satisfaction question (CLI6); score null = skipped this quarter. */
export const clientSatisfaction = sqliteTable(
  "client_satisfaction",
  {
    id: id(),
    orgId: orgId(),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** "2026-Q4" */
    quarter: text("quarter").notNull(),
    score: integer("score"),
    comment: text("comment"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_satisfaction_user_quarter_uq").on(t.userId, t.quarter), index("client_satisfaction_client_idx").on(t.orgId, t.clientId, t.createdAt)],
);

// ---- Senior Chief and leadership (round-three ideas WS7, docs/adr/0048) --------------------------

/** Division goals (SEN3): a target on one existing metric, per week or per month. One per Division and metric. */
export const divisionGoals = sqliteTable(
  "division_goals",
  {
    id: id(),
    orgId: orgId(),
    divisionId: text("division_id").notNull().references(() => divisions.id, { onDelete: "cascade" }),
    metric: text("metric", { enum: ["fill_rate", "time_to_fill", "late_corrections", "call_outs"] }).notNull(),
    /** Fill rate as a share (0.95); time to fill in hours; the others as counts per period. */
    target: real("target").notNull(),
    period: text("period", { enum: ["week", "month"] }).notNull().default("week"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("division_goal_uq").on(t.divisionId, t.metric), index("division_goals_org_idx").on(t.orgId)],
);

/** Topics a senior manager wants to raise at a chief's weekly check-in (SEN1). Done ones drop off the pack. */
export const checkInTopics = sqliteTable(
  "check_in_topics",
  {
    id: id(),
    orgId: orgId(),
    chiefUserId: text("chief_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    doneAt: text("done_at"),
    createdAt: createdAt(),
  },
  (t) => [index("check_in_topics_chief_idx").on(t.chiefUserId, t.doneAt)],
);

/** A Provider's named backup scribe (SEN2). The regular scribe is the one on their Weekly Patterns. */
export const providerBackups = sqliteTable("provider_backups", {
  providerId: text("provider_id").primaryKey().references(() => providers.id, { onDelete: "cascade" }),
  orgId: orgId(),
  scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
  setBy: text("set_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

/** End-of-day summaries (SEN4): drafted from the day's activity, edited and sent by the chief to the Senior Chief. */
export const daySummaries = sqliteTable(
  "day_summaries",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** The chief's working day, organization time. */
    date: text("date").notNull(),
    /** Never patient information (docs/adr/0004). */
    body: text("body").notNull(),
    /** The counts and names the draft was made from (DaySummaryFacts). */
    facts: text("facts", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: ["draft", "sent"] }).notNull().default("draft"),
    sentAt: text("sent_at"),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("day_summary_uq").on(t.userId, t.date), index("day_summaries_org_date_idx").on(t.orgId, t.date)],
);

/** New scribe check-ins (CHF4): day 1, week 1, day 30 and day 90 after the first solo shift, each a Task for the chief. */
export const scribeCheckIns = sqliteTable(
  "scribe_check_ins",
  {
    id: id(),
    orgId: orgId(),
    scribeId: text("scribe_id").notNull().references(() => scribes.id, { onDelete: "cascade" }),
    milestone: text("milestone", { enum: ["day1", "week1", "day30", "day90"] }).notNull(),
    dueDate: text("due_date").notNull(),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    assignedTo: text("assigned_to").references(() => users.id, { onDelete: "set null" }),
    /** The Manager Note the check-in's note was saved as. */
    noteId: text("note_id"),
    doneAt: text("done_at"),
    doneBy: text("done_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("scribe_check_in_uq").on(t.scribeId, t.milestone), index("scribe_check_ins_org_idx").on(t.orgId, t.doneAt)],
);

/** Preference sheet summary (CHF5): 5 points a chief approves before Scribes see them on the Prep Card. One per Provider. */
export const preferenceSummaries = sqliteTable("preference_summaries", {
  providerId: text("provider_id").primaryKey().references(() => providers.id, { onDelete: "cascade" }),
  orgId: orgId(),
  points: text("points", { mode: "json" }).$type<string[]>().notNull(),
  status: text("status", { enum: ["draft", "approved"] }).notNull().default("draft"),
  source: text("source", { enum: ["file", "text"] }).notNull(),
  documentId: text("document_id").references(() => preferenceDocuments.id, { onDelete: "set null" }),
  fileName: text("file_name"),
  byAi: integer("by_ai", { mode: "boolean" }).notNull().default(false),
  approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
  approvedByName: text("approved_by_name"),
  approvedAt: text("approved_at"),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});

// ---------------------------------------------------------------------------
// Settings for numbers that used to be fixed in code (docs/adr/0052, packages/shared/src/tunables.ts).

/** One row per changed value; keys without a row use the default from TUNABLE_FIELDS. */
export const orgTunables = sqliteTable(
  "org_tunables",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id),
    key: text("key").notNull(),
    value: text("value", { mode: "json" }).$type<number | string>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

// ---------------------------------------------------------------------------
// Words (readiness WS6, docs/adr/0066, packages/shared/src/words.ts).

/**
 * The company's own words: "worker.one", "worker.many", "place.one", ... and "kit" (the starter kit
 * last applied). Only changed words have a row; the rest are Roster's defaults.
 */
export const orgWords = sqliteTable(
  "org_words",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id),
    key: text("key").notNull(),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

// ---- Provider portal (docs/adr/0051) ----

/** Which Providers a Provider login (role "provider") may see. A clinic team member can support several. */
export const providerLogins = sqliteTable(
  "provider_logins",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    orgId: orgId(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.providerId] }), index("provider_logins_provider_idx").on(t.providerId)],
);

/** One-time email sign-in links (docs/adr/0051). id = SHA-256 of the token; the raw token is only in the email. */
export const signInLinks = sqliteTable(
  "sign_in_links",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: createdAt(),
  },
  (t) => [index("sign_in_links_user_idx").on(t.userId)],
);

/** A request, concern or compliment sent from the provider portal. Never patient information. */
export const providerRequests = sqliteTable(
  "provider_requests",
  {
    id: id(),
    orgId: orgId(),
    providerId: text("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["extra_coverage", "off", "schedule_change", "scribe_change", "training", "other", "concern", "compliment"] }).notNull(),
    fromDate: text("from_date"),
    toDate: text("to_date"),
    details: text("details"),
    scribeId: text("scribe_id").references(() => scribes.id, { onDelete: "set null" }),
    status: text("status", { enum: ["received", "in_progress", "done", "declined"] }).notNull().default("received"),
    /** What the sender sees from us. */
    reply: text("reply"),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    concernId: text("concern_id").references(() => clientConcerns.id, { onDelete: "set null" }),
    kudosId: text("kudos_id").references(() => kudos.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    updatedAt: text("updated_at"),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("provider_requests_provider_idx").on(t.orgId, t.providerId, t.createdAt)],
);

/**
 * Roles as org data (readiness WS2, docs/adr/0065). No rows = the three built-in manager roles with
 * Roster's default grants (access.ts). A row with `builtin` overrides that role's name, description
 * and permissions; rows without it are custom roles. Permissions is a JSON array of Permission.
 */
export const orgRoles = sqliteTable(
  "org_roles",
  {
    id: id(),
    orgId: orgId(),
    builtin: text("builtin", { enum: ["account_manager", "senior_chief", "chief_scribe"] }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    permissions: text("permissions", { mode: "json" }).$type<string[]>().notNull().default([]),
    reach: text("reach", { enum: ["all", "assigned"] }).notNull().default("assigned"),
    updatedBy: text("updated_by").references((): AnySQLiteColumn => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index("org_roles_org_idx").on(t.orgId), uniqueIndex("org_roles_builtin_uq").on(t.orgId, t.builtin)],
);

/**
 * Shift rules (readiness WS5, docs/adr/0064): what a person needs before working a Shift, kept in
 * versions per org (at most one draft, one published, the rest retired). No rows = Roster's
 * defaults (DEFAULT_SHIFT_RULES), so nothing changes until someone publishes their own.
 */
export const shiftRuleVersions = sqliteTable(
  "shift_rule_versions",
  {
    id: id(),
    orgId: orgId(),
    number: integer("number").notNull(),
    status: text("status", { enum: ["draft", "published", "retired"] }).notNull(),
    rules: text("rules", { mode: "json" }).$type<Record<string, unknown>[]>().notNull(),
    publishedAt: text("published_at"),
    publishedBy: text("published_by").references(() => users.id, { onDelete: "set null" }),
    publishedByName: text("published_by_name"),
    createdAt: createdAt(),
    updatedAt: text("updated_at"),
  },
  (t) => [uniqueIndex("shift_rule_version_uq").on(t.orgId, t.number), index("shift_rule_versions_org_idx").on(t.orgId, t.status)],
);

// ---- Owner console (multi-company M5, docs/adr/0071) ---------------------------------------------

/** Roster staff signed in to the owner console. Separate from `sessions`: staff are not any company's user. */
export const staffSessions = sqliteTable("staff_sessions", {
  /** SHA-256 of the session token. */
  id: id(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: createdAt(),
});

/** What Roster staff did in the owner console. */
export const ownerLog = sqliteTable(
  "owner_log",
  {
    id: id(),
    staffEmail: text("staff_email").notNull(),
    staffName: text("staff_name").notNull(),
    /** Stable key, e.g. "company.suspend". */
    action: text("action").notNull(),
    orgId: text("org_id").references(() => orgs.id, { onDelete: "set null" }),
    summary: text("summary").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("owner_log_created_idx").on(t.createdAt), index("owner_log_org_idx").on(t.orgId, t.createdAt)],
);

/** A company lets Roster support look (read only) until `endsAt`, or until a manager ends it. */
export const supportGrants = sqliteTable(
  "support_grants",
  {
    id: id(),
    orgId: orgId(),
    grantedByUserId: text("granted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    grantedByName: text("granted_by_name").notNull(),
    reason: text("reason"),
    endsAt: text("ends_at").notNull(),
    endedAt: text("ended_at"),
    endedByName: text("ended_by_name"),
    createdAt: createdAt(),
  },
  (t) => [index("support_grants_org_idx").on(t.orgId, t.createdAt)],
);

/** A staff member looking at a company under a grant. Stops working the moment the grant ends. */
export const supportSessions = sqliteTable(
  "support_sessions",
  {
    /** SHA-256 of the session token. */
    id: id(),
    orgId: orgId(),
    grantId: text("grant_id").notNull().references(() => supportGrants.id, { onDelete: "cascade" }),
    staffEmail: text("staff_email").notNull(),
    staffName: text("staff_name").notNull(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("support_sessions_grant_idx").on(t.grantId)],
);

/** Everything support opened under a grant, one row per address and person, shown to the company. */
export const supportViews = sqliteTable(
  "support_views",
  {
    id: id(),
    orgId: orgId(),
    grantId: text("grant_id").notNull().references(() => supportGrants.id, { onDelete: "cascade" }),
    staffEmail: text("staff_email").notNull(),
    staffName: text("staff_name").notNull(),
    path: text("path").notNull(),
    views: integer("views").notNull().default(1),
    firstAt: text("first_at").notNull(),
    lastAt: text("last_at").notNull(),
  },
  (t) => [uniqueIndex("support_views_uq").on(t.grantId, t.staffEmail, t.path), index("support_views_org_idx").on(t.orgId, t.lastAt)],
);
