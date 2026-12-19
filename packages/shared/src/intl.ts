/**
 * Date formatters, made once and reused (docs/performance.md). Building an Intl.DateTimeFormat
 * costs far more than using one: a list of a few hundred Shifts used to build thousands, which
 * showed up as the slowest work on a phone and eats into the Worker's CPU limit on the API.
 * Same arguments as `new Intl.DateTimeFormat(locales, options)`.
 */
const cache = new Map<string, Intl.DateTimeFormat>();

export function dateFormat(locales?: string | string[], options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify([locales ?? null, options ?? null]);
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locales, options);
    // A handful of shapes in practice; the bound only guards against something unusual.
    if (cache.size > 500) cache.clear();
    cache.set(key, f);
  }
  return f;
}
