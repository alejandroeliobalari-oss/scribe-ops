import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// The e2e suite runs its own API on another port (e2e/start.sh).
const api = process.env.ROSTER_API_ORIGIN ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // No source maps in the live build: they would publish React Bits Pro source (docs/adr/0053).
  build: { sourcemap: false },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  server: {
    port: Number(process.env.ROSTER_WEB_PORT ?? 5173),
    // Proxy API calls in dev so cookies are same-origin.
    proxy: {
      "/api": api,
      "/auth": api,
      "/live": { target: api.replace(/^http/, "ws"), ws: true },
    },
  },
});
