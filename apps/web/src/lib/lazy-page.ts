import { createElement, lazy, type ComponentType } from "react";

/**
 * A page whose code loads on first visit, like React.lazy, with one difference: once its code is
 * in, it renders straight away instead of suspending. React holds a revealed Suspense boundary
 * back for up to 300 ms (its fallback throttle), so every React.lazy page cost a visible pause on
 * first open even when its file was already downloaded. Calling `preload()` (on hover, on idle,
 * or at start-up for the address being opened) makes the first render instant.
 */
export type LazyPage<P> = ComponentType<P> & { preload: () => Promise<ComponentType<P>> };

export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): LazyPage<P> {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const preload = () =>
    (pending ??= load().then(
      (c) => (loaded = c),
      (e: unknown) => {
        // A failed load (offline, new deploy) is tried again on the next visit.
        pending = undefined;
        throw e;
      },
    ));
  const Lazy = lazy(() => preload().then((c) => ({ default: c })));
  function Page(props: P) {
    return createElement((loaded ?? Lazy) as ComponentType<P>, props);
  }
  return Object.assign(Page, { preload });
}
