import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../../service.ts";

const turns = ["NS16_CLI_FIRST", "NS16_APP_SECOND", "NS16_CLI_THIRD", "NS16_APP_FOURTH"];

export async function verifyInteropRounds({ root, cwd, engine, executable, runCLI, requests }) {
  const file = `${root}/ns16.sqlite`;
  let store;
  let runtime;
  const launch = () => {
    store = new RuntimeStorage(file);
    runtime = new RuntimeService({
      store,
      executable,
      claudeExecutable: executable,
      agentDataDirectory: `${root}/owned/interop`,
      groupCoordinator: false,
    });
  };
  const shutdown = async () => {
    await runtime.stopOwnedExecutions();
    store.close();
  };
  const run = async (operation, input) =>
    (await runtime.nativeTransport.execute({ target: runtime.nativeTransport.identity(), operation, input })).value;
  const cli = async (prompt, existing) => {
    const lines = (await runCLI(prompt, existing))
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map(JSON.parse);
    const event = lines.find((event) => event.type === (engine === "codex" ? "thread.started" : "system"));
    const nativeId = engine === "codex" ? event?.thread_id : event?.session_id;
    assert(nativeId, "real CLI created or resumed an identified session");
    if (engine === "claude") {
      assert.equal(event.permissionMode, "acceptEdits");
      assert.equal(event.cwd, cwd);
    }
    return nativeId;
  };
  launch();
  try {
    const startRequests = requests.length;
    const nativeId = await cli(turns[0]);
    const discovered = await run("discover", { engine, query: turns[0] });
    const row = discovered.entries.find((entry) => entry.nativeId === nativeId);
    assert(row, "the CLI session is discoverable through the product transport");
    assert.equal(row.cwd, cwd);
    const preview = await run("preview", { discoveryId: row.discoveryId });
    assert.equal(preview.session.nativeId, nativeId);
    assert.equal(requests.length, startRequests + 1, "discovery and preview are read-only");
    const importInput = { requestId: randomUUID(), discoveryId: row.discoveryId, projectId: null };
    const linked = await run("associate", importInput);
    assert.deepEqual(await run("associate", importInput), linked);
    const { source } = discovered;
    const target = { source, associationId: linked.associationId };
    const enqueue = (input) => ({ ...target, requestId: randomUUID(), input, acknowledgeRisk: true });
    const receipt = (requestId) => run("executionReceipt", { engine, requestId, association: target });
    const send = async (input) => {
      const notices = [];
      const detach = runtime.nativeExecution.subscribe(target, (event) => notices.push(event));
      try {
        await run("enqueue", input);
        await runtime.nativeExecution.drained();
        const finished = await receipt(input.requestId);
        assert.equal(finished?.state, "completed", JSON.stringify(finished));
        if (engine === "codex") {
          const actual = notices.find(({ type }) => type === "settings")?.actual;
          assert.equal(actual?.approvalPolicy, "never");
          assert.equal(actual?.sandbox, "readOnly");
          assert.equal(actual?.effort, "low");
        } else {
          assert(notices.some(({ type, mode }) => type === "permission" && mode === "acceptEdits"));
        }
        return finished;
      } finally {
        detach();
      }
    };
    const second = enqueue(turns[1]);
    const secondReceipt = await send(second);
    assert.equal((await run("enqueue", second)).state, "completed");
    const instance = runtime.instanceId;
    const originalCache = await run("history", target);
    assert.equal(originalCache.cache?.session.nativeId, nativeId);
    assert.equal(originalCache.cache?.session.cwd, cwd);
    assert.deepEqual(userText(originalCache), turns.slice(0, 2));

    assert.equal(await cli(turns[2], nativeId), nativeId);
    const { watchPath } = await runtime.nativeHistory.readAssociated(target);
    assert(watchPath);
    const backup = join(root, "temporarily-missing-history");
    await rename(watchPath, backup);
    await shutdown();
    launch();
    assert.notEqual(runtime.instanceId, instance);
    assert.equal(runtime.nativeSessions.deviceId, source.deviceId);
    assert.equal(runtime.nativeSessions.read(source, target.associationId).nativeId, nativeId);
    assert.deepEqual(await receipt(second.requestId), secondReceipt);
    assert.equal((await run("enqueue", second)).state, "completed");
    assert.equal(runtime.nativeSessionCache.read(target).cache.version, originalCache.cache.version);
    const firstWatch = await run("open", target);
    const secondWatch = await run("open", target);
    assert.notEqual(firstWatch.state.history.state, "ready");
    assert.deepEqual(firstWatch.state.history.cache, originalCache.cache);
    assert.equal(firstWatch.state.history.watching, "unavailable");
    assert.equal(secondWatch.state.history.state, firstWatch.state.history.state);
    await run("close", { ...target, watchId: firstWatch.watchId });
    await rename(backup, watchPath);
    for (let index = 0; index < 40 && runtime.nativeSessionCache.read(target).state !== "ready"; index++)
      await delay(200);
    const recovered = await run("history", target);
    assert.equal(recovered.state, "ready");
    assert.equal(recovered.watching, "active");
    assert.deepEqual(userText(recovered), turns.slice(0, 3));
    await run("close", { ...target, watchId: secondWatch.watchId });
    const updated = await run("refreshHistory", target);
    assert.deepEqual(userText(updated), turns.slice(0, 3));

    const fourth = enqueue(turns[3]);
    await send(fourth);
    const history = await run("history", target);
    assert.equal(history.cache?.session.nativeId, nativeId);
    assert.equal(history.cache?.session.cwd, cwd);
    assert.deepEqual(userText(history), turns);
    assert.equal(history.cache.turns.length, turns.length);
    assert.deepEqual(store.agents(), []);
    assert.deepEqual(store.conversations(), []);
    assert.deepEqual(store.executions(), []);

    const wire = requests.slice(startRequests).map((entry) => entry.body ?? entry);
    assert.equal(wire.length, turns.length, "exactly one model submission per user turn");
    for (const [index, request] of wire.entries()) {
      const content = JSON.stringify(request);
      for (const previous of turns.slice(0, index + 1)) assert(content.includes(previous), previous);
      assert.match(
        content,
        engine === "codex" ? /NS06 original project instruction/ : /NS07 project native instruction/,
      );
      assert.doesNotMatch(content, /cwb_internal_|mcp__cwb_|Agent 参考背景|NS06 ordinary private prompt/);
      assert.equal(request.model, engine === "codex" ? "native-fixture" : "claude-sonnet-4-6");
      assert.equal(
        engine === "codex" ? request.reasoning?.effort : request.output_config?.effort,
        engine === "codex" ? "low" : "high",
      );
      assert(
        request.tools?.some(({ name }) =>
          engine === "codex" ? /exec_command|shell/.test(name ?? "") : name === "Read",
        ),
      );
    }
  } finally {
    await shutdown();
  }
}

function userText(history) {
  return history.cache?.turns.flatMap(({ items }) =>
    items.filter(({ kind }) => kind === "user").map(({ text }) => text),
  );
}
