/**
 * MOT5: when another manager changes a shift, that shift's chip flashes on every open screen and
 * shows their initials for a few seconds. The live event says who changed it (`by`, from the
 * API); changes you made yourself don't flash. Works on anything carrying `data-shift-id`
 * (calendar chips, timeline bars, coverage rows), so pages need no code for it.
 */
const SHOW_MS = 4000;
const timers = new Map<Element, ReturnType<typeof setTimeout>>();

/** Marks the elements for `shiftId`. Returns how many it found. */
export function flashShift(shiftId: string, initials: string, root: ParentNode = document): number {
  const id = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(shiftId) : shiftId.replace(/["\\]/g, "\\$&");
  const els = root.querySelectorAll<HTMLElement>(`[data-shift-id="${id}"]`);
  els.forEach((el) => {
    // Start the animation over if it's already flashing.
    el.removeAttribute("data-live-flash");
    void el.offsetWidth;
    el.setAttribute("data-live-flash", initials);
    clearTimeout(timers.get(el));
    timers.set(
      el,
      setTimeout(() => {
        el.removeAttribute("data-live-flash");
        timers.delete(el);
      }, SHOW_MS),
    );
  });
  return els.length;
}

/** After the refetch has redrawn the page: flash now, or once more shortly if the chip isn't drawn yet. */
export function flashShiftSoon(shiftId: string, initials: string): void {
  requestAnimationFrame(() => {
    if (!flashShift(shiftId, initials)) setTimeout(() => flashShift(shiftId, initials), 300);
  });
}
