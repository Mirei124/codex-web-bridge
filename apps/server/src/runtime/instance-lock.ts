import { open, readFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

/** Prevent two local service processes from recovering/executing the same database simultaneously. */
export async function acquireRuntimeLock(
  dataDirectory: string,
  namespace: "runtime" | "runtime-service" = "runtime",
): Promise<() => Promise<void>> {
  const path = join(dataDirectory, `${namespace}.lock`);
  const reaperPath = join(dataDirectory, `${namespace}-reaper.lock`);
  const identity = JSON.stringify({ pid: process.pid, nonce: randomUUID() });
  const acquire = async () => {
    const file = await open(path, "wx", 0o600);
    try {
      await file.writeFile(identity);
    } finally {
      await file.close();
    }
    let released: Promise<void> | undefined;
    return () =>
      (released ??= (async () => {
        // At most one release attempt; repeated concurrent calls must never unlink a later owner's lock.
        if ((await readFile(path, "utf8").catch(() => "")) === identity) await unlink(path);
      })());
  };
  try {
    return await acquire();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }

  // A separate atomic guard serializes stale-lock recovery. A stale guard is never auto-deleted.
  let reaper;
  try {
    reaper = await open(reaperPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error("Runtime lock recovery is already active or needs manual inspection");
    throw error;
  }
  try {
    let previous: string;
    try {
      previous = await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return await acquire();
      throw error;
    }
    const parsed = JSON.parse(previous) as { pid: number };
    if (!Number.isInteger(parsed.pid) || parsed.pid <= 0)
      throw new Error("Invalid runtime lock; inspect it before restarting");
    let alive = true;
    try {
      process.kill(parsed.pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") alive = false;
    }
    if (alive) throw new Error("A runtime process already owns this data directory");
    await unlink(path);
    return await acquire();
  } finally {
    await reaper.close();
    await unlink(reaperPath);
  }
}
