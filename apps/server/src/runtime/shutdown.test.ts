import { afterEach, it, expect, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type { LocalCodexOptions } from "@cwb/codex-runtime";
import { RuntimeService } from "./service.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), "cwb-stop-proof-")),
    store = new RuntimeStorage(join(directory, "runtime.sqlite"));
  let callbacks!: LocalCodexOptions, complete!: (value: { cancelled?: boolean }) => void;
  const cancel = vi.fn(async () => {
    throw new Error("native process stop unconfirmed");
  });
  const service = new RuntimeService({
    store,
    agentDataDirectory: join(directory, "agents"),
    adapterFactory: (options) => {
      callbacks = options;
      return {
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start: () => ({
          completion: new Promise((resolve) => {
            complete = resolve;
          }),
          cancel,
        }),
        respondApproval: async () => {},
        respondUserInput: async () => {},
      };
    },
  });
  cleanup.push(async () => {
    complete?.({ cancelled: true });
    for (let i = 0; i < 30; i++) await Promise.resolve();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, store, service, callbacks, cancel };
}
it("permits detach only after a failed remote stop and fresh local shutdown proof", async () => {
  const { service } = await setup(),
    detach = vi.spyOn(service.remotes, "detachForExit").mockResolvedValue();
  await expect(service.stopOwnedExecutions(true)).rejects.toMatchObject({ remoteOnly: false });
  expect(detach).not.toHaveBeenCalled();
  vi.spyOn(service.remotes, "sealAndStop").mockRejectedValue(new Error("remote offline"));
  await expect(service.stopOwnedExecutions()).rejects.toMatchObject({ remoteOnly: true });
  await service.stopOwnedExecutions(true);
  expect(detach).toHaveBeenCalledTimes(1);
});
it("never classifies combined native stop failure and remote failure as remote-only", async () => {
  const { service, directory, store } = await setup(),
    detach = vi.spyOn(service.remotes, "detachForExit").mockResolvedValue();
  vi.spyOn(service.remotes, "sealAndStop").mockRejectedValue(new Error("remote offline"));
  const profile = service.engineConfigurations.create({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "local",
    model: "fixture-model",
    baseUrl: "http://127.0.0.1:12345/v1",
    reasoningEffort: "low",
    authentication: { kind: "none" },
  });
  service.createAgent({ id: "a", engine: "codex" });
  service.setAgentConfiguration("a", profile.id);
  service.createConversation({ id: "c", agentId: "a", cwd: directory });
  service.submit({ id: "e", conversationId: "c", input: "owned" });
  await vi.waitFor(() => expect(store.execution("e")?.status).toBe("running"));
  await expect(service.stopOwnedExecutions()).rejects.toMatchObject({ remoteOnly: false });
  await expect(service.stopOwnedExecutions(true)).rejects.toMatchObject({ remoteOnly: false });
  expect(detach).not.toHaveBeenCalled();
});
it("does not let a persistence/lifecycle fault masquerade as remote-only even after a failed/unknown record is terminal", async () => {
  const { service, callbacks } = await setup(),
    detach = vi.spyOn(service.remotes, "detachForExit").mockResolvedValue();
  callbacks.onLifecycleError?.("ended-attempt", new Error("owned cleanup unconfirmed"));
  vi.spyOn(service.remotes, "sealAndStop").mockRejectedValue(new Error("remote offline"));
  await expect(service.stopOwnedExecutions()).rejects.toMatchObject({ remoteOnly: false });
  await expect(service.stopOwnedExecutions(true)).rejects.toMatchObject({ remoteOnly: false });
  expect(detach).not.toHaveBeenCalled();
});
