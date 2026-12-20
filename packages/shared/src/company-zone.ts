/** The company's time zone setting (multi-company M2, docs/adr/0068). */
import { z } from "zod";
import { isTimeZone } from "./time-zone";

/** A company's time zone as the API accepts it: a real IANA zone. */
export const TimeZone = z.string().refine(isTimeZone, "Pick a time zone from the list.");

/** GET/PUT /api/company/time-zone */
export const CompanyTimeZone = z.object({ timezone: TimeZone });
export type CompanyTimeZone = z.infer<typeof CompanyTimeZone>;
