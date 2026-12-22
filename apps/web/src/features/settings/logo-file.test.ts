import { describe, expect, it } from "vitest";
import { fitLogo } from "./logo-file";

describe("fitLogo", () => {
  it("fits the box by its tighter side and never enlarges", () => {
    expect(fitLogo(2400, 400)).toEqual({ width: 480, height: 80 });
    expect(fitLogo(1000, 1000)).toEqual({ width: 160, height: 160 });
    expect(fitLogo(120, 40)).toEqual({ width: 120, height: 40 });
    expect(fitLogo(10_000, 1)).toEqual({ width: 480, height: 1 });
  });
});
