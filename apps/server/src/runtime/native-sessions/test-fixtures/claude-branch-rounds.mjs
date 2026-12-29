import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const marker = /NS20_[A-Z_]+/g;
export const branchPrompt = (messages) => {
  const last = messages.at(-1);
  return last?.role === "user" ? JSON.stringify(last.content).match(marker)?.at(-1) : undefined;
};
const marks = (content) => [...new Set(JSON.stringify(content)?.match(marker) ?? [])];

function gate() {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
}

export function branchProvider() {
  const arrivals = new Map();
  const received = new Map();
  const messages = new Map();
  const held = new Map();
  return {
    wait(prompt) {
      if (received.has(prompt)) return Promise.resolve();
      if (!arrivals.has(prompt)) arrivals.set(prompt, gate());
      return arrivals.get(prompt).promise;
    },
    hold(prompt) {
      const response = gate();
      held.set(prompt, response);
      return response.release;
    },
    async reply(prompt, request) {
      received.set(prompt, marks(request.messages));
      messages.set(prompt, request.messages);
      arrivals.get(prompt)?.release();
      await held.get(prompt)?.promise;
      return `ANSWER_${prompt}`;
    },
    received,
    messages,
  };
}

export async function verifyClaudeBranches({ runtime, cwd, cli, sdkRead, provider }) {
  const protocol = async (operation, input) =>
    (await runtime.nativeTransport.execute({ target: runtime.nativeTransport.identity(), operation, input })).value;
  for (const [order, next] of [
    ["APP_FIRST", "CLI"],
    ["APP_FIRST", "APP"],
    ["CLI_FIRST", "CLI"],
    ["CLI_FIRST", "APP"],
  ]) {
    const base = `NS20_${order}_THEN_${next}`;
    const seed = `${base}_SEED`;
    const app = `${base}_BRANCH_APP`;
    const terminal = `${base}_BRANCH_CLI`;
    const follow = `${base}_FOLLOW`;
    const nativeId = await cli(seed);
    const discovered = await protocol("discover", { engine: "claude", query: seed });
    const session = discovered.entries.find((entry) => entry.nativeId === nativeId);
    assert(session, "seed session discoverable");
    const linked = await protocol("associate", {
      requestId: randomUUID(),
      discoveryId: session.discoveryId,
      projectId: null,
    });
    const target = { source: discovered.source, associationId: linked.associationId };
    const { watchPath } = await runtime.nativeHistory.readAssociated(target);
    assert(watchPath);
    const payload = (input) => ({ ...target, input, requestId: randomUUID(), acknowledgeRisk: true });
    const appRequest = payload(app);
    const nextRequest = payload(follow);
    const releaseApp = provider.hold(app);
    const releaseCli = provider.hold(terminal);
    let cliTurn;
    try {
      await protocol("enqueue", appRequest);
      await provider.wait(app);
      await protocol("enqueue", nextRequest);
      cliTurn = cli(terminal, nativeId);
      await Promise.race([
        provider.wait(terminal),
        cliTurn.then(() => assert.fail("CLI returned before reaching the model")),
      ]);
      if (order === "APP_FIRST") {
        releaseApp();
        await until(async () => (await receipt(appRequest.requestId))?.state === "completed");
        releaseCli();
        assert.equal(await cliTurn, nativeId);
      } else {
        releaseCli();
        assert.equal(await cliTurn, nativeId);
        releaseApp();
        await until(async () => (await receipt(appRequest.requestId))?.state === "completed");
      }
      await runtime.nativeExecution.drained();
      const autoSent = provider.received.has(follow);
      assert.deepEqual(provider.received.get(app), [seed, app]);
      const cliWire = provider.received.get(terminal);
      assert(cliWire?.includes(seed) && cliWire.at(-1) === terminal);

      const raw = (await readFile(watchPath, "utf8"))
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line));
      const inputs = raw.filter((entry) => entry.type === "user");
      const rawApp = inputs.find(({ message }) => marks(message).includes(app));
      const rawCli = inputs.find(({ message }) => marks(message).includes(terminal));
      const rawAppAnswer = raw.find((entry) => entry.type === "assistant" && marks(entry.message).includes(app));
      const rawCliAnswer = raw.find((entry) => entry.type === "assistant" && marks(entry.message).includes(terminal));
      assert(rawApp && rawCli && rawAppAnswer && rawCliAnswer);
      const byId = new Map(raw.filter(({ uuid }) => uuid).map((entry) => [entry.uuid, entry]));
      const lineage = (leaf) => {
        const parents = new Map();
        for (let node = leaf; node?.uuid && !parents.has(node.uuid); node = byId.get(node.parentUuid))
          parents.set(node.uuid, node);
        return parents;
      };
      const appLineage = lineage(rawAppAnswer);
      const cliLineage = lineage(rawCliAnswer);
      assert(
        [...appLineage.keys()].some((id) => cliLineage.has(id)),
        "both branches share the original conversation",
      );
      assert(
        !appLineage.has(rawCliAnswer.uuid) && !cliLineage.has(rawAppAnswer.uuid),
        "parallel answers lie on separate branches",
      );

      const sdk = await sdkRead(nativeId);
      const speakerMarks = (entries) =>
        entries.flatMap(({ role, content }) =>
          marks(content).map((entry) => `${role}:${entry.slice(base.length + 1)}`),
        );
      const sdkInputs = sdk.messages.filter(({ type }) => type === "user").flatMap(({ message }) => marks(message));
      const view = await protocol("state", target);
      assert.equal(autoSent, false, `queue does not send before review: ${order} / ${next}`);
      assert(view.pause && view.historyVersion, "queued action is suspended until the current history is reviewed");
      assert.equal(view.history.cache.hasOtherBranches, true);
      const defaultSdkTurns = speakerMarks(
        sdk.defaultMessages.map(({ type, message }) => ({ role: type, content: message.content })),
      );
      const cachedTurns = speakerMarks(
        view.history.cache.turns.flatMap(({ items }) =>
          items.flatMap((item) => (item.kind === "tool" ? [] : [{ role: item.kind, content: item.text }])),
        ),
      );
      assert.deepEqual(cachedTurns, defaultSdkTurns, "cache preserves the SDK history order and speakers");
      const serialized = JSON.stringify(view.history);
      for (const privateValue of [
        watchPath,
        rawApp.uuid,
        rawCli.uuid,
        rawAppAnswer.uuid,
        rawCliAnswer.uuid,
        "branchEvidence",
        "controlTurns",
        "parentUuid",
      ])
        assert(
          !serialized.includes(privateValue),
          "history exposes only a boolean branch hint and SDK display projection",
        );
      const shown = view.history.cache.turns.flatMap(({ items }) =>
        items.filter(({ kind }) => kind === "user").flatMap(({ text }) => marks(text)),
      );
      const { controlTurns } = await runtime.nativeHistory.readAssociated(target);
      const control = controlTurns.map(({ id }) => (id === rawApp.uuid ? app : id === rawCli.uuid ? terminal : seed));
      const displayedReplies = view.history.cache.turns.flatMap(({ items }) =>
        items.filter(({ kind }) => kind === "assistant").map(({ text }) => text),
      );
      const sdkMetadata = {
        fields: Object.keys(sdk.messages.find(({ type }) => type === "user") ?? {}).sort(),
        sessionFields: Object.keys(sdk.sessions.find(({ sessionId }) => sessionId === nativeId) ?? {}).sort(),
      };
      if (next === "CLI") {
        await protocol("cancel", { ...target, requestId: nextRequest.requestId });
        assert.equal(await cli(follow, nativeId), nativeId);
      } else {
        await protocol("confirm", {
          ...target,
          requestId: nextRequest.requestId,
          revision: view.revision,
          historyVersion: view.historyVersion,
          acknowledgeRisk: true,
        });
        await runtime.nativeExecution.drained();
        assert.equal((await receipt(nextRequest.requestId))?.state, "completed");
      }
      const wire = provider.received.get(follow);
      assert(wire?.includes(seed) && wire.includes(follow));
      const reported = (markers) => markers.map((entry) => entry.slice(base.length + 1));
      process.stdout.write(
        JSON.stringify({
          probe: "NS20",
          order,
          next,
          siblings: true,
          sdkMetadata,
          pause: view.pause,
          externalInput: reported(cliWire),
          sdk: reported(sdkInputs),
          sdkTurns: speakerMarks(sdk.messages.map(({ type, message }) => ({ role: type, content: message.content }))),
          sdkDefault: defaultSdkTurns,
          shown: reported(shown),
          control: reported(control),
          model: reported(wire),
          modelTurns: speakerMarks(provider.messages.get(follow)),
          displayedReplies: displayedReplies.flatMap((reply) => reported(marks(reply))),
        }) + "\n",
      );
    } finally {
      releaseApp();
      releaseCli();
      await cliTurn?.catch(() => {});
    }

    async function receipt(requestId) {
      return protocol("executionReceipt", { engine: "claude", requestId, association: target });
    }
  }
}

async function until(predicate) {
  const deadline = Date.now() + 8000;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw Error("NS20 timed out waiting for the native turn");
    await delay(40);
  }
}
