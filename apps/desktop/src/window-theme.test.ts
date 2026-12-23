import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { workbenchStartupBackground } from "./window-theme.js";

it("keeps the native startup background aligned with the light renderer token", () => {
  const tokens = readFileSync(new URL("../../web/src/workbench/tokens.css", import.meta.url), "utf8");
  const lightBackground = tokens.match(/:root\s*\{[^}]*?--background:\s*(#[0-9a-f]{6});/i)?.[1];
  expect(lightBackground).toBe(workbenchStartupBackground);
});
