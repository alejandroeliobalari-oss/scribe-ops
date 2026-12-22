# Company settings, messaging numbers and names

Multi-company M6, 2026-12-22 (split in MULTI-COMPANY-BUILD-SPLIT.md). M1 gave each company a record and an address, but its name, logo and sign-in rule couldn't be changed, emails said "Roster", links used one fixed address, and the first company with WhatsApp switched on got everyone's messages. Migration 0078.

## Decision

- **Settings > Company** (settings permission): company name, notice sender name, logo, time zone (M2), sign-in rule, and the company's messaging numbers (read only). `GET/PUT /api/company`, `PUT/DELETE /api/company/logo`, `PUT /api/company/sign-in-rule`. Changes are logged in Activity and sent live as entity `company`, on which every client refetches `/api/me`.
- **One source for who a company is**: `companyIdentity(env, orgId)` (apps/api/src/company/identity.ts) gives its name, address, logo, sender name and sign-in domains, cached 30 seconds. Every email, text and link uses it. `company/identity.test.ts` fails when other code builds a link from `env.APP_URL` or names ScribeAmerica.
- **What says the company and what says Roster**: the email header and footer, texts, invites and report subjects carry the company's name (or logo). "Roster" stays where it means the app itself ("Open in Roster"). In the app, a company without a logo keeps the Roster wordmark.
- **Sender name**: automatic emails can go out under the company's own sender name. The address stays the connected Gmail account's. Empty (the default) sends no From header, so Gmail uses the account's name as before. Emails a person writes themselves keep the account's name.
- **Logo**: resized in the browser to fit 480 x 160 and kept in D1 as a data URL (`company_logos`), like scribe photos, because file storage (R2) isn't switched on for the live site. PNG and JPEG only: every email program shows them and they can't carry a script. It is public at `/auth/company/logo?c=<slug>&v=<version>`, since emails and sign-in pages show it.
- **Sign-in rule** replaces the `ALLOWED_EMAIL_DOMAIN` variable, which only the inbox reader still used; that now reads the company's rule (none = any domain). Saving a rule that would lock out the person saving it is refused; one that locks out others names them and asks first. Client and provider logins stay exempt (docs/adr/0067).
- **Numbers**: `company_numbers` holds a company's own text number and WhatsApp phone number id. No row means it uses Roster's shared number (the Worker secrets). All numbers sit on Roster's own provider accounts, so only Roster staff may assign one (`setCompanyNumbers`, for the owner console); a company that could type in a number could claim someone else's messages.
- **Inbound routing**: a WhatsApp message goes to the company whose number received it. On the shared number it goes to the company with an active scribe who has the sender's phone; an unknown sender is filed only when a single company uses the shared number. If the sender works for two companies there, Roster doesn't guess: each company's senior managers are told a message couldn't be filed, without its text or the other company's name. A YES by text matches the offer sent from the number they answered (`sms_offers.from_number`).

## Consequences

- ScribeAmerica's emails now show "ScribeAmerica" at the top and bottom instead of "Roster", and texts start with it. The migration renames the first company from its placeholder "My scribe team", unless someone already renamed it. Its sender, address and sign-in rule don't change.
- Roster staff assign numbers on the company's page in the owner console (docs/adr/0071): `PUT /api/owner/companies/:id/numbers`. The change is in the staff log and in the company's own Activity Log. The number must already be on Roster's own Twilio, Telnyx or WhatsApp account; Roster doesn't check that.
- A suspended company's WhatsApp messages aren't filed and a YES to its text offers does nothing.
- On a site with one address and one company, pages opened without signing in show that company's logo once it has one.
- Settings fields used to drop the first change made in a card: the unsaved-changes watcher redrew the page before React handled the same event. It now waits for the event to finish.
- Tests: company/company-settings.test.ts (settings, and texts and WhatsApp across two companies), company/identity.test.ts, e2e/tests/company-settings.spec.ts.
