/**
 * Owned by workstream: Android and Mac wrappers + widget.
 * The Android app is a thin wrapper that loads the deployed web app (docs/adr/0001).
 * Build-time settings (env vars, read by `cap sync`):
 *   SCRIBE_APP_URL  deployed web app, e.g. https://app.example.com
 *   SCRIBE_API_URL  deployed API (Worker), e.g. https://api.example.com
 *                   (also read by Gradle into BuildConfig for the widget and sign-in)
 */
import type { CapacitorConfig } from "@capacitor/cli";

const appUrl = process.env.SCRIBE_APP_URL ?? "http://10.0.2.2:5173";

const config: CapacitorConfig = {
  appId: "com.scribeops.app",
  appName: "Scribe Ops",
  // Placeholder shown only if the web app can't load; the real UI comes from server.url.
  webDir: "www",
  server: {
    url: appUrl,
    // Plain http is allowed only for the local emulator hosts, in res/xml/network_security_config.xml.
    cleartext: false,
  },
  android: {
    // Navigations to the API host (sign-in exchange, document downloads) stay in the app.
    allowMixedContent: false,
  },
};

export default config;
