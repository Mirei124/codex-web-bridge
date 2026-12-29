import { branchPrompt, branchProvider, verifyClaudeBranches } from "./claude-branch-rounds.mjs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { verifyInteropRounds } from "./interop-rounds.mjs";
import { verifyManagementRounds } from "./management-rounds.mjs";
import { inspectDamagedAttachmentRounds, verifyAttachmentRounds } from "./attachment-rounds.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../../service.ts";

const [root, executable] = process.argv.slice(2);
const cwd = join(root, "project");
const key = "ns07-isolated-key";
const rotatedKey = "ns09-rotated-isolated-key";
const acceptedKeys = [];
const model = "claude-sonnet-4-6";
const settingsKey = "ns07-key-only-in-native-settings";
const settings = JSON.stringify({ model, permissions: { defaultMode: "acceptEdits" } });
const settingsPath = join(process.env.CLAUDE_CONFIG_DIR, "settings.json");
const skillDir = join(process.env.CLAUDE_CONFIG_DIR, "skills", "status");
await Promise.all([mkdir(join(cwd, ".claude"), { recursive: true }), mkdir(skillDir, { recursive: true })]);
await Promise.all([
  writeFile(settingsPath, settings),
  writeFile(
    join(skillDir, "SKILL.md"),
    "---\nname: status\ndescription: NS10 isolated native Skill.\n---\nNS10_CLAUDE_SELECTED_SKILL_BODY",
  ),
  writeFile(join(process.env.CLAUDE_CONFIG_DIR, "CLAUDE.md"), "NS07 user native instruction"),
  writeFile(join(cwd, "CLAUDE.md"), "NS07 project native instruction"),
]);
const requests = [];
const branches = branchProvider();
let finishStream;
const streaming = new Promise((resolve) => (finishStream = resolve));
let notifyHolding;
const holding = new Promise((resolve) => (notifyHolding = resolve));
const server = createServer(async (request, response) => {
  if (request.method !== "POST" || !request.url?.startsWith("/v1/messages")) {
    response.writeHead(404).end("{}");
    return;
  }
  if (
    request.headers["x-api-key"] !== key &&
    request.headers["x-api-key"] !== rotatedKey &&
    request.headers.authorization !== `Bearer ${settingsKey}`
  ) {
    response
      .writeHead(401, { "content-type": "application/json" })
      .end(
        '{"type":"error","error":{"type":"authentication_error","message":"Isolated fixture credentials required"}}',
      );
    return;
  }
  if (request.url.includes("count_tokens")) {
    response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":5}');
    return;
  }
  let raw = "";
  for await (const part of request) raw += String(part);
  const input = JSON.parse(raw);
  const latest = JSON.stringify(input.messages.at(-1));
  if (latest.includes("NS07_ERROR")) {
    assert.equal(request.headers.authorization, `Bearer ${settingsKey}`);
    response.writeHead(400, { "content-type": "application/json" }).end(
      JSON.stringify({
        type: "error",
        error: { type: "invalid_request_error", message: `Invalid authorization: ${request.headers.authorization}` },
      }),
    );
    return;
  }
  requests.push(input);
  acceptedKeys.push(request.headers["x-api-key"]);
  if (latest.includes("NS07_HOLD")) {
    notifyHolding();
    return;
  }
  const branch = branchPrompt(input.messages);
  const branchAnswer = branch ? await branches.reply(branch, input) : undefined;
  response.writeHead(200, { "content-type": "text/event-stream" });
  const emit = (type, value = {}) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
  emit("message_start", {
    message: {
      id: `msg_ns07_${requests.length}`,
      type: "message",
      role: "assistant",
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 5, output_tokens: 0 },
    },
  });
  emit("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  const text = branchAnswer ?? `ns07-answer-${requests.length}`;
  if (!branch && process.env.CWB_NATIVE_DAMAGED_IMAGE_PROBE !== "1" && requests.length === 1) {
    emit("content_block_delta", { index: 0, delta: { type: "text_delta", text: `${text} ${key.slice(0, 7)}` } });
    await streaming;
    emit("content_block_delta", { index: 0, delta: { type: "text_delta", text: key.slice(7) } });
  } else {
    emit("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
  }
  emit("content_block_stop", { index: 0 });
  emit("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
  emit("message_stop");
  response.end();
});
const store = new RuntimeStorage(join(root, "runtime.sqlite"));
const runtime = new RuntimeService({
  store,
  claudeExecutable: executable,
  agentDataDirectory: join(root, "owned", "agents"),
  groupCoordinator: false,
});
try {
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const origin = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    ANTHROPIC_BASE_URL: origin,
    HTTP_PROXY: origin,
    HTTPS_PROXY: origin,
    ALL_PROXY: origin,
    NO_PROXY: "127.0.0.1",
  });
  if (process.env.CWB_NATIVE_DAMAGED_IMAGE_PROBE === "1") {
    process.env.ANTHROPIC_API_KEY = key;
    await inspectDamagedAttachmentRounds(runtime, cwd, "claude", requests);
    await verifyTerminalDirectory();
  } else if (process.env.CWB_CLAUDE_BRANCH_PROBE === "1") await verifyCompetingSessions();
  else await verifyNativeExecution(origin);
} finally {
  finishStream();
  server.closeAllConnections();
  await runtime.stopOwnedExecutions();
  store.close();
  await new Promise((resolve) => server.close(resolve));
}

