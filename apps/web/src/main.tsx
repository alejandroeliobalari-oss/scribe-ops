import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
// One typeface on every device (TYP1); page titles in the wordmark face (TYP2). The wordmark itself is a drawing (PRF5).
import "@fontsource-variable/inter/wght.css";
import "@fontsource/space-grotesk/latin-600.css";
import "./index.css";
import { registerServiceWorker } from "./lib/sw-register";
import { localeReady } from "./lib/i18n";
import { applyDensity } from "./lib/density";

// Follow the system light/dark setting.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches);
applyTheme();
dark.addEventListener("change", applyTheme);
// Row density per person (TYP10).
applyDensity();

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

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
