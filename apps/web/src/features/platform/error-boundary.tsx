/**
 * A friendly crash screen (PUB4): a page that throws shows "Something broke" with Reload and a
 * way to report it, instead of a blank page. When the crash is a page file that no longer exists
 * because Roster was updated mid-visit, it says so and Reload fixes it.
 * The shell keys this by address, so moving to another page clears the crash.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Copy, RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A lazy page's file is gone: a new version was published since this tab loaded. */
export const isStaleBuildError = (e: unknown) =>
  e instanceof Error && /dynamically imported module|Importing a module script failed|Failed to fetch dynamically|error loading dynamically/i.test(e.message);

interface State {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<{ children: ReactNode; fullPage?: boolean }, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Roster crashed", error, info.componentStack);
  }

  private details() {
    const e = this.state.error;
    return [`Page: ${window.location.pathname}${window.location.search}`, `Time: ${new Date().toString()}`, `Error: ${e?.name}: ${e?.message}`, `Browser: ${navigator.userAgent}`].join("\n");
  }

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    const stale = isStaleBuildError(error);
    return (
      <div role="alert" className={this.props.fullPage ? "flex min-h-svh items-center justify-center p-6" : "py-12"}>
        <div className="mx-auto flex max-w-sm flex-col items-center gap-stack text-center">
          <span className="bg-muted text-muted-foreground inline-flex size-10 items-center justify-center rounded-pill">
            <TriangleAlert className="size-5" aria-hidden />
          </span>
          <h1 className="text-title-section font-semibold">{stale ? "Roster was updated" : "Something broke on this page"}</h1>
          <p className="text-sm">
            {stale
              ? "A newer version came out while this page was open. Reload to get it; nothing you saved is lost."
              : "Reload to try again. Anything you saved is safe. If it keeps happening, copy the details and send them to whoever runs Roster."}
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-stack">
            <Button onClick={() => window.location.reload()}>
              <RotateCcw /> Reload
            </Button>
            {!stale && (
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(this.details()).then(() => this.setState({ copied: true }));
                }}
              >
                <Copy /> {copied ? "Copied" : "Copy details"}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
