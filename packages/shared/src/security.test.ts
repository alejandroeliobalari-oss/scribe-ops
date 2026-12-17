import { describe, expect, it } from "vitest";
import { DEFAULT_SECURITY_SETTINGS, SecuritySettings, deviceName } from "./security";

describe("deviceName", () => {
  it("names common browsers", () => {
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome on Mac");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone or iPad");
    expect(deviceName(null)).toBe("Unknown device");
  });
});

describe("SecuritySettings", () => {
  it("accepts the defaults and refuses an Activity Log kept under a year", () => {
    expect(SecuritySettings.safeParse(DEFAULT_SECURITY_SETTINGS).success).toBe(true);
    expect(SecuritySettings.safeParse({ ...DEFAULT_SECURITY_SETTINGS, retention: { ...DEFAULT_SECURITY_SETTINGS.retention, activityLog: 30 } }).success).toBe(false);
  });
});
