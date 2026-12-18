import { cn } from "./utils";
import { test, expect } from "vitest";
test("cn keeps Roster tokens apart from colors and merges them with their kind", () => {
  expect(cn("text-title-page text-muted-foreground")).toBe("text-title-page text-muted-foreground");
  expect(cn("text-sm text-title-page")).toBe("text-title-page");
  expect(cn("gap-stack gap-stack")).toBe("gap-stack");
  expect(cn("z-sticky z-dialog")).toBe("z-dialog");
  expect(cn("text-brand text-foreground")).toBe("text-foreground");
  expect(cn("rounded-control rounded-card")).toBe("rounded-card");
});
