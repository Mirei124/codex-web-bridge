import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { lstat, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import type { LocalServerOperation } from "@cwb/desktop-contracts";
import { LocalServerManager } from "./manager.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, lstat: vi.fn(fs.lstat), open: vi.fn(fs.open) };
});

const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const roots: string[] = [];
afterEach(async () => {
  vi.resetAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-ledger-"));
  roots.push(root);
  return {
    manager: new LocalServerManager(root),
    root,
    intent: {
      requestId: randomUUID(),
      installId: randomUUID(),
      action: "start",
      state: "sending",
      createdAt: "2026-12-25T00:00:00Z",
    } satisfies LocalServerOperation,
  };
}

it.each(["intent", "outcome"] as const)("waits for a complete %s before answering receipt and list", async (kind) => {
  const { manager, root, intent } = await fixture();
  const outcome: LocalServerOperation = { ...intent, state: "confirmed", updatedAt: "2026-12-25T00:01:00Z" };
  if (kind === "outcome") await manager.ledger.begin(intent);

  const path = join(manager.ledger.directory, "service", `${intent.requestId}.${kind}.json`);
  const intentPath = join(manager.ledger.directory, "service", `${intent.requestId}.intent.json`);
  const opened = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const readDuringWrite = vi.fn();
  vi.mocked(open).mockImplementation(async (...args) => {
    if (kind === "outcome" && args[0] === intentPath && args[2] === undefined) {
      // Serve the already committed intent without an I/O turn so the reader reaches the open outcome.
      const bytes = Buffer.from(JSON.stringify(intent));
      const info = lstatSync(intentPath);
      let offset = 0;
      return {
        stat: async () => info,
        read: async (buffer: Buffer, start: number, length: number) => {
          const bytesRead = bytes.copy(buffer, start, offset, Math.min(offset + length, bytes.length));
          offset += bytesRead;
          return { bytesRead, buffer };
        },
        close: async () => {},
      } as Awaited<ReturnType<typeof open>>;
    }
    const handle = await fs.open(...args);
    if (args[0] === path && args[2] === 0o600) {
      opened.resolve();
      await release.promise;
    }
    return handle;
  });

  const writing = kind === "intent" ? manager.ledger.begin(intent) : manager.ledger.finish(outcome);
  await opened.promise;
  // Make the competing stat chain deterministic while the exclusive file is still empty.
  vi.mocked(lstat).mockImplementation(async (name) => {
    if (name === path) readDuringWrite();
    return lstatSync(name);
  });
  const reopened = new LocalServerManager(root);
  const reads = Promise.allSettled([manager.receipt(intent.requestId), reopened.operations("service")]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  vi.mocked(lstat).mockImplementation(fs.lstat);
  release.resolve();
  await writing;
  const expected = kind === "intent" ? { ...intent, state: "unknown", reason: "interrupted" } : outcome;
  expect(readDuringWrite).not.toHaveBeenCalled();
  expect(await reads).toEqual([
    { status: "fulfilled", value: expected },
    { status: "fulfilled", value: { operations: [expected] } },
  ]);
  expect(await reopened.receipt(intent.requestId)).toEqual(expected);
});

it("accepts only one concurrent submission and one outcome across reopened managers", async () => {
  const { manager, root, intent } = await fixture();
  const reopened = new LocalServerManager(root);
  const submissions = await Promise.allSettled([manager.ledger.begin(intent), reopened.ledger.begin(intent)]);
  expect(submissions).toEqual([
    { status: "fulfilled", value: undefined },
    { status: "rejected", reason: expect.objectContaining({ statusCode: 409 }) },
  ]);
  expect(await reopened.receipt(intent.requestId)).toMatchObject({ state: "unknown", reason: "interrupted" });

  const outcome: LocalServerOperation = { ...intent, state: "confirmed", updatedAt: intent.createdAt };
  const outcomes = await Promise.allSettled([manager.ledger.finish(outcome), reopened.ledger.finish(outcome)]);
  expect(outcomes).toEqual([
    { status: "fulfilled", value: outcome },
    { status: "rejected", reason: expect.objectContaining({ statusCode: 422 }) },
  ]);
  expect(await new LocalServerManager(root).receipt(intent.requestId)).toEqual(outcome);
});

it("rejects a partially written record after an interrupted write and does not replay it", async () => {
  const { manager, root, intent } = await fixture();
  const path = join(manager.ledger.directory, "service", `${intent.requestId}.intent.json`);
  vi.mocked(open).mockImplementation(async (...args) => {
    const handle = await fs.open(...args);
    if (args[0] === path && args[2] === 0o600) {
      vi.spyOn(handle, "writeFile").mockImplementationOnce(async () => {
        await handle.write('{"requestId":');
        throw Error("interrupted write");
      });
    }
    return handle;
  });
  await expect(manager.ledger.begin(intent)).rejects.toThrow("interrupted write");
  const reopened = new LocalServerManager(root);
  await expect(reopened.receipt(intent.requestId)).rejects.toMatchObject({ statusCode: 422 });
  await expect(reopened.operations("service")).rejects.toMatchObject({ statusCode: 422 });
  await expect(reopened.ledger.begin(intent)).rejects.toMatchObject({ statusCode: 422 });
  expect(await reopened.receipt(randomUUID())).toBeNull();
});
