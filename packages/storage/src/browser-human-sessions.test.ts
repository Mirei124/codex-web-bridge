import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import type { BrowserHumanSession } from "@cwb/runtime-core";
import { RuntimeStorage } from "./runtime.js";
describe("independent human browser ledger", () => {
  it("persists without execution foreign keys, enforces exclusive active Agent ownership and atomic CAS", () => {
    const root = mkdtempSync(join(tmpdir(), "cwb-human-ledger-")),
      path = join(root, "runtime.sqlite");
    let store = new RuntimeStorage(path);
    try {
      store.createAgent({ id: "a", engine: "codex" });
      const session: BrowserHumanSession = {
        id: "manual",
        agentId: "a",
        revision: 1,
        browserRevision: 0,
        phase: "opening",
        request: {
          id: "manual",
          sessionId: "manual",
          agentId: "a",
          kind: "open",
          expectedRevision: 0,
          hostInstanceId: "host",
          runtimeInstanceId: "runtime",
        },
      };
      store.browsers.saveHumanSession(session, 0);
      expect(store.executions()).toEqual([]);
      expect(() =>
        store.browsers.saveHumanSession(
          { ...session, id: "other", request: { ...session.request, id: "other", sessionId: "other" } },
          0,
        ),
      ).toThrow();
      expect(store.browsers.humanSession("other")).toBeUndefined();
      expect(store.browsers.humanRequest("other")).toBeUndefined();
      expect(() => store.browsers.saveHumanSession({ ...session, revision: 3, phase: "human" }, 2)).toThrow();
      store.close();
      store = new RuntimeStorage(path);
      expect(store.browsers.activeHumanSession("a")).toEqual(session);
      expect(store.browsers.humanRequest("manual")).toEqual(session);
      store.browsers.saveHumanSession({ ...session, revision: 2, phase: "closed" }, 1);
      expect(() => store.browsers.saveHumanSession({ ...session, revision: 3, phase: "human" }, 2)).toThrow();
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
