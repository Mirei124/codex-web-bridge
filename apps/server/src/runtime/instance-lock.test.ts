import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acquireRuntimeLock } from "./instance-lock.js";

describe("runtime single instance lock", () => {
  it("refuses a second owner until the existing owner releases its lock", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-lock-"));
    try {
      const release = await acquireRuntimeLock(directory);
      await expect(acquireRuntimeLock(directory)).rejects.toThrow("already owns");
      await release();
      const nextRelease = await acquireRuntimeLock(directory);
      await nextRelease();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("does not overwrite an invalid lock as if ownership were known", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-lock-"));
    try {
      await writeFile(join(directory, "runtime.lock"), JSON.stringify({ pid: -1 }));
      await expect(acquireRuntimeLock(directory)).rejects.toThrow("Invalid runtime lock");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("allows only one concurrent starter to recover a dead owner's lock", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-stale-lock-"));
    try {
      await writeFile(join(directory, "runtime.lock"), JSON.stringify({ pid: 2147483647 }));
      const results = await Promise.allSettled([acquireRuntimeLock(directory), acquireRuntimeLock(directory)]);
      const owners = results.filter(
        (value): value is PromiseFulfilledResult<() => Promise<void>> => value.status === "fulfilled",
      );
      expect(owners).toHaveLength(1);
      expect(JSON.parse(await readFile(join(directory, "runtime.lock"), "utf8")).pid).toBe(process.pid);
      await Promise.all([owners[0].value(), owners[0].value()]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
