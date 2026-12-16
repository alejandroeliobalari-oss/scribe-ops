import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  server: {
    port: 5173,
    // Proxy API calls in dev so cookies are same-origin.
    proxy: {
      "/api": "http://localhost:8787",
      "/auth": "http://localhost:8787",
      "/live": { target: "ws://localhost:8787", ws: true },
    },
  },
});
