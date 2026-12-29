import assert from "node:assert/strict";
import { constants } from "node:fs";
import { access, chmod, readFile, rename, mkdir, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../../service.ts";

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
  assert.equal(older.turns[1].items.filter((item) => item.kind === "tool").length, 1);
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
  assert.deepEqual(await readFile(path), before);
  assert(!runtime.nativeSessions.list().some(({ nativeId }) => nativeId === alias));
  await rename(process.env.CLAUDE_CONFIG_DIR, join(root, "replaced"));
  await mkdir(process.env.CLAUDE_CONFIG_DIR);
  await assert.rejects(api.preview(target), { statusCode: 409 });
} finally {
  await runtime.stopOwnedExecutions();
  store.close();
}
