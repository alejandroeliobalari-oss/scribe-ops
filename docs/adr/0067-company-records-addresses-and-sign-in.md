# Company records, addresses and sign-in

Multi-company M1, 2026-12-20. Ale chose one shared app for every company, each at its own address, with ScribeAmerica as company #1 on the same code (planning thread "Make Roster work for many companies", split `MULTI-COMPANY-BUILD-SPLIT.md`). Migration 0072. M2 (time zone, ADR 0068) and M3 (company wall, ADR 0069) build beside it.

## The company record

`orgs` grows:

| Column | Meaning |
| --- | --- |
| `slug` | The company's address, `<slug>.<ROSTER_DOMAIN>`. Lowercase letters, digits, single dashes, 3–40 characters, not one of `RESERVED_SLUGS` (`packages/shared/src/company.ts`). Unique. The migration gives the first company `scribeamerica`. |
| `status` | `active`, `suspended` or `closed`. Anything but active refuses sign-in (`suspended`) and every signed-in request (`403 company_suspended`). M5 adds the owner-console buttons. |
| `created_by_user_id` | Who started the company (sign-up, M4). |
| `logo_key`, `brand_color` | Optional logo (R2 key in DOCS, served at `/auth/company/logo` on the company's address) and colour. Upload comes with Settings > Company (M6). |
| `sign_in_domains` | Optional sign-in rule: staff (managers and Scribes) must use one of these email domains. Client and Provider logins are exempt; they use their own organisation's email. The migration sets `scribeamerica.com` only if every current ScribeAmerica manager and Scribe already uses it, so nobody who signs in today is locked out. |

`createCompany()` (`apps/api/src/company/service.ts`) is the one way a company comes to exist: sign-up (M4) calls it with the first person at the top built-in role; on a single-address site the first sign-in of `FIRST_ADMIN_EMAIL` calls it too (as a Senior Chief Scribe, as before).

## One email, one company

**Changed 2026-12-22 (Ale's card "Can one person belong to two companies with the same email?": "No, one email per company").** M1 first shipped the other answer: `users` and `scribes` unique per (`org_id`, email), with a "Pick your company" page for an email in several companies. Migration 0077 undoes that.

- `users.email` and `scribes.work_email` are unique across Roster again (`users_email_uq`, `scribes_work_email_uq`). Before it builds the indexes, 0077 counts emails already in two companies (users, Scribes, or a user in one and a Scribe in another) and stops the whole migration if it finds any, so they get sorted out by hand. Live has one company, so it finds none.
- Every "is this email taken" check still asks the company's own records first, then `emailInOtherCompany()` / `emailsInOtherCompanies()` (`apps/api/src/company/email.ts`): team invites, Client and Provider logins, new hire, the directory, profile changes and change requests, imports, Sheets, and the assistant. The refusal says "That email already belongs to another company on Roster. Use a different email." It never names the other company.
- `createCompany()` refuses a first person whose email is already on Roster (`email_taken`). Sign-up (M4) checks the same.
- The trade-off: a Scribe who works for two staffing companies needs a second email for the second one.

## Addresses

`ROSTER_DOMAIN` (a Worker var) turns on multi-company addresses (`apps/api/src/company/address.ts`):

- `<slug>.<domain>`: a company's address. Sign-in there admits only that company's person.
- The bare domain, `www.` and `auth.`: the shared root. Google sign-in finishes here. It has no signed-in pages.
- Unset (today's workers.dev site, staging, local dev): **single-address mode**. One address for everything; the company comes from the session, exactly as before.

Every signed-in request checks that the session's company is the address's company (`checkCompany` in `auth/session.ts`): otherwise `403 wrong_company`. Cookies are per address anyway; this stops a bearer token being replayed on another company's address.

## Google sign-in through one address

Google allows no wildcard redirect addresses, so every Google redirect (`/auth/google/callback`, `/api/email/google/callback`) is registered once, on the root.

- **Starting on a company address** (the usual case): the OAuth `state` is `<slug>.<random>`. Google answers on the root, which sends the answer straight back to `<slug>.<domain>` with the same query; that address holds the state and PKCE verifier cookies, so only it can finish. The session cookie is set there. Settings > Email and Gmail for Task rules work the same way (`bounceToCompany`).
- **Starting on the root**: Roster finds the email's company (there is only one) and a **handoff code** sends the person to that company's address. Pick your company, its `/pick-company` page, `/auth/pick` and the `so_pick` ticket cookie were retired with migration 0077; `auth_handoffs` keeps its `kind` and `identity` columns, and old pick rows expire and are purged.

Handoff codes (`auth_handoffs`, `company/handoff.ts`) are 32 random bytes, stored only as SHA-256, live 60 seconds, work once and only on their company's address. The used mark is set in the same UPDATE that checks it, so two tabs can't both use one code; a try on the wrong address leaves it unused. Spent codes are deleted nightly.

Provider email sign-in links name the company's address and, on a company address, only that company's login is sent a link or can use one.

## In the web app

`GET /auth/company` tells the sign-in page which company the address belongs to: it says "Sign in to <company>", shows the logo, and explains a paused company or an unknown address. `/api/me` carries `company { id, name, slug, logoUrl, brandColor }`: the sidebar shows the logo when there is one (otherwise the Roster wordmark, so ScribeAmerica sees no change) and the account menu says "<role> at <company>".

## Turning it on

1. Buy the domain and add it to Cloudflare; route `*.<domain>/*` and `<domain>/*` to the Worker.
2. Set `ROSTER_DOMAIN`, and `APP_URL`/`API_URL` to `https://<domain>`.
3. In Google Cloud, add `https://<domain>/auth/google/callback` and `https://<domain>/api/email/google/callback` as redirect URIs.
4. ScribeAmerica is then at `https://scribeamerica.<domain>`. Until then nothing changes.

## Later

Sign-up and invite codes (M4), the owner console and suspending companies (M5), Settings > Company with logo upload and sign-in rule editing, per-company messaging numbers and company names in emails (M6). A company's own domain (Cloudflare for SaaS) is phase 2.
