import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://127.0.0.1:3001" } },
  build: {
    rollupOptions: {
      input: { bridge: "index.html", demo: "demo.html" },
    },
  },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "https://bridge.test/" } },
    setupFiles: "./src/test-setup.ts",
  },
});
