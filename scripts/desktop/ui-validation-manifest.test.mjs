import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopValidationManifest } from "./ui-validation-manifest.mjs";
test("renames the Desktop entry and cyclic references without dropping edges or weakening graph validation", () => {
  const input = {
    "desktop.html": { file: "assets/desktop-abcdefgh.js", isEntry: true, dynamicImports: ["route.tsx"] },
    "route.tsx": {
      file: "assets/route-abcdefgh.js",
      imports: ["desktop.html", "missing.js"],
      css: ["invalid.css"],
      unknown: true,
    },
  };
  const copy = structuredClone(input),
    output = desktopValidationManifest(input);
  assert.deepEqual(input, copy);
  assert.equal(output["desktop.html"], undefined);
  assert.deepEqual(output["dashboard.html"], input["desktop.html"]);
  assert.deepEqual(output["route.tsx"], { ...input["route.tsx"], imports: ["dashboard.html", "missing.js"] });
  assert.throws(() => desktopValidationManifest({ ...input, "dashboard.html": {} }), /identity/);
  assert.throws(() => desktopValidationManifest({}), /identity/);
});
