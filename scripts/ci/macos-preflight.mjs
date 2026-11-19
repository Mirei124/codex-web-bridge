import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { mkdir, readFile, writeFile, appendFile, lstat, access, mkdtemp, chmod, rm, realpath } from "node:fs/promises";
import { join, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const root = fileURLToPath(new URL("../..", import.meta.url));
export const expected = Object.freeze({
  platform: "darwin",
  arch: "arm64",
  node: "v24.22.3",
  modules: "137",
  pnpm: "11.3.0",
});
export function assertMacRuntime(value) {
  for (const key of ["platform", "arch", "node", "modules"])
    if (value[key] !== expected[key]) throw Error("macOS preflight requires darwin/arm64, Node24.22.3 and ABI137");
}
export function parseOptions(args) {
  if (
    !["prepare", "install", "checks", "finalize"].includes(args[0]) ||
    args.length !== 3 ||
    args[1] !== "--report-dir" ||
    !isAbsolute(args[2] ?? "") ||
    /[\0\r\n]/.test(args[2])
  )
    throw Error(
      "Usage: node scripts/ci/macos-preflight.mjs prepare|install|checks|finalize --report-dir ABSOLUTE_DIRECTORY",
    );
  return { phase: args[0], directory: resolve(args[2]) };
}
const actual = () => ({
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  modules: process.versions.modules,
});
const boundary = {
  dmg: "not_implemented",
  dmgProduced: false,
  signing: "not_attempted",
  gui: "not_attempted",
  linuxPackagers: "not_run",
};
async function save(directory, report) {
  await writeFile(join(directory, "ci-report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  await chmod(join(directory, "ci-report.json"), 0o600);
}
async function load(directory) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || info.mode & 0o077)
    throw Error("Diagnostics directory is not private");
  const file = join(directory, "ci-report.json"),
    stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw Error("Invalid diagnostics report");
  const report = JSON.parse(await readFile(file, "utf8"));
  if (report.version !== 1 || report.scope !== "macos-arm64-source-preflight" || !Array.isArray(report.checks))
    throw Error("Unexpected diagnostics report");
  return report;
}
export async function runPhase(phase, directory) {
  let report;
  if (phase === "prepare") {
    await mkdir(directory, { mode: 0o700 });
    report = {
      version: 1,
      scope: "macos-arm64-source-preflight",
      status: "running",
      actual: actual(),
      expected,
      revision: /^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? "") ? process.env.GITHUB_SHA : null,
      checks: [],
      boundary,
      testConfiguration: { tmpdir: "/private/tmp", electronBinaryDownload: "skipped; types/main/preload source only" },
      tools: {},
    };
    await writeFile(join(directory, "checks.log"), "Source preflight diagnostics only. No DMG or signing artifact.\n", {
      mode: 0o600,
    });
    await save(directory, report);
  } else report = await load(directory);
  const command = async (name, program, args, timeout = 600000) => {
    console.log("Preflight: " + name);
    const started = Date.now(),
      result = spawnSync(program, args, {
        cwd: root,
        encoding: "utf8",
        timeout,
        maxBuffer: 5_000_000,
        env: process.env,
      });
    const record = {
      name,
      status: result.status,
      signal: result.signal,
      durationMs: Date.now() - started,
      ...(result.error ? { error: result.error.code ?? "spawn_failed" } : {}),
    };
    report.checks.push(record);
    await appendFile(
      join(directory, "checks.log"),
      `\n=== ${name} ===\n` + (result.stdout ?? "") + (result.stderr ?? ""),
      { mode: 0o600 },
    );
    const log = await lstat(join(directory, "checks.log"));
    if (log.size > 10_000_000) throw Error("Diagnostics log exceeds budget");
    if (result.error || result.signal || result.status !== 0) throw Error("Source check failed: " + name);
    await save(directory, report);
    return (result.stdout ?? "").trim();
  };
  try {
    if (phase === "finalize") {
      assertMacRuntime(actual());
      if (report.status !== "failed")
        report.status =
          report.completed === true &&
          report.prepared === true &&
          report.installed === true &&
          report.nativeSqlite?.writeReadReopen === true &&
          report.sdk?.claudeSdkImport === true &&
          report.checks.every((check) => check.status === 0 && !check.signal && !check.error)
            ? "passed"
            : "failed";
    } else {
      assertMacRuntime(actual());
      if (report.status === "failed") throw Error("An earlier source preflight phase failed");
      if (phase === "prepare") {
        const os = await command("macOS version", "/usr/bin/sw_vers", ["-productVersion"], 10000);
        if (!/^15\./.test(os)) throw Error("The macos-15 runner must report macOS15");
        report.osVersion = os;
        report.tools.clang = (
          await command("clang availability/version", "/usr/bin/clang", ["--version"], 10000)
        ).split("\n")[0];
        report.tools.xcodeSelect = await command("Xcode command-line tools", "/usr/bin/xcode-select", ["-p"], 10000);
        for (const tool of ["codesign", "hdiutil"]) {
          await access("/usr/bin/" + tool, constants.X_OK);
          report.tools[tool] = "available; no signing/image creation attempted";
        }
        if (process.env.TMPDIR !== "/private/tmp" || (await realpath("/private/tmp")) !== "/private/tmp")
          throw Error("CI tests require the documented canonical /private/tmp configuration");
        report.prepared = true;
      } else if (phase === "install") {
        if (!report.prepared) throw Error("Platform preflight was not completed");
        await command("Pin pnpm", "npm", ["install", "--global", "--ignore-scripts", "pnpm@11.3.0"], 120000);
        const version = await command("pnpm version", "pnpm", ["--version"], 30000);
        if (version !== expected.pnpm) throw Error("Unexpected pnpm version");
        await command("Frozen dependency installation", "pnpm", ["install", "--frozen-lockfile"], 600000);
        report.installed = true;
      } else {
        if (!report.installed) throw Error("Frozen dependency installation was not completed");
        await command("Workspace source builds", "pnpm", ["build"]);
        await command("Repository formatting", "pnpm", ["format:check"]);
        await command("Workspace type checks", "pnpm", ["typecheck"]);
        const probeDirectory = await mkdtemp("/private/tmp/cwb-native-ci-");
        let database;
        try {
          const require = createRequire(join(root, "package.json")),
            Database = require("better-sqlite3"),
            file = join(probeDirectory, "native.sqlite");
          database = new Database(file);
          await chmod(file, 0o600);
          database.pragma("journal_mode = WAL");
          database.exec("CREATE TABLE probe (value TEXT NOT NULL); INSERT INTO probe VALUES ('native-arm64');");
          const version = database.prepare("SELECT sqlite_version() AS version").get().version;
          database.close();
          database = undefined;
          database = new Database(file);
          if (
            database.prepare("SELECT value FROM probe").get().value !== "native-arm64" ||
            ((await lstat(file)).mode & 0o777) !== 0o600
          )
            throw Error("Native SQLite persistence or private mode probe failed");
          database.close();
          database = undefined;
          report.nativeSqlite = {
            loaded: true,
            nodeAbi: process.versions.modules,
            sqliteVersion: version,
            writeReadReopen: true,
            fileMode: "0600",
          };
        } finally {
          database?.close();
          await rm(probeDirectory, { recursive: true, force: true });
        }
        const sdkRequire = createRequire(join(root, "packages/claude-runtime/package.json")),
          sdk = await import(pathToFileURL(sdkRequire.resolve("@anthropic-ai/claude-agent-sdk")).href);
        if (typeof sdk.query !== "function") throw Error("Claude SDK could not load");
        for (const [path, exported] of [
          ["packages/codex-runtime/dist/index.js", "LocalCodexAdapter"],
          ["packages/claude-runtime/dist/index.js", "LocalClaudeAdapter"],
        ])
          if (typeof (await import(pathToFileURL(join(root, path)).href))[exported] !== "function")
            throw Error("Built engine adapter could not load");
        report.sdk = {
          claudeSdkImport: true,
          codexAdapterImport: true,
          claudeAdapterImport: true,
          modelCalls: 0,
          nativeLogin: "not attempted",
        };
        await save(directory, report);
        await command("CI guard and workflow contract tests", "pnpm", ["test:ci"]);
        await command("Workspace source regression tests", "pnpm", ["-r", "--workspace-concurrency=1", "test"], 900000);
        report.completed = true;
      }
    }
  } catch (error) {
    report.status = "failed";
    report.failure = error instanceof Error ? error.message.slice(0, 1000) : "Preflight failed";
  }
  await save(directory, report);
  const lines = [
    "# macOS arm64 source preflight",
    "",
    `Status: ${report.status}`,
    `Actual: ${report.actual.platform}/${report.actual.arch}, ${report.actual.node}, ABI ${report.actual.modules}`,
    "",
    "This artifact is diagnostics only. No DMG, signing, native GUI or packaged macOS release was produced.",
    "TMPDIR=/private/tmp is an explicit test configuration; it does not verify default macOS temporary paths.",
    "",
    ...report.checks.map((check) => `- ${check.name}: ${check.status === 0 ? "passed" : "failed"}`),
    ...(report.failure ? ["", report.failure] : []),
  ];
  await writeFile(join(directory, "summary.md"), lines.join("\n") + "\n", { mode: 0o600 });
  return report.status === "failed" ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseOptions(process.argv.slice(2));
    process.exitCode = await runPhase(options.phase, options.directory);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Invalid preflight invocation");
    process.exitCode = 1;
  }
}
