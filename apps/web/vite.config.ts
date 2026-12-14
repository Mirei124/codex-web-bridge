import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    manifest: mode !== "reference-demo" && mode !== "visual-pilot",
    outDir: mode === "visual-pilot" ? "dist-visual-pilot" : mode === "reference-demo" ? "dist-reference" : "dist",
    rollupOptions: {
      input:
        mode === "visual-pilot"
          ? { pilot: "visual-pilot.html", pilotWindow: "pilot-window.html" }
          : mode === "reference-demo"
            ? { demo: "demo.html" }
            : { desktop: "desktop.html", dashboard: "dashboard.html" },
    },
  },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "https://bridge.test/" } },
    setupFiles: "./src/test-setup.ts",
  },
}));
