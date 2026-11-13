import { expect, it, vi } from "vitest";
import { BrowserCommandController } from "./command-controller.js";
import { BrowserHostError } from "./commands.js";
import type { BrowserCommandRequest } from "@cwb/runtime-core";
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { resolve, promise };
};
const request = (
  id: string,
  command: BrowserCommandRequest["command"] = { kind: "navigate", url: "https://example.com/" },
): BrowserCommandRequest => ({
  id,
  agentId: "a",
  owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
  runtimeInstanceId: "runtime",
  hostInstanceId: "host",
  generation: "gen",
  command,
});
function fixture() {
  let valid = true;
  const page = {
    state: "agent",
    run: vi.fn(async (_gen: string, _command: BrowserCommandRequest["command"]): Promise<any> => ({
      generation: "gen",
      data: { value: "original" },
    })),
  };
  const validate = vi.fn(() => {
    if (!valid) throw new BrowserHostError("stopped");
  });
  const controller = new BrowserCommandController({ validate, page: () => page });
  return {
    controller,
    page,
    validate,
    stop: () => {
      valid = false;
    },
  };
}
it("deduplicates matching canonical scope and rejects changed payloads while cloning each caller's result", async () => {
  const f = fixture(),
    original = request("same");
  const [a, b] = await Promise.all([
    f.controller.run(original),
    f.controller.run({ ...original, command: { url: "https://example.com/", kind: "navigate" } }),
  ]);
  expect(f.page.run).toHaveBeenCalledOnce();
  expect(a).toEqual(b);
  (a.result as any).data.value = "changed";
  expect((b.result as any).data.value).toBe("original");
  expect((f.controller.inspect(original).result as any).data.value).toBe("original");
  expect(() =>
    f.controller.run({ ...original, command: { kind: "navigate", url: "https://example.com/other" } }),
  ).toThrow("不同内容");
});
it("runs commands FIFO and rechecks scope after waiting, retaining a pending receipt without dispatch", async () => {
  const f = fixture(),
    wait = deferred<any>();
  f.page.run.mockReturnValueOnce(wait.promise);
  const first = f.controller.run(request("one")),
    second = f.controller.run(request("two"));
  await vi.waitFor(() => expect(f.page.run).toHaveBeenCalledOnce());
  expect(f.controller.inspect(request("two")).state).toBe("pending");
  f.stop();
  wait.resolve({ generation: "gen", data: {} });
  await first;
  expect((await second).state).toBe("not-sent");
  expect(f.page.run).toHaveBeenCalledOnce();
});
it("blocks new IDs after an unknown mutation only within the affected Agent+lease+generation", async () => {
  const f = fixture();
  f.page.run.mockRejectedValueOnce(new BrowserHostError("ack lost", "unknown"));
  expect((await f.controller.run(request("one"))).state).toBe("unknown");
  expect((await f.controller.run(request("two"))).state).toBe("not-sent");
  expect(f.page.run).toHaveBeenCalledOnce();
  expect((await f.controller.run({ ...request("other-agent"), agentId: "b" })).state).toBe("applied");
  expect((await f.controller.run({ ...request("next-generation"), generation: "next" })).state).toBe("unknown"); // fake result intentionally has the old generation
  expect(f.page.run).toHaveBeenCalledTimes(3);
});
it("rejects wrong command result types and classifies pre-dispatch failures without pretending effect success", async () => {
  const f = fixture();
  expect((await f.controller.run(request("image", { kind: "screenshot" }))).state).toBe("unknown");
  expect((await f.controller.run(request("snapshot", { kind: "snapshot" }))).state).toBe("unknown");
  f.page.run.mockRejectedValueOnce(new BrowserHostError("stale ref"));
  expect((await f.controller.run(request("stale"))).state).toBe("not-sent");
});
