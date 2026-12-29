import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { expect, it, vi } from "vitest";
import { RuntimeService } from "../service.js";
import { NativeSessionManagement } from "./management.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns15-management-"));
  const store = new RuntimeStorage(join(root, "workbench.sqlite"));
  const runtime = new RuntimeService({ store, agentDataDirectory: join(root, "owned") });
  const source = {
    engine: "claude" as const,
    environmentId: "a".repeat(64),
    deviceId: runtime.nativeSessions.deviceId,
  };
  const proof = await runtime.nativeSessions.confirmDiscovered({
    ...source,
    nativeId: "native",
    instanceId: runtime.instanceId,
    cwd: root,
    kind: "top-level",
  });
  const { associationId } = runtime.nativeSessions.associate({ requestId: "link", proof, source, projectId: null });
  const target = { source, associationId };
  const session = { nativeId: "native", cwd: root, title: "Before", firstPrompt: "Question", archived: false };
  vi.spyOn(runtime.nativeHistory, "readAssociated").mockImplementation(async () => ({
    session: { ...session },
    turns: [],
    controlTurns: [],
  }));
  vi.spyOn(runtime.nativeHistory, "occupancy").mockResolvedValue("uncertain");
  return { root, runtime, store, target, session };
}

it("does not start an engine mutation if reserving its durable request fails", async () => {
  const { root, runtime, store, target } = await fixture();
  try {
    const state = await runtime.nativeManagement.state(target);
    const engine = vi.spyOn(runtime.nativeHistory, "manage");
    const faulting = new NativeSessionManagement(runtime, () => {
      throw Error("injected storage failure");
    });
    expect(() =>
      faulting.manage({
        ...target,
        requestId: "blocked",
        expectedRevision: state.revision,
        proof: state.proof,
        change: { type: "rename", title: "After" },
        acknowledgeRisk: true,
      }),
    ).toThrow("injected storage failure");
    await faulting.drained();
    expect(engine).not.toHaveBeenCalled();
    expect(runtime.nativeExecution.hasManagement(target.associationId)).toBe(false);
  } finally {
    await runtime.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects a stale title proof and fences moves and sends while a native mutation is in flight", async () => {
  const { root, runtime, store, target, session } = await fixture();
  try {
    const before = await runtime.nativeManagement.state(target);
    let release!: () => void;
    const pause = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engine = vi.spyOn(runtime.nativeHistory, "manage").mockImplementation(async (_target, change, verify) => {
      await verify();
      await pause;
      if (change.type === "rename") session.title = change.title;
    });
    const input = {
      ...target,
      requestId: "stale",
      expectedRevision: before.revision,
      proof: before.proof,
      change: { type: "rename" as const, title: "After" },
      acknowledgeRisk: true as const,
    };
    session.title = "Externally changed";
    expect(runtime.nativeManagement.manage(input).state).toBe("accepted");
    await runtime.nativeManagement.drained();
    expect(await runtime.nativeManagement.receipt(input)).toMatchObject({ state: "failed" });
    expect(engine).not.toHaveBeenCalled();

    const current = await runtime.nativeManagement.state(target);
    const request = { ...input, requestId: "known", proof: current.proof };
    expect(runtime.nativeManagement.manage(request).state).toBe("accepted");
    try {
      expect(() => runtime.nativeExecution.enqueue({ ...target, requestId: "other-message", input: "Hello" })).toThrow(
        /正在变更/,
      );
      expect(() =>
        runtime.nativeSessions.move({ ...target, requestId: "other-move", expectedRevision: 0, projectId: null }),
      ).toThrow(/正在变更/);
    } finally {
      release();
    }
    await runtime.nativeManagement.drained();
    expect(await runtime.nativeManagement.receipt(request)).toMatchObject({ state: "confirmed", revision: 1 });
    expect(engine).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("does not cancel messages added after the user's original unlink confirmation", async () => {
  const { root, runtime, store, target } = await fixture();
  try {
    for (const requestId of ["first-draft", "later-draft"])
      runtime.nativeExecution.enqueue({ ...target, requestId, input: requestId });
    await runtime.nativeExecution.drained();
    const readAssociated = vi.mocked(runtime.nativeHistory.readAssociated);
    readAssociated.mockClear().mockRejectedValue(Error("native history missing"));
    const unlink = await runtime.nativeTransport.execute({
      target: runtime.nativeTransport.identity(),
      operation: "unlinkState",
      input: target,
    });
    expect(unlink).toMatchObject({
      operation: "unlinkState",
      value: { ...target, revision: 0, queuedRequestIds: ["first-draft", "later-draft"], active: false },
    });
    expect(readAssociated).not.toHaveBeenCalled();
    const removal = { ...target, requestId: "remove", expectedRevision: 0 };
    expect(() => runtime.nativeSessions.remove({ ...removal, queuedRequestIds: ["first-draft"] })).toThrow(
      /未发消息已改变/,
    );
    expect(store.nativeSessions.executionQueue(target.associationId)).toHaveLength(2);
    const confirmed = { ...removal, queuedRequestIds: ["first-draft", "later-draft"] };
    const receipt = runtime.nativeSessions.remove(confirmed);
    expect(receipt.kind).toBe("remove");
    expect(runtime.nativeSessions.remove(confirmed)).toEqual(receipt);
    expect(store.nativeSessions.executionRequest("first-draft")?.state).toBe("cancelled");
    expect(store.nativeSessions.executionRequest("later-draft")?.state).toBe("cancelled");
  } finally {
    await runtime.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