async function verifyTerminalDirectory() {
  const nativeId = randomUUID();
  const marker = "NS27_REAL_ORIGINAL_DIRECTORY";
  // CLI stores cwd after the large user content. No hook supplies an earlier cwd.
  const cli = promisify(execFile)(
    executable,
    ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--session-id", nativeId],
    { cwd, timeout: 10000 },
  );
  cli.child.stdin.end(
    JSON.stringify({
      type: "user",
      session_id: nativeId,
      message: { role: "user", content: [{ type: "text", text: marker + " " + "x".repeat(96 * 1024) }] },
      parent_tool_use_id: null,
    }) + "\n",
  );
  const { stdout } = await cli;
  const result = stdout
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse)
    .find(({ type }) => type === "result");
  assert(result && !result.is_error && result.session_id === nativeId);
  const before = requests.length;
  const ordinary = await runtime.nativeHistory.list({ engine: "claude" });
  const original = ordinary.entries.find((entry) => entry.nativeId === nativeId);
  assert.equal(original?.cwd, cwd);
  assert.equal(original.firstPrompt, "");
  const match = await runtime.nativeHistory.list({ engine: "claude", query: marker, cwd });
  assert.equal(match.entries.find((entry) => entry.nativeId === nativeId)?.firstPrompt?.startsWith(marker), true);
  const preview = await runtime.nativeHistory.preview({ source: ordinary.source, nativeId, cwd });
  assert(preview.turns[0].items[0].text.startsWith(marker));
  assert.equal(requests.length, before);
}

