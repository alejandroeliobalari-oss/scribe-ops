/**
 * Pick your company (docs/adr/0067): one Google account belongs to several companies, so after
 * signing in on the shared address the person chooses where to go. Each row hands them to that
 * company's own address. Layout after Runway's "Switch workspace" (Refero): signed-in-as line,
 * then one row per company.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronRight } from "lucide-react";
import type { CompanyChoice } from "@scribe-ops/shared";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, get, post } from "@/lib/api";
import { useDocumentTitle } from "@/lib/use-document-title";
import { Avatar } from "@/layouts/account-menu";

export function PickCompanyPage() {
  useDocumentTitle("Pick your company");
  const list = useQuery({ queryKey: ["pick-company"], queryFn: () => get<{ email: string; companies: CompanyChoice[] }>("/auth/pick"), retry: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = async (slug: string) => {
    setBusy(slug);
    setError(null);
    try {
      const res = await post<{ to: string }>("/auth/pick", { slug });
      window.location.assign(res.to);
    } catch (e) {
      const code = e instanceof ApiError ? (e.body as { error?: string } | null)?.error : null;
      setError(code === "expired" ? "That took too long. Sign in again." : "Couldn't open that company. Sign in again.");
      setBusy(null);
    }
  };

  const expired = list.isError || error;
  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <BrandMark className="flex justify-center text-5xl" />
        <div className="bg-card mt-8 space-y-4 rounded-sheet border p-6">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold">Pick your company</h1>
            {list.data && (
              <p className="text-muted-foreground text-sm">
                Signed in as <span className="text-foreground font-medium break-all">{list.data.email}</span>
              </p>
            )}
          </div>
          {expired ? (
            <div role="alert" className="text-destructive flex gap-stack text-sm">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>{error ?? "That took too long. Sign in again."}</p>
            </div>
          ) : null}
          {list.isPending && <p className="text-muted-foreground text-sm">Finding your companies…</p>}
          {list.data && !error && (
            <ul className="divide-y rounded-control border" aria-label="Your companies">
              {list.data.companies.map((co) => (
                <li key={co.slug}>
                  <button
                    type="button"
                    onClick={() => pick(co.slug)}
                    disabled={!!busy}
                    aria-busy={busy === co.slug || undefined}
                    className="hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-stack px-3 py-2.5 text-left outline-none focus-visible:ring-2 disabled:opacity-60"
                  >
                    {co.logoUrl ? <img src={co.logoUrl} alt="" className="size-8 rounded-control object-contain" /> : <Avatar name={co.name} className="size-8 text-xs" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{co.name}</span>
                      <span className="text-muted-foreground block truncate text-xs">{busy === co.slug ? "Opening…" : co.slug}</span>
                    </span>
                    <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {expired && (
            <Button asChild variant="outline" className="w-full">
              <a href="/login">Back to sign in</a>
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
