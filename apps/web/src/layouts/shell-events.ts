/**
 * Ways for any part of the admin app to open the shell's shared overlays without prop drilling:
 * the command bar (optionally in "View as" mode), notification settings, the shortcuts sheet,
 * the manager tour and the "Customize menu" dialog.
 */
export type ShellOverlay = "palette" | "view-as" | "notification-settings" | "shortcuts" | "tour" | "customize-nav" | "account" | "report-problem";

const EVENT = "roster:shell-open";

export function openShell(overlay: ShellOverlay): void {
  window.dispatchEvent(new CustomEvent<ShellOverlay>(EVENT, { detail: overlay }));
}

export function onShellOpen(cb: (overlay: ShellOverlay) => void): () => void {
  const listener = (e: Event) => cb((e as CustomEvent<ShellOverlay>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
