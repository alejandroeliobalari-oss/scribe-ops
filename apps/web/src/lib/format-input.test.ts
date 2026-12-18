import { describe, expect, it } from "vitest";
import { formatPhone, tidyEmail, tidyName } from "./format-input";

describe("format as you type (FRM18)", () => {
  it("formats US phone numbers", () => {
    expect(formatPhone("555-010-0100")).toBe("(555) 010-0100");
    expect(formatPhone("+1 555 010 0100")).toBe("(555) 010-0100");
    expect(formatPhone("15550100100")).toBe("(555) 010-0100");
  });
  it("leaves other numbers alone", () => {
    expect(formatPhone("555-0100")).toBe("555-0100");
    expect(formatPhone("+44 20 7946 0958")).toBe("+44 20 7946 0958");
    expect(formatPhone("  ")).toBe("");
  });
  it("trims emails", () => {
    expect(tidyEmail(" Sam.Rivera@Example.com ")).toBe("sam.rivera@example.com");
  });
  it("capitalises all-lower and all-upper names only", () => {
    expect(tidyName("sam  rivera")).toBe("Sam Rivera");
    expect(tidyName("JORDAN O'NEIL-PARK")).toBe("Jordan O'Neil-Park");
    expect(tidyName("Ann McAllister")).toBe("Ann McAllister");
  });
});
