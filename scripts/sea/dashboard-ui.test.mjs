import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, chmod, mkdir, rm, symlink, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  dashboardBuildEnvironment,
  dashboardOutputDirectory,
  relativeModuleId,
  normalizedModuleCodeHash,
} from "./dashboard-ui.mjs";
import { runBuild } from "./build-tools.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function fixture(run) {
  const work = await mkdtemp(join(await realpath(tmpdir()), "cwb-ui-test-"));
  await chmod(work, 0o700);
  try {
    await run(work);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
test("isolates Vite/Node environment while forcing production without exposing values", () => {
  const result = dashboardBuildEnvironment({
    PATH: "/tools",
    VITE_PRIVATE_CANARY: "not-for-assets",
    VITE_API_URL: "secret",
    NODE_OPTIONS: "--require private",
    NODE_ENV: "development",
    LD_PRELOAD: "private",
  });
  assert.deepEqual(result, { PATH: "/tools", LC_ALL: "C", LANG: "C", NODE_ENV: "production" });
});
test("uses explicit bounded source identities and rejects outside or unrecognized virtual modules", () => {
  assert.deepEqual(relativeModuleId(root, join(root, "apps/web/src/dashboard/main.tsx")), {
    id: "apps/web/src/dashboard/main.tsx",
    path: join(root, "apps/web/src/dashboard/main.tsx"),
    generated: false,
  });
  const generated = relativeModuleId(root, "\0" + join(root, "node_modules/react/index.js") + "?commonjs-module");
  assert.equal(generated.id, "generated:node_modules/react/index.js?commonjs-module");
  assert.equal(
    relativeModuleId(root, "\0vite/modulepreload-polyfill.js").id,
    "generated:vite/modulepreload-polyfill.js",
  );
  assert.equal(relativeModuleId(root, "\0vite/preload-helper.js").id, "generated:vite/preload-helper.js");
  assert.throws(() => relativeModuleId(root, "/outside/private/source.js"), /outside/);
  assert.throws(() => relativeModuleId(root, "\0unknown-helper"), /Unknown/);
  assert.throws(() => relativeModuleId(root, join(root, "input.js") + "?private=/tmp/private"), /query/);
});
test("normalizes private build/repository paths before hashing compiler module code", () => {
  assert.equal(
    normalizedModuleCodeHash('import "/repo/node_modules/react";const work="/tmp/one";', "/repo", "/tmp/one"),
    normalizedModuleCodeHash('import "/other/node_modules/react";const work="/tmp/two";', "/other", "/tmp/two"),
  );
});
test("never empties existing output and rejects wide or linked build workspaces without chmod", () =>
  fixture(async (work) => {
    assert.equal(await dashboardOutputDirectory(work), join(work, "dashboard-ui"));
    await mkdir(join(work, "dashboard-ui"));
    await assert.rejects(dashboardOutputDirectory(work), /exists/);
    await chmod(work, 0o755);
    await assert.rejects(dashboardOutputDirectory(work), /private/);
    await chmod(work, 0o700);
    await symlink(work, join(work, "alias"));
    await assert.rejects(dashboardOutputDirectory(join(work, "alias")), /private/);
    await assert.rejects(dashboardOutputDirectory("relative"), /absolute/);
  }));
test(
  "fresh production builds bind actual modules and CSS watch inputs to hashes without using dist or environment",
  { timeout: 60_000 },
  () =>
    fixture(async (work) => {
      const before = await readFile(join(root, "apps/web/dist/dashboard.html")).catch((error) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      const script = fileURLToPath(new URL("./dashboard-ui.mjs", import.meta.url));
      const builds = [];
      for (let round = 0; round < 2; round++) {
        const directory = join(work, "build" + round);
        await mkdir(directory, { mode: 0o700 });
        const canary = "DASHBOARD_ENV_CANARY_" + round;
        runBuild(process.execPath, [script, directory], {
          cwd: dirname(work),
          env: dashboardBuildEnvironment({ ...process.env, VITE_PRIVATE_CANARY: canary, NODE_ENV: "development" }),
        });
        const bytes = await readFile(join(directory, "dashboard-provenance.json")),
          record = JSON.parse(bytes);
        assert.ok(!bytes.includes(Buffer.from(root)));
        assert.ok(!bytes.includes(Buffer.from(work)));
        assert.ok(!bytes.includes(Buffer.from(canary)));
        assert.deepEqual(record.production, {
          mode: "production",
          envFiles: false,
          entry: "apps/web/dashboard.html",
          input: "dashboard-only",
        });
        assert.equal(record.tools.vite, "7.3.6");
        assert.ok(record.generatedPackages.some((value) => value.name === "vite"));
        const sources = Object.values(record.sources);
        for (const name of [
          "react",
          "react-dom",
          "tailwindcss",
          "@radix-ui/react-slot",
          "@radix-ui/react-dialog",
          "@radix-ui/react-dropdown-menu",
          "lucide-react",
        ])
          assert.ok(
            sources.some((source) => source.package?.name === name),
            name,
          );
        assert.ok(
          sources.some((source) => source.kind === "generated-module" && source.id === "generated:commonjsHelpers.js"),
        );
        for (const name of ["theme.css", "preflight.css", "utilities.css"])
          assert.ok(
            sources.some((source) => source.kind === "css-watch-input" && source.path.endsWith("/tailwindcss/" + name)),
          );
        assert.ok(sources.every((source) => !source.package?.name.startsWith("@douyinfe/")));
        assert.ok(sources.every((source) => !source.path || !source.path.includes("src/desktop/")));
        assert.ok(sources.every((source) => !source.path || !/reference\/(?:demo|visual-pilot)\//.test(source.path)));
        const names = await readdir(join(directory, "dashboard-ui"));
        assert.ok(!names.includes("desktop.html"));
        assert.ok(!names.includes("demo.html"));
        assert.ok(!names.includes("visual-pilot.html"));
        assert.ok(!names.includes("pilot-window.html"));
        const manifest = JSON.parse(await readFile(join(directory, "dashboard-ui/.vite/manifest.json"), "utf8"));
        assert.ok(Object.values(manifest).some((entry) => entry.dynamicImports?.length));
        assert.ok(
          sources.some((source) => source.id === "generated:vite/preload-helper.js" && source.normalizedCodeSha256),
        );
        const brand = record.assets.find((asset) => asset.kind === "image");
        assert.match(brand?.path ?? "", /^assets\/qitai-[A-Za-z0-9_-]{8}\.png$/);
        assert.ok(brand.size < 32 * 1024);
        assert.equal(
          brand.sha256,
          digest(await readFile(new URL("../../assets/brand/web/qitai.png", import.meta.url))),
        );
        const html = await readFile(join(directory, "dashboard-ui/dashboard.html"), "utf8");
        assert.ok(html.includes("<title>栖台 Qitai</title>"));
        assert.ok(html.includes(`rel="icon" type="image/png" href="/${brand.path}"`));
        for (const asset of record.assets) {
          const actual = await readFile(join(directory, "dashboard-ui", asset.path));
          assert.equal(digest(actual), asset.sha256);
          assert.equal(actual.length, asset.size);
          assert.ok(!actual.includes(Buffer.from(canary)));
          assert.ok(!actual.includes(Buffer.from(work)));
          if (asset.kind === "stylesheet") assert.ok(asset.cssInputs.length >= 4);
        }
        builds.push(record);
      }
      assert.deepEqual(builds[0], builds[1]);
      assert.deepEqual(
        await readFile(join(root, "apps/web/dist/dashboard.html")).catch((error) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        }),
        before,
      );
    }),
);
