import assert from "node:assert/strict";
import { constants } from "node:fs";
import { access, chmod, readFile, rename, mkdir, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../../service.ts";
import { verifyClaudeHistoryKeywords } from "./history-keyword-probe.mjs";

const [root, cwd, other, main, malformed, missingCwd, alias] = process.argv.slice(2);
const store = new RuntimeStorage(join(root, "runtime.sqlite"));
const runtime = new RuntimeService({
  store,
  agentDataDirectory: join(root, "owned", "agents"),
  claudeExecutable: process.execPath,
  executable: process.execPath,
});
try {
  const api = runtime.nativeHistory;
  const entries = await api.list({ engine: "claude", cwd, limit: 1, query: "same" });
  assert.equal(entries.entries.length, 1);
  assert(entries.nextCursor);
  const next = await api.list({ engine: "claude", cwd, limit: 1, query: "same", cursor: entries.nextCursor });
  assert.equal(next.entries.length, 1);
  assert.notEqual(entries.entries[0].nativeId, next.entries[0].nativeId);
  await assert.rejects(api.list({ engine: "claude", cwd, query: "other", cursor: entries.nextCursor }), {
    statusCode: 409,
  });

  const source = entries.source;
  const target = { source, nativeId: main, cwd };
  const path = join(process.env.CLAUDE_CONFIG_DIR, "projects", "fixture", `${main}.jsonl`);
  const before = await readFile(path);
  const recent = await api.preview(target);
  assert.equal(recent.turns.length, 10);
  assert(recent.before);
  const sortedSource = { deviceId: source.deviceId, engine: source.engine, environmentId: source.environmentId };
  const older = await api.preview({ ...target, source: sortedSource, before: recent.before });
  assert.equal(older.turns.length, 2);
  assert.equal(older.before, undefined);
  assert.deepEqual(older.turns[0].items[0], { kind: "user", text: "〔图片〕", hasImage: true });
  assert.equal(older.turns[1].items.at(-1).truncated, true);
  const tools = older.turns[1].items.filter((item) => item.kind === "tool");
  assert.equal(tools.length, 3);
  assert.deepEqual(
    tools.map(({ status }) => status),
    ["returned", "failed", undefined],
  );
  assert(!JSON.stringify(tools).includes("toolu_"));
  assert(!JSON.stringify(older).includes("hidden-tool-argument"));
  assert(!JSON.stringify(older).includes("hidden-tool-output"));
  assert(!JSON.stringify(older).includes("hidden-image-blob"));

  await assert.rejects(api.preview({ ...target, cwd: other }), { statusCode: 404 });
  await assert.rejects(api.preview({ ...target, nativeId: malformed }), { statusCode: 422 });
  await assert.rejects(api.preview({ ...target, nativeId: missingCwd }), { statusCode: 404 });
  await assert.rejects(api.preview({ ...target, file: path }), { statusCode: 400 });
  await chmod(path, 0);
  try {
    if (
      !(await access(path, constants.R_OK).then(
        () => true,
        () => false,
      ))
    )
      await assert.rejects(api.preview(target), { statusCode: 403 });
    assert.equal((await api.list({ engine: "claude", cwd: other })).entries.length, 1);
  } finally {
    await chmod(path, 0o600);
  }

  const symlinkPath = join(process.env.CLAUDE_CONFIG_DIR, "projects", "fixture", `${alias}.jsonl`);
  await symlink(path, symlinkPath);
  try {
    await assert.rejects(api.list({ engine: "claude" }), { statusCode: 403 });
  } finally {
    await unlink(symlinkPath);
  }
  const receipt = await api.associate({ ...target, requestId: "first", projectId: null });
  assert.equal(
    (await api.list({ engine: "claude", cwd })).entries.find(({ nativeId }) => nativeId === main)?.associationId,
    receipt.associationId,
  );
  runtime.createAgent({ id: "managed", engine: "codex" });
  runtime.createConversation({ id: "ordinary", agentId: "managed", cwd });
  store.bindNativeThread("ordinary", main);
  assert.equal((await api.preview(target)).turns.length, 10);
  const cacheTarget = { source, associationId: receipt.associationId };
  const cache = runtime.nativeSessionCache;
  let notify = () => {};
  const openingNotifications = [];
  const opened = cache.open(cacheTarget, (view) => {
    openingNotifications.push(view);
    notify(view);
  });
  const initialized = await opened.ready;
  assert.equal(initialized.state, "ready");
  assert.equal(initialized.watching, "active");
  assert.equal(initialized.cache.turns.length, 12);
  assert.equal(openingNotifications.filter((view) => view.state === "ready" && view.watching === "active").length, 1);
  assert(openingNotifications.some((view) => view.state === "unverified" && view.watching === "unavailable"));
  const timingRequest = {
    operation: "traceTiming",
    target: runtime.nativeTransport.identity(),
    input: { ...cacheTarget, version: initialized.cache.version },
  };
  const times = (await runtime.nativeTransport.execute(timingRequest)).value.entries;
  assert(
    times.some((entry) => entry.turn === 0 && entry.item === 0 && entry.recordedAt === "2026-12-29T00:00:00.000Z"),
  );
  assert(!times.some((entry) => entry.turn === 1 && entry.item === 0));
  const regular = await runtime.nativeTransport.execute({ ...timingRequest, operation: "history", input: cacheTarget });
  assert(!("traceTimes" in regular.value.cache));
  assert.equal(regular.value.cache.version, initialized.cache.version);
  const revised = before.toString("utf8").replaceAll("2026-12-29T00:00:00.000Z", "2026-12-29T00:01:00.000Z");
  const controlBefore = await runtime.nativeExecution.read(cacheTarget);
  await writeFile(path, revised);
  const controlAfter = await runtime.nativeExecution.read(cacheTarget);
  assert.equal(controlBefore.historyVersion, controlAfter.historyVersion);
  assert.equal(controlAfter.history.cache.version, initialized.cache.version);
  assert.equal(controlAfter.history.cache.confirmedAt, initialized.cache.confirmedAt);
  const updated = (await runtime.nativeTransport.execute(timingRequest)).value.entries;
  assert(updated.some((item) => item.recordedAt === "2026-12-29T00:01:00.000Z"));
  const waitForChange = (match) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Expected native history watcher update")), 3000);
      notify = (value) => {
        if (!match(value)) return;
        clearTimeout(timer);
        resolve(value);
      };
    });
  const damaged = waitForChange((value) => value.state === "unavailable");
  await writeFile(path, "{incomplete");
  assert.equal((await damaged).cache.version, initialized.cache.version);
  const missing = waitForChange((value) => value.state === "missing");
  await unlink(path);
  assert.equal((await missing).cache.version, initialized.cache.version);
  const shortened = waitForChange((value) => value.state === "ready" && value.cache.turns.length === 1);
  const firstTurn = before.toString("utf8").split("\n").slice(0, 2).join("\n") + "\n";
  await writeFile(path, firstTurn);
  assert.notEqual((await shortened).cache.version, initialized.cache.version);
  const restored = waitForChange(
    (value) => value.state === "ready" && value.cache.version === initialized.cache.version,
  );
  await writeFile(path, before);
  await restored;
  const replaced = waitForChange((value) => value.state === "missing");
  await rename(dirname(path), join(root, "previous-project-history"));
  await replaced;
  const recovered = waitForChange((value) => value.state === "ready" && value.watching === "active");
  await mkdir(dirname(path));
  await writeFile(path, before);
  await recovered;
  const afterReplacement = waitForChange((value) => value.cache?.turns.length === 1);
  await writeFile(path, firstTurn);
  await afterReplacement;
  const finalRestore = waitForChange((value) => value.cache?.version === initialized.cache.version);
  await writeFile(path, before);
  await finalRestore;
  opened.close();
  assert.deepEqual(await readFile(path), before);
  assert(!runtime.nativeSessions.list().some(({ nativeId }) => nativeId === alias));
  await verifyClaudeHistoryKeywords(runtime, cwd, other);
  await rename(process.env.CLAUDE_CONFIG_DIR, join(root, "replaced"));
  await mkdir(process.env.CLAUDE_CONFIG_DIR);
  await assert.rejects(api.preview(target), { statusCode: 409 });
} finally {
  await runtime.stopOwnedExecutions();
  store.close();
}
