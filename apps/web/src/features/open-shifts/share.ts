/** Owned by workstream: Open shifts, requests and WhatsApp. One-tap Announcement hand-off (docs/adr/0002). */
import { whatsAppShareUrl, type ScribeOpsNativeBridge } from "@scribe-ops/shared";

declare global {
  interface Window {
    /** Set by the Android wrapper to open the system share sheet. */
    ScribeOpsNative?: ScribeOpsNativeBridge;
  }
}

/**
 * Hands the Announcement to WhatsApp. Android wrapper: native share sheet.
 * Web and Mac: wa.me opens WhatsApp (app or web) with the text ready to send to the group.
 */
export async function shareAnnouncement(text: string): Promise<"native" | "whatsapp"> {
  const native = window.ScribeOpsNative?.shareText;
  if (native) {
    await native(text);
    return "native";
  }
  window.open(whatsAppShareUrl(text), "_blank", "noopener");
  return "whatsapp";
}
