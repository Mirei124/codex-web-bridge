import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readdir, readFile, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { buildDesktopResources } from "./build-resources.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url)),
  hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
test("rejects unreviewed executable inputs before executing them and rolls back private work", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-desktop-reject-"));
  try {
    const fake = join(directory, "fake");
    await writeFile(fake, "#!/bin/sh\ntouch " + join(directory, "EXECUTED") + "\n", { mode: 0o700 });
    await assert.rejects(buildDesktopResources({ server: fake, browser: fake, workParent: directory }), /reviewed/);
    assert.deepEqual(await readdir(directory), ["fake"]);
    await assert.rejects(buildDesktopResources({ server: "relative", browser: fake }), /explicit/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test(
  "fresh private resources are closed, pinned, readable independently of umask and contain no build inputs",
  { skip: !process.env.CWB_TEST_DESKTOP_SERVER || !process.env.CWB_TEST_DESKTOP_BROWSER, timeout: 120000 },
  async () => {
    const oldUmask = process.umask(0o077),
      old = process.env.VITE_PRIVATE_CANARY,
      canary = "CWB_DESKTOP_BUILD_ENV_CANARY_b2f479";
    process.env.VITE_PRIVATE_CANARY = canary;
    let result;
    try {
      result = await buildDesktopResources({
        server: process.env.CWB_TEST_DESKTOP_SERVER,
        browser: process.env.CWB_TEST_DESKTOP_BROWSER,
      });
      const { app, work, report } = result;
      assert.equal(report.appImageCreated, false);
      assert.equal(report.technicalResourcesOnly, true);
      assert.equal(report.uiProvenance.production.input, "desktop-only");
      assert.ok(report.closedInputs.some((value) => value.includes("/ws/")));
      assert.ok(!report.closedInputs.some((value) => /better-sqlite3|claude-agent-sdk|apps\/server\//.test(value)));
      const indexBytes = await readFile(join(app, "cwb-assets.json")),
        index = JSON.parse(indexBytes),
        main = await readFile(join(app, "apps/desktop/dist/main.js"));
      assert.equal(hash(indexBytes), report.assetIndexSha256);
      assert.ok(main.includes(Buffer.from(report.assetIndexSha256)));
      assert.ok(!index.files.some((file) => file.path.endsWith("/main.js")));
      for (const file of index.files) {
        const bytes = await readFile(join(app, file.path));
        assert.equal(hash(bytes), file.sha256);
        assert.equal(bytes.length, file.size);
      }
      const walk = async (directory) => {
        assert.equal((await lstat(directory)).mode & 0o777, 0o755);
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          const file = join(directory, entry.name);
          if (entry.isDirectory()) await walk(file);
          else {
            assert.ok(entry.isFile());
            assert.equal((await lstat(file)).mode & 0o777, directory === join(app, "bin") ? 0o755 : 0o644);
            const bytes = await readFile(file);
            for (const value of [canary, work, root.slice(0, -1)])
              assert.ok(!bytes.includes(Buffer.from(value)), entry.name);
          }
        }
      };
      await walk(app);
      assert.equal(JSON.parse(await readFile(join(app, "package.json"), "utf8")).main, "apps/desktop/dist/main.js");
      const uiNames = await readdir(join(app, "ui"));
      assert.ok(uiNames.includes("desktop.html"));
      assert.ok(!uiNames.includes("dashboard.html"));
      assert.ok(!uiNames.includes(".vite"));
    } finally {
      process.umask(oldUmask);
      if (old === undefined) delete process.env.VITE_PRIVATE_CANARY;
      else process.env.VITE_PRIVATE_CANARY = old;
      if (result) await rm(result.work, { recursive: true, force: true });
    }
  },
);
