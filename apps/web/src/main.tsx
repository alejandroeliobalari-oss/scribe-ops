import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
// One typeface on every device (TYP1); page titles in the wordmark face (TYP2). The wordmark itself is a drawing (PRF5).
import "@fontsource-variable/inter";
import "@fontsource/space-grotesk/latin-600.css";
import "./index.css";
import { registerServiceWorker } from "./lib/sw-register";
import { localeReady } from "./lib/i18n";
import { applyDensity } from "./lib/density";
import { initTheme } from "./lib/theme";
import { watchScrollState } from "./lib/scroll-state";
import { restoreCache, startPersisting } from "./lib/query-persist";
import { preloadForStart } from "./routes/prefetch";
import type { Me } from "@scribe-ops/shared";

// Light, dark or the system setting, per person (COL1).
initTheme();
// Row density per person (TYP10).
applyDensity();
// Sticky headers show their hairline once the page scrolls (MOT11).
watchScrollState();

// Lists stay in memory for 30 minutes, so going back to one shows it at once and refreshes behind it (PRF2).
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: 30 * 60_000, retry: 1 } } });
// Open with the last saved copy and update when the network answers (PRF3).
restoreCache(queryClient);
startPersisting(queryClient);
// Returning visit: start loading the shell and this page's code now, alongside the sign-in check.
preloadForStart(queryClient.getQueryData<Me>(["me"])?.role, window.location.pathname);

registerServiceWorker();

// Spanish speakers wait for their strings (a few KB, loaded only for them) before the first paint.
void localeReady().then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  ),
);
