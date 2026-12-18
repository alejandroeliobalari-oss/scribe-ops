/**
 * MOT11: marks <html data-scrolled> while the page is scrolled down, so sticky headers
 * (`scroll-line` in index.css) show their hairline only when content passes under them.
 */
export function watchScrollState(): () => void {
  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => document.documentElement.toggleAttribute("data-scrolled", window.scrollY > 2));
  };
  update();
  window.addEventListener("scroll", update, { passive: true });
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("scroll", update);
  };
}
