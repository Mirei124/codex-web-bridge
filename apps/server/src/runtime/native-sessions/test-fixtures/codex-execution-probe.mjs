import { verifyInteropRounds } from "./interop-rounds.mjs";
import { verifyManagementRounds } from "./management-rounds.mjs";
import { inspectDamagedAttachmentRounds, pngCases, verifyAttachmentRounds } from "./attachment-rounds.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { CodexClient } from "@cwb/codex-client";
import { StdioCodexTransport } from "@cwb/codex-runtime";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../../service.ts";

const [root, executable] = process.argv.slice(2);
const cwd = join(root, "project");
const owned = join(root, "owned");
await Promise.all([mkdir(cwd), mkdir(owned)]);
const store = new RuntimeStorage(join(root, "runtime.sqlite"));
const runtime = new RuntimeService({
  store,
  executable,
  agentDataDirectory: join(owned, "agents"),
  groupCoordinator: false,
});
const requests = [];
let held;
let holdArrived;
const waiting = new Promise((resolve) => (holdArrived = resolve));
const server = createServer(async (request, response) => {
  if (request.url !== "/v1/responses" || request.method !== "POST") {
    response.writeHead(404).end();
    return;
  }
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = JSON.parse(raw);
  const markers = [
    ...JSON.stringify(body.input).matchAll(/NS06_(?:WORKBENCH|CLI|HOLD)|NS10_SKILL|NS16_[A-Z_]+|NS18_[A-Z_]+/g),
  ].map(([text]) => text);
  requests.push({ markers, body, authorized: request.headers.authorization === "Bearer synthetic-ns06" });
  const last = markers.at(-1);
  if (last === "NS06_HOLD") {
    held = response;
    holdArrived();
    return;
  }
  const id = `fixture-${requests.length}`;
  const events = [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      item: {
        type: "message",
        role: "assistant",
        id: `answer-${id}`,
        content: [{ type: "output_text", text: `Reply ${last}` }],
      },
    },
    { type: "response.completed", response: { id, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } } },
  ];
  response
    .writeHead(200, { "content-type": "text/event-stream" })
    .end(events.map((value) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`).join(""));
});
let transport;
try {
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const defaultSource = (await runtime.nativeHistory.executionEnvironment("codex", true)).source;
  process.env.CODEX_SQLITE_HOME = process.env.CODEX_HOME;
  assert.deepEqual((await runtime.nativeHistory.executionEnvironment("codex", false)).source, defaultSource);
  const alias = join(root, "managed-alias");
  const managed = join(owned, "codex-homes");
  await mkdir(managed, { recursive: true });
  await symlink(managed, alias);
  process.env.CODEX_SQLITE_HOME = join(alias, "absent");
  await assert.rejects(runtime.nativeHistory.executionEnvironment("codex", true), /托管 Agent 目录/);
  const configPath = join(process.env.CODEX_HOME, "config.toml");
  await writeFile(configPath, `sqlite_home = ${JSON.stringify(join(alias, "absent"))}\n`);
  delete process.env.CODEX_SQLITE_HOME;
  await assert.rejects(runtime.nativeHistory.executionEnvironment("codex", true), /托管 Agent 目录/);
  await symlink(managed, join(homedir(), "managed-alias"));
  await writeFile(configPath, 'sqlite_home = "~/managed-alias/absent"\n');
  await assert.rejects(runtime.nativeHistory.executionEnvironment("codex", true), /托管 Agent 目录/);
  const index = join(homedir(), "private-index");
  await mkdir(index);
  process.env.CODEX_SQLITE_HOME = process.env.CODEX_HOME;
  const configuration = `sqlite_home = "~/private-index"
model = "native-fixture"
model_provider = "fixture"
approval_policy = "never"
sandbox_mode = "read-only"
check_for_update_on_startup = false
[features]
daemon_auto_start = false
[analytics]
enabled = false
[model_providers.fixture]
name = "isolated NS06"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
experimental_bearer_token = "synthetic-ns06"
request_max_retries = 0
stream_max_retries = 0
`;
  await writeFile(configPath, configuration);
  const environment = await runtime.nativeHistory.executionEnvironment("codex", true);
  assert.equal(environment.env.CWB_SYNTHETIC_PRIVATE, undefined);
  assert.deepEqual((await runtime.nativeHistory.executionEnvironment("codex", false)).source, environment.source);
  assert.notDeepEqual(environment.source, defaultSource);
  assert.equal(environment.env.CODEX_SQLITE_HOME, index);
  assert(!JSON.stringify(environment.source).includes(index));
  if (process.env.CWB_NATIVE_DAMAGED_IMAGE_PROBE === "1") {
    await inspectDamagedAttachmentRounds(runtime, cwd, "codex", requests);
    const file = join(cwd, "original image.png");
    const original = pngCases().valid;
    await writeFile(file, original);
    const terminal = promisify(execFile)(
      executable,
      ["--no-daemon", "exec", "--json", "--skip-git-repo-check", "-i", file, "--", "NS23_TERMINAL_PICTURE"],
      { cwd, env: environment.env, timeout: 10000 },
    );
    terminal.child.stdin.end();
    await terminal;
    // Replace the current file before reading. Only the image stored in the transcript may be returned.
    await writeFile(file, "this content must never be used");
    const found = await runtime.nativeHistory.list({ engine: "codex", cwd, query: "NS23_TERMINAL_PICTURE" });
    const foundEntry = found.entries.find(({ firstPrompt }) => firstPrompt.includes("NS23_TERMINAL_PICTURE"));
    assert(foundEntry);
    const discovery = { source: found.source, nativeId: foundEntry.nativeId, cwd };
    const preview = await runtime.nativeHistory.preview(discovery);
    assert(preview.turns.some(({ items }) => items.some((item) => item.kind === "user" && item.hasImage)));
    assert(!JSON.stringify(preview).includes("embeddedImages"));
    const receipt = await runtime.nativeHistory.associate({ ...discovery, requestId: randomUUID(), projectId: null });
    const linked = { source: found.source, associationId: receipt.associationId };
    const call = async (operation, input) =>
      (
        await runtime.nativeTransport.execute({
          target: runtime.nativeTransport.identity(),
          operation,
          input,
        })
      ).value;
    const history = await call("refreshHistory", linked);
    const version = history.cache.version;
    const manifest = await call("historyImages", { ...linked, version });
    assert.equal(manifest.entries.length, 1);
    const { turn, item } = manifest.entries[0];
    const picture = await call("historyImage", { ...linked, version, turn, item, image: 0 });
    assert.equal(picture.data, original.toString("base64"));
    const recording = (await runtime.nativeHistory.readAssociated(linked)).watchPath;
    assert(recording);
    const transcript = await readFile(recording, "utf8");
    const replacedData = Buffer.concat([original, Buffer.of(32)]).toString("base64");
    assert(transcript.includes(original.toString("base64")));
    await writeFile(recording, transcript.replaceAll(original.toString("base64"), replacedData));
    await assert.rejects(call("historyImage", { ...linked, version, turn, item, image: 0 }), { statusCode: 409 });
    const updated = await call("refreshHistory", linked);
    assert.notEqual(updated.cache.version, version);
    assert.deepEqual(updated.cache.turns, history.cache.turns);
    assert.equal(
      (
        await call("historyImage", {
          ...linked,
          version: updated.cache.version,
          turn,
          item,
          image: 0,
        })
      ).data,
      replacedData,
    );
  } else await verifyNativeExecution({ configPath, configuration, environment, index, managed });
} finally {
  held?.destroy();
  await transport?.stop();
  await runtime.stopOwnedExecutions();
  store.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

async function verifyNativeExecution({ configPath, configuration, environment, index, managed }) {
  await writeFile(join(cwd, "AGENTS.md"), "NS06 original project instruction\n");
  store.createAgent({ id: "ordinary", engine: "codex" });
  store.createConversation({
    id: "ordinary",
    agentId: "ordinary",
    cwd,
    promptSnapshot: { hash: "fixture", text: "NS06 ordinary private prompt" },
  });

  const notices = [];
  const newId = randomUUID();
  const input = { requestId: newId, cwd, projectId: null, input: "NS06_WORKBENCH" };
  const handle = runtime.nativeCodex.start(input, (event) => notices.push(event));
  assert.equal(runtime.nativeCodex.start(input), handle);
  const first = await handle.completion;
  assert.equal(first.state, "completed", JSON.stringify(first));
  assert(first.association);
  assert((await readdir(index)).some((name) => /^state_\d+\.sqlite$/.test(name)));
  assert.deepEqual(
    notices.filter(({ type }) => type === "linked" || type === "started").map(({ type }) => type),
    ["linked", "started"],
  );
  assert(notices.some(({ type, actual }) => type === "settings" && actual.model === "native-fixture"));
  assert(notices.some(({ type, delta }) => type === "output" && delta.includes("Reply")));
  const association = first.association;
  const source = {
    deviceId: association.deviceId,
    engine: association.engine,
    environmentId: association.environmentId,
  };
  let target = { source, associationId: association.id };
  const timed = await runtime.nativeHistory.readAssociated(target);
  const startedRow = (await readFile(timed.watchPath, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find(
      (entry) =>
        entry.type === "event_msg" &&
        entry.payload.type === "task_started" &&
        (entry.payload.turn_id ?? entry.payload.turn_attribution?.turn_id) === timed.controlTurns[0]?.id,
    );
  assert(startedRow);
  assert.deepEqual(
    timed.traceTimes.find(({ turn, startedAt }) => turn === 0 && startedAt),
    { turn: 0, startedAt: new Date(startedRow.timestamp).toISOString() },
  );
  const listed = await runtime.nativeHistory.list({ engine: "codex", cwd });
  assert(!JSON.stringify(listed).includes(index));
  assert(
    listed.entries.some(
      ({ nativeId, associationId }) => nativeId === association.nativeId && associationId === association.id,
    ),
  );

  const cli = promisify(execFile)(
    executable,
    ["exec", "resume", "--skip-git-repo-check", "--json", association.nativeId, "NS06_CLI"],
    { cwd, env: environment.env, timeout: 10000 },
  );
  cli.child.stdin.end();
  const { stdout } = await cli;
  assert(stdout.includes(association.nativeId) && stdout.includes("Reply NS06_CLI"));
  runtime.nativeSessions.remove({ ...target, requestId: "unlink-native", expectedRevision: 0 });
  const reopened = await runtime.nativeHistory.associate({
    source,
    nativeId: association.nativeId,
    cwd,
    requestId: "relink-native",
    projectId: null,
  });
  target = { source, associationId: reopened.associationId };

  transport = new StdioCodexTransport(executable, cwd, undefined, environment.env);
  const client = new CodexClient({ url: "stdio://", transportFactory: () => transport });
  await client.connect();
  assert.equal(
    (await client.request("thread/resume", { threadId: association.nativeId })).thread.id,
    association.nativeId,
  );
  const blocked = await runtime.nativeCodex.continue({ ...target, requestId: randomUUID(), input: "NS06_HOLD" })
    .completion;
  assert.equal(blocked.state, "read-only", JSON.stringify(blocked));
  assert.equal(requests.length, 2);
  await transport.stop();
  transport = undefined;

  const waitingId = randomUUID();
  const holding = runtime.nativeCodex.continue({ ...target, requestId: waitingId, input: "NS06_HOLD" });
  await Promise.race([
    waiting,
    holding.completion.then((result) => {
      throw Error(`Turn did not reach fixture: ${JSON.stringify(result)}`);
    }),
  ]);
  assert.throws(() => runtime.nativeCodex.continue({ ...target, requestId: randomUUID(), input: "another" }), /在途/);
  const removeDuring = { ...target, requestId: "remove-holding", expectedRevision: 0 };
  assert.throws(() => runtime.nativeSessions.remove(removeDuring), /先停止或等待/);
  await holding.cancel();
  assert.equal((await holding.completion).state, "cancelled");
  assert.equal(requests.length, 3);
  const settingsReceipt = await runtime.nativePreferences.updateCodex({
    ...target,
    revision: 0,
    requestId: "change-native-settings",
    change: { approvalPolicy: "on-request", sandbox: "readOnly", effort: "low" },
  });
  assert.equal(settingsReceipt.state, "confirmed", JSON.stringify(settingsReceipt));
  assert.equal(settingsReceipt.actual.effort, "low");
  assert.equal(settingsReceipt.actual.approvalPolicy, "on-request");
  assert.equal(settingsReceipt.actual.sandbox, "readOnly");
  const defaults = await runtime.nativePreferences.refresh(target);
  assert.equal(defaults.session.effort, "low");
  assert.equal(defaults.session.approvalPolicy, "on-request");
  assert.equal(defaults.session.sandbox, "readOnly");
  assert.throws(
    () =>
      runtime.nativePreferences.updateCodex({
        ...target,
        revision: 0,
        requestId: "rejected-dangerous",
        change: { sandbox: "dangerFullAccess" },
      }),
    /单独确认/,
  );
  assert.equal(defaults.defaults.provider, "fixture");
  await writeFile(configPath, configuration.replace(/http:\/\/127\.0\.0\.1:\d+\/v1/, "http://127.0.0.1:9/v1"));
  const configChanged = await runtime.nativeCodex.continue({ ...target, requestId: randomUUID(), input: "NS06_HOLD" })
    .completion;
  assert.equal(configChanged.reason, "configuration", JSON.stringify(configChanged));
  assert.equal(requests.length, 3);
  await writeFile(configPath, configuration);
  assert(requests[1].markers.includes("NS06_WORKBENCH"));
  assert(requests[2].markers.includes("NS06_CLI"));
  for (const { body, authorized } of requests) {
    assert(authorized);
    assert.equal(body.model, "native-fixture");
    const nativeInput = JSON.stringify(body);
    assert(nativeInput.includes("NS06 original project instruction"));
    assert(!nativeInput.includes("NS06 ordinary private prompt"));
    assert(!nativeInput.includes("cwb_internal_"));
  }
  const skillRoot = join(cwd, ".agents", "skills", "status");
  await mkdir(skillRoot, { recursive: true });
  await writeFile(
    join(skillRoot, "SKILL.md"),
    "---\nname: status\ndescription: NS10 isolated fixture.\n---\nNS10_SELECTED_SKILL_BODY",
  );
  const invoke = (requestId, command) => runtime.nativeCommands.execute({ ...target, requestId, revision: 0, command });
  const choices = await runtime.nativeCommands.resolveInput(target, "/status NS10_SKILL");
  assert.equal(choices.kind, "choice");
  const selected = choices.entries.find((choice) => choice.type === "skill");
  assert(selected && runtime.nativeCommands.describe(target).skills.some((skill) => skill.id === selected.skillId));
  const skillCommand = { type: "skill", skillId: selected.skillId, args: "NS10_SKILL" };
  await invoke("chosen-skill", skillCommand);
  await runtime.nativeExecution.drained();
  const skillReceipt = runtime.nativeExecution.lookup("codex", "chosen-skill");
  assert.equal(skillReceipt.state, "completed", JSON.stringify(skillReceipt));
  assert(JSON.stringify(requests.at(-1).body.input).includes("NS10_SELECTED_SKILL_BODY"));
  await rm(join(skillRoot, "SKILL.md"));
  assert.equal((await invoke("chosen-skill", skillCommand)).receipt.state, "completed");
  await assert.rejects(invoke("stale-skill", skillCommand), /失效/);
  const beforeCompact = requests.length;
  const compact = await invoke("explicit-compact", { type: "compact" });
  assert.equal(compact.state, "completed", JSON.stringify(compact));
  assert.deepEqual(await invoke("explicit-compact", { type: "compact" }), compact);
  assert.equal(requests.length, beforeCompact + 1);
  assert(!JSON.stringify(requests.at(-1).body.input).includes("/compact"));
  // NS15 isolated public management capability probe.
  transport = new StdioCodexTransport(executable, cwd, undefined, environment.env);
  const management = new CodexClient({ url: "stdio://", transportFactory: () => transport });
  await management.connect();
  const threadId = association.nativeId;
  await management.request("thread/resume", { threadId });
  await management.request("thread/name/set", { threadId, name: "NS15 synthetic renamed" });
  assert.equal((await management.request("thread/read", { threadId })).thread.name, "NS15 synthetic renamed");
  await management.request("thread/archive", { threadId });
  const archived = await management.request("thread/list", {
    archived: true,
    sourceKinds: ["cli", "vscode", "appServer", "exec"],
  });
  assert(archived.data.some(({ id }) => id === threadId));
  const restoredThread = await management.request("thread/unarchive", { threadId });
  assert.equal(restoredThread.thread.id, threadId);
  const restored = await management.request("thread/list", {
    archived: false,
    sourceKinds: ["cli", "vscode", "appServer", "exec"],
  });
  assert(restored.data.some(({ id }) => id === threadId));
  await transport.stop();
  transport = undefined;
  await verifyManagementRounds(runtime, target, "codex");
  const finalRemove = {
    ...removeDuring,
    expectedRevision: runtime.nativeSessions.read(target.source, target.associationId).revision,
  };
  const removed = runtime.nativeSessions.remove(finalRemove);
  assert.deepEqual(runtime.nativeSessions.remove(finalRemove), removed);
  assert.equal(await readFile(configPath, "utf8"), configuration);
  assert.deepEqual(
    store.agents().map(({ id }) => id),
    ["ordinary"],
  );
  assert.deepEqual(
    store.conversations().map(({ id }) => id),
    ["ordinary"],
  );
  assert.equal(store.executions().length, 0);
  await verifyAttachmentRounds(runtime, cwd, "codex", requests);
  const interopConfig = `model_reasoning_effort = "low"\n${configuration}`;
  await writeFile(configPath, interopConfig);
  await verifyInteropRounds({
    root,
    cwd,
    engine: "codex",
    executable,
    requests,
    async runCLI(prompt, nativeId) {
      const args = nativeId ? ["exec", "resume", nativeId] : ["exec"];
      const child = promisify(execFile)(executable, [...args, "--skip-git-repo-check", "--json", prompt], {
        cwd,
        env: environment.env,
        timeout: 10000,
      });
      child.child.stdin.end();
      return (await child).stdout;
    },
  });
  assert.equal(await readFile(configPath, "utf8"), interopConfig);
  const projectIndex = join(root, "project-index");
  await mkdir(projectIndex);
  await mkdir(join(cwd, ".codex"), { recursive: true });
  const projectConfig = join(cwd, ".codex", "config.toml");
  await writeFile(configPath, `${interopConfig}\n[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`);
  await writeFile(projectConfig, 'sqlite_home = "../../project-index"\n');
  const started = await runtime.nativeCodex.start({
    requestId: "project-first",
    cwd,
    projectId: null,
    input: "NS18_FIRST",
  }).completion;
  assert.equal(started.state, "completed", JSON.stringify(started));
  assert(started.association);
  const { nativeId } = started.association;
  const { deviceId, environmentId } = started.association;
  const projectTarget = { source: { engine: "codex", deviceId, environmentId }, associationId: started.association.id };
  const continued = await runtime.nativeCodex.continue({
    ...projectTarget,
    requestId: "project-second",
    input: "NS18_SECOND",
  }).completion;
  assert.equal(continued.state, "completed", JSON.stringify(continued));
  const third = promisify(execFile)(
    executable,
    ["exec", "resume", "--skip-git-repo-check", "--json", nativeId, "NS18_THIRD"],
    { cwd, env: environment.env, timeout: 10000 },
  );
  third.child.stdin.end();
  assert((await third).stdout.includes("Reply NS18_THIRD"));
  const projectHistory = await runtime.nativeSessionCache.refresh(projectTarget);
  assert.deepEqual(
    projectHistory.cache?.turns.flatMap(({ items }) =>
      items.filter(({ kind }) => kind === "user").map(({ text }) => text),
    ),
    ["NS18_FIRST", "NS18_SECOND", "NS18_THIRD"],
  );
  const globalProject = await runtime.nativeHistory.list({ engine: "codex", query: "NS18_FIRST" });
  const scopedProject = await runtime.nativeHistory.list({ engine: "codex", cwd, query: "NS18_FIRST" });
  for (const page of [globalProject, scopedProject]) {
    assert.deepEqual(page.source, projectTarget.source);
    assert(
      page.entries.some((entry) => entry.nativeId === nativeId && entry.associationId === projectTarget.associationId),
    );
    const preview = await runtime.nativeHistory.preview({ source: page.source, nativeId, cwd });
    assert.equal(preview.turns.length, 3);
  }
  assert((await readdir(projectIndex)).some((name) => /^state_\d+\.sqlite$/.test(name)));
  await runtime.nativeHistory.manage(projectTarget, { type: "rename", title: "NS18 project renamed" }, async () => {});
  assert.equal((await runtime.nativeHistory.readAssociated(projectTarget)).session.title, "NS18 project renamed");

  const otherIndex = join(root, "other-project-index");
  await mkdir(otherIndex);
  await writeFile(projectConfig, `sqlite_home = ${JSON.stringify(otherIndex)}\n`);
  const shifted = await runtime.nativeSessionCache.refresh(projectTarget);
  assert.equal(shifted.state, "source-changed");
  assert.deepEqual(shifted.cache, projectHistory.cache);
  const beforeRejected = requests.length;
  const rejected = await runtime.nativeCodex.continue({
    ...projectTarget,
    requestId: "project-wrong-source",
    input: "NS18_REJECTED",
  }).completion;
  assert.equal(rejected.state, "failed");
  assert.equal(requests.length, beforeRejected);

  runtime.nativeSessions.remove({ ...projectTarget, requestId: "project-unlink", expectedRevision: 0 });
  assert.equal(store.nativeSessions.indexFingerprint(projectTarget.associationId), undefined);
  await assert.rejects(
    runtime.nativeHistory.preview({ source: projectTarget.source, nativeId, cwd }),
    /无法从当前 Codex 索引核实原生会话历史/,
  );

  await writeFile(projectConfig, `sqlite_home = ${JSON.stringify(join(managed, "project-forbidden"))}\n`);
  await assert.rejects(runtime.nativeHistory.executionEnvironment("codex", true, cwd), /托管 Agent 目录/);
  assert(!(await readdir(managed)).includes("project-forbidden"));
  const legacyConfiguration = `${interopConfig}\n[projects.${JSON.stringify(cwd)}]\ntrust_level = "untrusted"\n`;
  await writeFile(configPath, legacyConfiguration);
  const untrusted = await runtime.nativeHistory.executionEnvironment("codex", false, cwd);
  assert.equal(untrusted.indexRoot, index);
  assert.deepEqual(untrusted.source, projectTarget.source);
  assert(!(await readdir(managed)).includes("project-forbidden"));
}
