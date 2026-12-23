import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { designSource, scanDesign } from "./design-rules.mjs";

import { designExceptions } from "./design-exceptions.mjs";

const roots = ["apps/web/src", "apps/web/tailwind.css"];
const diffOptions = ["--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];
const git = (cwd, ...args) =>
  execFileSync("git", ["--no-lazy-fetch", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
const names = (output) => output.split("\0").filter(Boolean);
function treeEntries(root, ref) {
  const entries = new Map();
  for (const record of names(git(root, "ls-tree", "-r", "-z", ref, "--", ...roots))) {
    const tab = record.indexOf("\t");
    const [mode, type, oid] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    if (type === "blob" && designSource(path)) entries.set(path, { mode, oid });
  }
  return entries;
}

function indexEntries(root) {
  const entries = new Map();
  for (const record of names(git(root, "ls-files", "--stage", "-z", "--", ...roots))) {
    const tab = record.indexOf("\t");
    const [mode, oid, stage] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    if (!designSource(path)) continue;
    if (stage !== "0") throw Error("Unmerged production source: " + path);
    entries.set(path, { mode, oid });
  }
  return entries;
}

function readBlobs(root, entries) {
  const oids = [...new Set(entries.filter(Boolean).map(({ oid }) => oid))];
  const result = new Map();
  if (!oids.length) return result;
  const output = execFileSync("git", ["--no-lazy-fetch", "cat-file", "--batch"], {
    cwd: root,
    input: oids.join("\n") + "\n",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let cursor = 0;
  for (const oid of oids) {
    const newline = output.indexOf(10, cursor);
    const [actual, type, length] = output.toString("ascii", cursor, newline).split(" ");
    const size = Number(length);
    if (
      actual !== oid ||
      type !== "blob" ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      output[newline + 1 + size] !== 10
    )
      throw Error("Unable to read Git blob " + oid);
    result.set(oid, output.toString("utf8", newline + 1, newline + 1 + size));
    cursor = newline + 2 + size;
  }
  return result;
}

function parseOptions(args) {
  let base;
  let mode = "worktree";
  let help = false;
  let full = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--base") {
      const ref = args[++index];
      if (!ref || ref.startsWith("-") || base !== undefined) throw Error("--base requires one Git commit reference.");
      base = ref;
    } else if (arg === "--staged" || arg === "--committed") {
      if (mode !== "worktree") throw Error("Choose either --staged or --committed.");
      mode = arg.slice(2);
    } else if (arg === "--all") full = true;
    else if (arg === "--help") help = true;
    else throw Error("Unknown option: " + arg);
  }
  return { base: base ?? "HEAD", mode, help, full };
}

function parseHunks(diff) {
  return [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((match) => ({
    oldStart: Number(match[1]),
    oldCount: Number(match[2] ?? 1),
    newStart: Number(match[3]),
    newCount: Number(match[4] ?? 1),
  }));
}

function sourceHunks(before, after) {
  const scratch = mkdtempSync(join(tmpdir(), "cwb-design-diff-"));
  try {
    writeFileSync(join(scratch, "before"), before);
    writeFileSync(join(scratch, "after"), after);
    const result = spawnSync(
      "git",
      ["--no-lazy-fetch", "diff", "--no-index", ...diffOptions, "--unified=0", "--", "before", "after"],
      { cwd: scratch, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    );
    if (result.error || ![0, 1].includes(result.status))
      throw Error("Could not compare source files: " + (result.error?.message ?? result.stderr ?? ""));
    return parseHunks(result.stdout);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function originalLocation(line, hunks) {
  let adjustment = 0;
  for (const hunk of hunks) {
    if (hunk.newCount > 0 && line >= hunk.newStart && line < hunk.newStart + hunk.newCount)
      return { start: hunk.oldStart, count: hunk.oldCount };
    const after = hunk.newCount ? line >= hunk.newStart + hunk.newCount : line > hunk.newStart;
    if (!after) break;
    adjustment += hunk.oldCount - hunk.newCount;
  }
  return { start: line + adjustment, count: 1 };
}

const signature = (issue) => JSON.stringify([issue.rule, issue.value, issue.scope]);

/** Only an equivalent finding on a corresponding unchanged line or in the same edit hunk is grandfathered. */
function addedFindings(previous, current, hunks) {
  const candidates = new Map();
  for (const issue of previous) {
    const key = signature(issue);
    const entries = candidates.get(key) ?? [];
    entries.push(issue);
    candidates.set(key, entries);
  }
  return current.filter((issue) => {
    const { start, count } = originalLocation(issue.line, hunks);
    const matching = candidates.get(signature(issue));
    const index = matching?.findIndex((entry) => entry.line >= start && entry.line < start + count) ?? -1;
    if (index < 0) return true;
    matching.splice(index, 1);
    return false;
  });
}

function readWorktree(root, path) {
  const target = join(root, path);
  let stats;
  try {
    stats = lstatSync(target);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  if (!stats.isFile()) throw Error(`Cannot inspect non-regular production source: ${path}`);
  return readFileSync(target, "utf8");
}

export function checkDesign(cwd, options) {
  const root = git(cwd, "rev-parse", "--show-toplevel").trim();
  const base = git(root, "rev-parse", "--verify", "--end-of-options", options.base + "^{commit}").trim();
  const target = options.mode === "committed" ? git(root, "rev-parse", "--verify", "HEAD^{commit}").trim() : undefined;
  const baseline = treeEntries(root, base);
  const available = target ? treeEntries(root, target) : indexEntries(root);
  if (options.mode === "worktree")
    for (const path of names(git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", ...roots)))
      if (designSource(path)) available.set(path, undefined);
  const paths = [...available.keys()]
    .filter(
      (path) =>
        options.full ||
        options.mode === "worktree" ||
        available.get(path)?.oid !== baseline.get(path)?.oid ||
        available.get(path)?.mode !== baseline.get(path)?.mode,
    )
    .sort();
  const oldBlobs = options.full
    ? new Map()
    : readBlobs(
        root,
        paths.map((path) => baseline.get(path)),
      );
  const newBlobs =
    options.mode === "worktree"
      ? new Map()
      : readBlobs(
          root,
          paths.map((path) => available.get(path)),
        );
  const changed = [];
  const exceptions = [];
  function inspect(path, source, record = false) {
    const remaining = designExceptions.filter((item) => item.path === path);
    return scanDesign(path, source).filter((issue) => {
      const index = remaining.findIndex(
        (item) => item.rule === issue.rule && item.value === issue.value && item.scope === issue.scope,
      );
      if (index === -1) return true;
      const [exception] = remaining.splice(index, 1);
      if (record) exceptions.push({ ...exception, line: issue.line });
      return false;
    });
  }
  const summary = new Map();
  const findings = [];
  for (const path of paths) {
    const next = available.get(path);
    const prior = baseline.get(path);
    if (options.mode !== "worktree" && !next?.mode.startsWith("100"))
      throw Error("Cannot inspect non-regular production source: " + path);
    const source = options.mode === "worktree" ? readWorktree(root, path) : newBlobs.get(next.oid);
    if (source === undefined) continue;
    const oldSource = prior ? oldBlobs.get(prior.oid) : "";
    if (!options.full && prior && source === oldSource) continue;
    const previous = !options.full && prior ? inspect(path, oldSource) : [];
    const current = inspect(path, source, true);
    const hunks =
      !options.full && prior
        ? options.mode === "worktree"
          ? sourceHunks(oldSource, source)
          : parseHunks(git(root, "diff", ...diffOptions, "--unified=0", prior.oid, next.oid))
        : [];
    const additions = !options.full && prior ? addedFindings(previous, current, hunks) : current;
    changed.push({
      path,
      previous: previous.length,
      grandfathered: current.length - additions.length,
      added: additions.length,
    });
    for (const issue of previous) summary.set(issue.rule, (summary.get(issue.rule) ?? 0) + 1);
    for (const issue of additions) findings.push({ path, ...issue });
  }
  return { base, target: target ?? options.mode, changed, findings, summary, exceptions };
}

function main() {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.help) {
      console.log(
        "Usage: pnpm design:check [--base <ref>] [--staged | --committed] [--all]\n--all: inspect every production file against exact documented exceptions.\nDefault: compare the working tree, including untracked production source, with HEAD.\n--staged: read only the Git index. --committed: compare the specified base with HEAD.",
      );
      return;
    }
    const result = checkDesign(process.cwd(), options);
    console.log(`Design baseline: ${result.base}; target: ${result.target}`);
    console.log(
      `${options.full ? "Scanned production files" : "Changed production files"}: ${result.changed.length}; ${options.full ? "findings" : "new findings"}: ${result.findings.length}`,
    );
    for (const [rule, count] of [...result.summary].sort())
      console.log(`  Baseline in changed files [${rule}]: ${count}`);
    for (const change of result.changed)
      console.log(
        `  ${change.path}: baseline ${change.previous}, retained ${change.grandfathered}, new ${change.added}`,
      );
    for (const exception of result.exceptions)
      console.log(
        `  Exception ${exception.path}:${exception.line}: [${exception.rule}] ${exception.value} — ${exception.reason}`,
      );
    for (const finding of result.findings)
      console.error(`${finding.path}:${finding.line}: [${finding.rule}] ${finding.value} (${finding.scope || "file"})`);
    if (result.findings.length) process.exitCode = 1;
  } catch (error) {
    console.error(`Design check could not complete: ${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
