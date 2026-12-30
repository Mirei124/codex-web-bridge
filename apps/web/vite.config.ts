import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { normalizePath, type Plugin } from "vite";

function excludeVisualPilot(): Plugin {
  const pilotRoot = normalizePath(fileURLToPath(new URL("./reference/visual-pilot/", import.meta.url)));
  return {
    name: "exclude-visual-pilot",
    apply: "build",
    moduleParsed({ id }) {
      if (normalizePath(id).startsWith(pilotRoot)) this.error(`Production build imports the visual pilot: ${id}`);
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "visual-pilot" ? [] : [excludeVisualPilot()])],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    manifest: mode !== "visual-pilot",
    outDir: mode === "visual-pilot" ? "dist-visual-pilot" : "dist",
    rollupOptions: {
      input:
        mode === "visual-pilot"
          ? { pilot: "visual-pilot.html", pilotWindow: "pilot-window.html" }
          : { desktop: "desktop.html", dashboard: "dashboard.html" },
    },
  },
  test: {
    maxWorkers: Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2))),
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "https://bridge.test/" } },
    setupFiles: "./src/test-setup.ts",
  },
}));
