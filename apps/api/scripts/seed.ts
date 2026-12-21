/**
 * Prints SQL that fills a local database with fake data (no real people, no patient info).
 * Usage: pnpm db:seed:local. Sign in locally via /auth/dev-login as admin@scribeamerica.com
 * (Senior Chief Scribe) or chief@scribeamerica.com (Chief Scribe for the North division's providers only).
 */
const q = (v: string | number | boolean | null) =>
  v === null ? "NULL" : typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "1" : "0") : `'${String(v).replace(/'/g, "''")}'`;
const insert = (table: string, row: Record<string, string | number | boolean | null>) =>
  `INSERT OR IGNORE INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(q).join(", ")});`;

const org = "org_demo";
const out: string[] = [];
out.push(insert("orgs", { id: org, name: "Demo scribe team" }));
// Company address (docs/adr/0067): org_demo → "org-demo". Written from the id, so a copied seed gets its own.
out.push("UPDATE orgs SET slug = replace(id, '_', '-') WHERE slug IS NULL;");
out.push(insert("users", { id: "usr_admin", org_id: org, email: "admin@scribeamerica.com", name: "Demo Senior Chief", role: "senior_chief" }));
out.push(insert("users", { id: "usr_chief", org_id: org, email: "chief@scribeamerica.com", name: "Demo Chief Scribe", role: "chief_scribe" }));
out.push(insert("divisions", { id: "div_north", org_id: org, name: "North" }));
out.push(insert("divisions", { id: "div_south", org_id: org, name: "South" }));
out.push(insert("manager_divisions", { user_id: "usr_chief", division_id: "div_north" }));

const sites = [
  ["site_north", "North Clinic"],
  ["site_central", "Central Hospital ED"],
  ["site_east", "East Urgent Care"],
] as const;
for (const [id, name] of sites) out.push(insert("sites", { id, org_id: org, name, timezone: "America/New_York" }));
// Directions on shift cards (SCR4, docs/adr/0049): one Site with an address, parking and badge notes.
out.push(`UPDATE sites SET address = '100 N Main St, Miami, FL 33128', parking = 'Garage B, levels 3 and 4', badge = 'Pick up a visitor badge at security' WHERE id = 'site_north';`);
/** Divisions group Providers; Sites are shared (docs/adr/0011). */
const providerDivision: Record<string, string> = { prv_1: "div_north", prv_2: "div_south", prv_3: "div_south", prv_4: "div_north", prv_5: "div_north" };

const providers = [
  ["prv_1", "Dr. Avery Lin", "Family Medicine", "site_north"],
  ["prv_2", "Dr. Jordan Patel", "Emergency Medicine", "site_central"],
  ["prv_3", "Dr. Casey Moreno", "Emergency Medicine", "site_central"],
  ["prv_4", "Dr. Riley Okafor", "Urgent Care", "site_east"],
  ["prv_5", "Dr. Morgan Reyes", "Internal Medicine", "site_north"],
] as const;
for (const [id, name, specialty, site] of providers) {
  out.push(insert("providers", { id, org_id: org, name, specialty, email: `${id}@example.com`, division_id: providerDivision[id] ?? null }));
  out.push(insert("provider_sites", { provider_id: id, site_id: site }));
}

const scribes = ["Sam Rivera", "Taylor Kim", "Jamie Brooks", "Alex Chen", "Drew Nguyen", "Quinn Foster"];
scribes.forEach((name, i) => {
  const id = `scr_${i + 1}`;
  const handle = name.toLowerCase().replace(" ", ".");
  out.push(
    insert("scribes", {
      id, org_id: org, name, work_email: `${handle}@scribeamerica.com`,
      personal_email: `${handle}@example.com`, phone: `555-010${i}`, active: true,
      // Demo the pickup rules: Taylor is still in training, Jamie is on probation.
      ...(i === 1 ? { solo_from: "2099-01-01" } : {}),
      ...(i === 2 ? { on_probation: true } : {}),
    }),
  );
  // Divisions (docs/adr/0023): the first three in North, the rest in South; Quinn works both.
  out.push(insert("scribe_divisions", { scribe_id: id, division_id: i < 3 ? "div_north" : "div_south" }));
  if (i === 5) out.push(insert("scribe_divisions", { scribe_id: id, division_id: "div_north" }));
  out.push(insert("site_trainings", { scribe_id: id, site_id: sites[i % 3]![0] }));
  if (i % 2 === 0) out.push(insert("site_trainings", { scribe_id: id, site_id: sites[(i + 1) % 3]![0] }));
});

