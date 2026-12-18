/**
 * Put Roster on your phone (MOB3): step-by-step Add to Home Screen, mainly for iPhone Safari
 * where installing isn't obvious. Android Chrome can install with one tap when it offers to.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, Check, MoreVertical, PlusSquare, Share } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useT } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/use-document-title";

type Platform = "ios" | "android" | "other";

function detect(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac with touch.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}

const installed = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

export function InstallPage() {
  const t = useT();
  useDocumentTitle(t("Put Roster on your phone"));
  const [platform, setPlatform] = useState<Platform>(detect);
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const steps =
    platform === "ios"
      ? [
          { icon: Share, text: t("Open Roster in Safari (not Chrome or another app), then tap the Share button at the bottom of the screen.") },
          { icon: PlusSquare, text: t("Scroll down and tap Add to Home Screen. If you don't see it, tap Edit Actions and add it.") },
          { icon: Check, text: t("Tap Add. Roster now opens from its own icon, full screen, and you stay signed in.") },
        ]
      : [
          { icon: MoreVertical, text: t("Open Roster in Chrome and tap the menu (three dots) at the top right.") },
          { icon: PlusSquare, text: t("Tap Add to Home screen, then Install.") },
          { icon: Check, text: t("Roster now opens from its own icon, like any other app.") },
        ];

  return (
    <div className="space-y-4">
      <Button size="sm" variant="ghost" asChild className="-ml-2">
        <Link to="/me">
          <ArrowLeft /> {t("Back")}
        </Link>
      </Button>
      <PageHeader title={t("Put Roster on your phone")} description={t("Then it's one tap away, and your schedule opens even without signal.")} />
      {installed() ? (
        <Card>
          <CardContent className="flex items-center gap-stack text-sm">
            <Check className="text-success size-4" aria-hidden /> {t("Roster is already on this device.")}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex gap-inner" role="group" aria-label={t("Phone")}>
            {(["ios", "android"] as const).map((p) => (
              <Button key={p} size="sm" variant={platform === p || (p === "android" && platform === "other") ? "default" : "outline"} aria-pressed={platform === p} onClick={() => setPlatform(p)}>
                {p === "ios" ? "iPhone / iPad" : "Android"}
              </Button>
            ))}
          </div>
          {prompt && platform !== "ios" && (
            <Button onClick={() => prompt.prompt().then(() => setPrompt(null))}>{t("Install Roster")}</Button>
          )}
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {steps.map((s, i) => (
                <div key={i} className="flex gap-stack px-4 py-3">
                  <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-pill text-sm font-semibold">{i + 1}</span>
                  <p className="text-sm">
                    <s.icon className="text-muted-foreground mr-1.5 inline size-4 align-text-bottom" aria-hidden />
                    {s.text}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
