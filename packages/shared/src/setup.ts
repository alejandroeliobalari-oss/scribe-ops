/**
 * Company sign-up and first-run setup (multi-company M4, docs/adr/0072). The sign-up form's
 * input, and the setup checklist a new company sees on Today until it's finished. A step is done
 * when the company's own data says so (it has sites, it has scribes) or when a manager says so;
 * any step can be skipped and picked up again.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { TimeZone } from "./company-zone";
import { SLUG_MAX } from "./company";
import { cap, type Words } from "./words";
import type { Permission } from "./access";

/** Creating a company from the "Start Roster for your team" page. */
export const SignUpInput = z.object({
  name: patientSafe(z.string().trim().min(1, "Enter your company's name.").max(120)),
  slug: z.string().trim().toLowerCase().min(1, "Choose an address.").max(SLUG_MAX),
  timezone: TimeZone,
});
export type SignUpInput = z.infer<typeof SignUpInput>;

/** GET /auth/signup: where this person is in signing up. */
export interface SignUpState {
  /** The verified Google account, or null when they still have to sign in with Google. */
  who: { email: string; name: string } | null;
  /** That email is already in a company on Roster. An email belongs to one company, so it can't start another. */
  inCompany?: boolean;
  /** The domain company addresses sit under, or null while Roster has one address for everyone. */
  domain: string | null;
  /** On a company's own address: where signing up lives instead. */
  goTo?: string;
}

/** GET /auth/signup/address?slug= */
export interface AddressCheck {
  ok: boolean;
  /** Why not, in words. */
  message?: string;
  /** A free address close to it, when it's taken. */
  suggestion?: string;
}

export const SETUP_STEPS = ["details", "who", "kit", "structure", "sites", "people", "managers", "email"] as const;
export const SetupStepId = z.enum(SETUP_STEPS);
export type SetupStepId = z.infer<typeof SetupStepId>;

export const SetupStepState = z.enum(["todo", "done", "skipped"]);
export type SetupStepState = z.infer<typeof SetupStepState>;

export interface SetupStepInfo {
  title: (w: Words) => string;
  blurb: (w: Words) => string;
  /** The button, and the page it opens. Steps answered in the checklist itself have none. */
  action: ((w: Words) => string) | null;
  to: string | null;
  needs: Permission;
}

export const SETUP_STEP_INFO: Record<SetupStepId, SetupStepInfo> = {
  details: {
    title: () => "Add your logo and check your details",
    blurb: () => "Your logo shows in the menu and on your sign-in page.",
    action: () => "Open company settings",
    to: "/settings?page=company",
    needs: "settings",
  },
  who: {
    title: () => "Who do you schedule staff for?",
    blurb: () => "This sets your starting structure. You can change it later in Settings, under Structure.",
    action: null,
    to: null,
    needs: "structure",
  },
  kit: {
    title: () => "Choose a starter kit",
    blurb: () => "A kit sets the words Roster uses and adds lists for your kind of work. If neither fits, skip this and set your own words in Settings.",
    action: null,
    to: null,
    needs: "settings",
  },
  structure: {
    title: () => "Build your structure",
    blurb: (w) => `Add the groups your people work in, such as each ${w.division.one}.`,
    action: () => "Open structure",
    to: "/settings?page=structure",
    needs: "structure",
  },
  sites: {
    title: (w) => `Add your ${w.place.many}`,
    blurb: () => "Every shift happens somewhere, so the calendar needs at least one.",
    action: (w) => `Add ${w.place.many}`,
    to: "/sites",
    needs: "edit_directory",
  },
  people: {
    title: (w) => `Import your ${w.worker.many}`,
    blurb: () => "Bring people and their credential dates in from a spreadsheet, or add them one at a time.",
    action: () => "Open import",
    to: "/import",
    needs: "edit_directory",
  },
  managers: {
    title: () => "Invite your managers",
    blurb: () => "They sign in with Google and see the groups you give them.",
    action: () => "Open team",
    to: "/settings?page=team",
    needs: "team",
  },
  email: {
    title: () => "Connect email for notices",
    blurb: () => "Roster sends shift reminders and notices from your company's Google account.",
    action: () => "Connect email",
    to: "/settings?page=email",
    needs: "settings",
  },
};

export const setupStepTitle = (id: SetupStepId, w: Words) => cap(SETUP_STEP_INFO[id].title(w));

/** GET /api/setup. null when the company never had setup (it was here before sign-up existed). */
export interface SetupView {
  steps: { id: SetupStepId; state: SetupStepState }[];
  /** Steps done or skipped. */
  done: number;
  total: number;
  finishedAt: string | null;
}

export const SetupStepInput = z.object({ state: SetupStepState });
export const SetupFinishInput = z.object({ finished: z.boolean() });

/** For the owner console (M5): how far a company got. */
export interface SetupProgress {
  done: number;
  total: number;
  /** The next step still to do, in words. */
  next: string | null;
  finishedAt: string | null;
}
