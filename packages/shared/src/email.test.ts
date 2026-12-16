import { describe, expect, it } from "vitest";
import { DEFAULT_SYSTEM_TEMPLATES, EMAIL_TEMPLATE_SYSTEM_KEYS, SAMPLE_VALUES, findPlaceholders, formatShiftDate, formatShiftTimeRange, gmailComposeUrl, renderTemplate } from "./index";

describe("renderTemplate", () => {
  it("fills known placeholders and tolerates spaces", () => {
    const r = renderTemplate("Hi {{ provider.name }}, {{scribe.name}} on {{shift.date}}", {
      "provider.name": "Dr. Lin",
      "scribe.name": "Taylor",
      "shift.date": "Tuesday, Jan 5",
    });
    expect(r.text).toBe("Hi Dr. Lin, Taylor on Tuesday, Jan 5");
    expect(r.missing).toEqual([]);
  });
  it("reports missing and unknown placeholders", () => {
    const r = renderTemplate("{{site.name}} {{shift.place}}", {});
    expect(r.text).toBe(" ");
    expect(r.missing).toEqual(["site.name"]);
    expect(r.unknown).toEqual(["shift.place"]);
  });
  it("finds placeholders in order", () => {
    expect(findPlaceholders("{{b.x}} {{a.y}} {{b.x}}")).toEqual(["b.x", "a.y"]);
  });
  it("every default system template renders fully with sample data", () => {
    for (const key of EMAIL_TEMPLATE_SYSTEM_KEYS) {
      const t = DEFAULT_SYSTEM_TEMPLATES[key];
      const r = renderTemplate(`${t.subject}\n${t.body}`, SAMPLE_VALUES);
      expect(r.missing, key).toEqual([]);
      expect(r.unknown, key).toEqual([]);
    }
  });
});

describe("formatting", () => {
  it("formats shift times in the site's time zone", () => {
    expect(formatShiftTimeRange("2027-01-05T13:00:00Z", "2027-01-05T22:00:00Z", "America/New_York")).toBe("8:00 AM – 5:00 PM");
  });
  it("tolerates times without seconds and never throws on bad input", () => {
    expect(formatShiftTimeRange("2027-01-05T13:00.000Z", "2027-01-05T22:00.000Z", "America/New_York")).toBe("8:00 AM – 5:00 PM");
    expect(formatShiftDate("not a date", "UTC")).toBe("not a date");
  });
  it("builds a Gmail compose link", () => {
    const url = new URL(gmailComposeUrl("a@example.com", "Hi & bye", "Line 1\nLine 2"));
    expect(url.searchParams.get("to")).toBe("a@example.com");
    expect(url.searchParams.get("su")).toBe("Hi & bye");
    expect(url.searchParams.get("body")).toBe("Line 1\nLine 2");
  });
});