async function verifyNativeExecution(origin) {
  const environment = await runtime.nativeHistory.executionEnvironment("claude", false);
  assert.equal(environment.env.CWB_SYNTHETIC_PRIVATE, undefined);
  const unauth = await runtime.nativeClaude.start({ requestId: "no-auth", cwd, projectId: null, input: "NS07_UNAUTH" })
    .completion;
  assert.equal(unauth.state, "failed", JSON.stringify(unauth));
  assert.match(unauth.message, /认证不可用/);
  process.env.ANTHROPIC_API_KEY = key;
  const changes = [];
  const start = { requestId: "launch", cwd, projectId: null, input: "NS07_START" };
  const handle = runtime.nativeClaude.start(start, (event) => {
    changes.push(event);
    if (event.type === "output" && event.delta.includes("ns07-answer-1")) finishStream();
  });
  assert.equal(runtime.nativeClaude.start(start), handle);
  const first = await handle.completion;
  assert.equal(first.state, "completed", JSON.stringify(first));
  assert(first.association);
  assert(changes.some(({ type, mode }) => type === "permission" && mode === "acceptEdits"));
  assert.equal(
    changes
      .filter(({ type }) => type === "output")
      .map(({ delta }) => delta)
      .join(""),
    "ns07-answer-1 [redacted]",
  );
  const { deviceId, environmentId, engine, id: associationId, nativeId } = first.association;
  const target = { source: { deviceId, engine, environmentId }, associationId };
  const continuedEvents = [];
  process.env.ANTHROPIC_API_KEY = rotatedKey;
  const second = await runtime.nativeClaude.continue(
    {
      ...target,
      requestId: "continue",
      input: "NS07_CONTINUE",
      permissionMode: "plan",
      preferences: { effort: "high" },
    },
    (event) => continuedEvents.push(event),
  ).completion;
  assert(continuedEvents.some(({ type, mode }) => type === "permission" && mode === "plan"));
  assert.equal(second.state, "completed", JSON.stringify(second));
  assert.equal(second.native.nativeId, nativeId);
  const cli = await promisify(execFile)(
    executable,
    ["--print", "--output-format", "stream-json", "--verbose", "--resume", nativeId, "NS07_CLI"],
    { cwd, env: process.env, timeout: 10000 },
  );
  assert(cli.stdout.includes(nativeId) && cli.stdout.includes("ns07-answer-3"));
  const cliInit = cli.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((event) => event.type === "system" && event.subtype === "init");
  assert.equal(cliInit.permissionMode, "acceptEdits");
  assert.equal(requests[1].output_config?.effort, "high");
  assert.equal(acceptedKeys[1], rotatedKey);
  const viewSettings = await runtime.nativePreferences.refresh(target);
  assert.equal(viewSettings.defaults.model, model);
  assert.equal(viewSettings.session.model, model);
  process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
  const configChanged = await runtime.nativeClaude.continue({
    ...target,
    requestId: "source-change",
    input: "NS07_HOLD",
  }).completion;
  assert.equal(configChanged.reason, "configuration", JSON.stringify(configChanged));
  assert.equal(requests.length, 3);
  await runtime.nativePreferences.refresh(target);
  process.env.ANTHROPIC_BASE_URL = origin;
  const staleRefresh = await runtime.nativeClaude.continue({
    ...target,
    requestId: "changed-again",
    input: "NS07_HOLD",
  }).completion;
  assert.equal(staleRefresh.reason, "configuration");
  await runtime.nativePreferences.refresh(target);
  const view = await runtime.nativeSessionCache.refresh(target);
  assert.equal(view.state, "ready");
  assert.match(JSON.stringify(view.cache), /NS07_CLI/);
  const after = JSON.stringify(requests[2]);
  for (const word of [
    "NS07_START",
    "NS07_CONTINUE",
    "NS07_CLI",
    "NS07 user native instruction",
    "NS07 project native instruction",
  ])
    assert(after.includes(word), word);
  assert(!/cwb_internal_|mcp__cwb_|Agent 参考背景/.test(after));
  assert.equal(await readFile(settingsPath, "utf8"), settings);
  assert.deepEqual(store.agents(), []);
  assert.deepEqual(store.conversations(), []);
  assert.deepEqual(store.executions(), []);
  let started;
  const activeTurn = new Promise((resolve) => (started = resolve));
  const held = runtime.nativeClaude.continue({ ...target, requestId: "hold", input: "NS07_HOLD" }, (event) => {
    if (event.type === "started") started(event.nativeTurnId);
  });
  await Promise.race([
    holding,
    held.completion.then((value) => {
      throw Error(JSON.stringify(value));
    }),
  ]);
  assert.throws(() => runtime.nativeClaude.continue({ ...target, requestId: "concurrent", input: "another" }));
  const activeTurnId = await activeTurn;
  assert.throws(() =>
    runtime.nativeCodex.respondApproval("hold", { requestId: "synthetic", nativeTurnId: activeTurnId }, "accept"),
  );
  await assert.rejects(runtime.nativeCodex.stop("hold"), /请求不存在/);
  assert.equal(runtime.nativeClaude.hasOwnedAttempts, true);
  await held.cancel();
  assert.equal((await held.completion).state, "cancelled");
  const parsed = await runtime.nativeCommands.resolveInput(target, "/status NS10_CLAUDE_SKILL");
  assert.equal(parsed.kind, "choice", JSON.stringify(parsed));
  const selected = parsed.entries.find(({ type }) => type === "skill");
  assert(selected);
  const command = { type: "skill", skillId: selected.skillId, args: "NS10_CLAUDE_SKILL" };
  await assert.rejects(
    runtime.nativeCommands.execute({
      ...target,
      revision: 0,
      requestId: "unconfirmed-bypass",
      command,
      acknowledgeRisk: true,
      nextTurn: { permissionMode: "bypassPermissions" },
    }),
  );
  const events = [];
  const unsub = runtime.nativeExecution.subscribe(target, (notice) => events.push(notice));
  await runtime.nativeCommands.execute({
    ...target,
    revision: 0,
    requestId: "chosen-claude-skill",
    command,
    acknowledgeRisk: true,
    nextTurn: { preferences: { model: "claude-opus-4-6", effort: "low" }, permissionMode: "plan" },
  });
  await runtime.nativeExecution.drained();
  unsub();
  const skillReceipt = runtime.nativeExecution.lookup("claude", "chosen-claude-skill");
  assert.equal(skillReceipt.state, "completed", JSON.stringify(skillReceipt));
  assert(events.some(({ type, mode }) => type === "permission" && mode === "plan"));
  assert.equal(requests.at(-1).model, "claude-opus-4-6");
  assert.equal(requests.at(-1).output_config?.effort, "low");
  assert(JSON.stringify(requests.at(-1).messages).includes("NS10_CLAUDE_SELECTED_SKILL_BODY"));
  delete process.env.ANTHROPIC_API_KEY;
  await writeFile(settingsPath, JSON.stringify({ model, env: { ANTHROPIC_AUTH_TOKEN: settingsKey } }));
  const errorNotices = [];
  const failure = await runtime.nativeClaude.start(
    { requestId: "provider-error", cwd, projectId: null, input: "NS07_ERROR" },
    (event) => errorNotices.push(event),
  ).completion;
  assert.equal(failure.state, "failed");
  assert(!JSON.stringify([failure, errorNotices]).includes(settingsKey));
  assert(!errorNotices.some(({ type }) => type === "output"));
  assert(failure.association);
  const failedView = await runtime.nativeSessionCache.refresh({
    source: target.source,
    associationId: failure.association.id,
  });
  assert.equal(failedView.state, "ready");
  assert.match(JSON.stringify(failedView.cache), /NS07_ERROR/);
  assert(!JSON.stringify(failedView.cache).includes(settingsKey));
  assert(!(await readFile(join(root, "runtime.sqlite"))).includes(settingsKey));
  const previousProjection = structuredClone(failedView.cache);
  previousProjection.version = "old-projection";
  previousProjection.turns[0].items.push({ kind: "assistant", text: settingsKey });
  assert(store.nativeSessions.saveCache(failure.association.id, previousProjection));
  const refreshed = await runtime.nativeSessionCache.refresh({
    source: target.source,
    associationId: failure.association.id,
  });
  assert.equal(refreshed.state, "ready");
  assert(!JSON.stringify(store.nativeSessions.cache(failure.association.id)).includes(settingsKey));
  assert(!JSON.stringify(refreshed.cache).includes(settingsKey));
  await verifyManagementRounds(runtime, target, "claude");
  await verifyAttachmentRounds(runtime, cwd, "claude", requests);
  process.env.ANTHROPIC_API_KEY = rotatedKey;
  const interopSettings = JSON.stringify({ ...JSON.parse(settings), effortLevel: "high" });
  await writeFile(settingsPath, interopSettings);
  await verifyInteropRounds({
    root,
    cwd,
    engine: "claude",
    executable,
    requests,
    async runCLI(prompt, nativeId) {
      const args = ["--print", "--output-format", "stream-json", "--verbose"];
      if (nativeId) args.push("--resume", nativeId);
      return (await promisify(execFile)(executable, [...args, prompt], { cwd, env: process.env, timeout: 10000 }))
        .stdout;
    },
  });
  assert.equal(await readFile(settingsPath, "utf8"), interopSettings);
}

async function verifyCompetingSessions() {
  process.env.ANTHROPIC_API_KEY = rotatedKey;
  await writeFile(settingsPath, JSON.stringify({ ...JSON.parse(settings), effortLevel: "high" }));
  const sdkWorker = fileURLToPath(
    new URL("../../../../../../packages/claude-runtime/test/fixtures/native-session-worker.mjs", import.meta.url),
  );
  await verifyClaudeBranches({
    runtime,
    cwd,
    provider: branches,
    async cli(prompt, nativeId) {
      const flags = ["--print", "--output-format", "stream-json", "--verbose"];
      if (nativeId) flags.push("--resume", nativeId);
      const { stdout } = await promisify(execFile)(executable, [...flags, prompt], {
        cwd,
        env: process.env,
        timeout: 10000,
      });
      return stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .find((event) => event.type === "system" && event.subtype === "init")?.session_id;
    },
    async sdkRead(nativeId) {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [sdkWorker, "branch-read", executable, cwd, nativeId],
        {
          cwd,
          env: process.env,
          timeout: 10000,
        },
      );
      return JSON.parse(stdout);
    },
  });
}