out.push(insert("weekly_patterns", {
  id: "pat_1", org_id: org, provider_id: "prv_1", site_id: "site_north", weekdays: "[1,3,5]",
  start_time: "08:00", end_time: "17:00", scribe_id: "scr_1", valid_from: "2027-01-01", valid_until: null,
}));
out.push(insert("weekly_patterns", {
  id: "pat_2", org_id: org, provider_id: "prv_2", site_id: "site_central", weekdays: "[2,4]",
  start_time: "07:00", end_time: "19:00", scribe_id: null, valid_from: "2027-01-01", valid_until: null,
}));
// A monthly clinic: 2nd and last Tuesday at another location. Alex (South) covers this North
// provider, so the North Chief Scribe sees Alex too (docs/adr/0035: scribes are assigned to
// providers across divisions).
out.push(insert("weekly_patterns", {
  id: "pat_3", org_id: org, provider_id: "prv_1", site_id: "site_east", weekdays: "[2]", repeat: "monthly",
  every_weeks: 1, month_weeks: "[2,-1]", start_time: "13:00", end_time: "17:00", scribe_id: "scr_4",
  valid_from: "2027-01-01", valid_until: null,
}));

// A few concrete Shifts so screens have something to show before the generator exists.
// Today's shifts run 13:00 to 22:00 UTC. Seeded late in the UTC day (the e2e suite takes about
// 35 minutes), they would end mid-run and Sam would have no upcoming shift, Pick up no open shift
// and Coverage no gap. So from 21:00 UTC, "today" for these shifts is tomorrow.
const DAY_ZERO = Date.now() + (new Date().getUTCHours() >= 21 ? 86400000 : 0);
const day = (offset: number, hh: string) => {
  const d = new Date(DAY_ZERO + offset * 86400000);
  return `${d.toISOString().slice(0, 10)}T${hh}:00:00.000Z`;
};
[
  ["shf_1", "prv_1", "site_north", "scr_1", 0, "assigned"],
  ["shf_2", "prv_2", "site_central", null, 0, "open"],
  ["shf_3", "prv_3", "site_central", "scr_3", 1, "assigned"],
  ["shf_4", "prv_4", "site_east", null, 2, "open"],
  ["shf_5", "prv_5", "site_north", "scr_5", 3, "assigned"],
  // Already worked, so Sam has shifts to send time card corrections for (docs/adr/0018). The
  // e2e suite corrects three of them (approvals, then time-card on desktop and on phone), so
  // there must be three past shifts whatever the time of day: shf_1 (today) has only started
  // after 13:00 UTC.
  ["shf_6", "prv_1", "site_north", "scr_1", -2, "assigned"],
  ["shf_7", "prv_1", "site_north", "scr_1", -4, "assigned"],
  ["shf_8", "prv_1", "site_north", "scr_1", -6, "assigned"],
].forEach(([id, prv, site, scr, off, status]) =>
  out.push(insert("shifts", {
    id: id as string, org_id: org, provider_id: prv as string, site_id: site as string, scribe_id: scr as string | null,
    starts_at: day(off as number, "13"), ends_at: day(off as number, "22"), status: status as string,
    fill_mode: "request", opened_at: status === "open" ? new Date().toISOString() : null,
  })),
);

// End-of-shift check-out (SCR3, docs/adr/0049): two shifts Drew finished in the last day, one for
// the desktop e2e run and one for the phone run.
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
for (const [id, from, to] of [["shf_9", 14, 9], ["shf_10", 6, 1]] as const) {
  out.push(insert("shifts", { id, org_id: org, provider_id: "prv_2", site_id: "site_central", scribe_id: "scr_5", starts_at: hoursAgo(from), ends_at: hoursAgo(to), status: "assigned", fill_mode: "request" }));
}

console.log(out.join("\n"));
