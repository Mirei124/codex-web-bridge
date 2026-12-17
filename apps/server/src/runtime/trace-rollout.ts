import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";

const dates = [/^\d{4}$/, /^(0[1-9]|1[0-2])$/, /^(0[1-9]|[12]\d|3[01])$/];
const scanLimit = 24_000;
const lineLimit = 256 * 1024;
const opaque = /^[A-Za-z0-9_-]{1,100}$/;

/** Reads only the first metadata record from the application-owned Codex sessions tree. */
export async function readCodexBaseInstructions(home: string, threadId: string): Promise<string | undefined> {
  if (!opaque.test(threadId)) return;
  const deadline = Date.now() + 1500;
  let scanned = 0;
  try {
    const root = join(await realpath(home), "sessions");
    const suffix = `-${threadId}.jsonl`;
    let match: string | undefined;
    const scan = async (path: string, depth: number) => {
      const stat = await lstat(path);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(path)) !== path) return;
      for await (const entry of await opendir(path)) {
        if (++scanned > scanLimit || Date.now() > deadline) throw Error("Rollout scan limit");
        const child = join(path, entry.name);
        if (depth < dates.length && entry.isDirectory() && dates[depth]!.test(entry.name)) {
          await scan(child, depth + 1);
        } else if (depth === dates.length && entry.name.startsWith("rollout-") && entry.name.endsWith(suffix)) {
          if (match) throw Error("Ambiguous rollout");
          if (!entry.isFile() || entry.isSymbolicLink()) throw Error("Invalid rollout");
          match = child;
        }
      }
    };
    await scan(root, 0);
    if (!match || (await realpath(match)) !== match) return;
    const handle = await open(match, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const [actual, named] = await Promise.all([handle.stat(), lstat(match)]);
      if (
        !actual.isFile() ||
        actual.nlink !== 1 ||
        named.isSymbolicLink() ||
        actual.dev !== named.dev ||
        actual.ino !== named.ino ||
        (await realpath(match)) !== match
      )
        return;
      const buffer = Buffer.alloc(lineLimit + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, Math.min(buffer.length - length, 8192), length);
        if (!bytesRead) return;
        const end = buffer.subarray(length, length + bytesRead).indexOf(10);
        if (end !== -1) {
          const data = JSON.parse(buffer.subarray(0, length + end).toString("utf8")) as {
            type?: string;
            payload?: { id?: string; base_instructions?: { text?: unknown } };
          };
          const text = data.payload?.base_instructions?.text;
          if (data.type === "session_meta" && data.payload?.id === threadId && typeof text === "string" && text.trim())
            return text;
          return;
        }
        length += bytesRead;
      }
    } finally {
      await handle.close();
    }
  } catch {
    // Older native history, permission failures and malformed files only affect the preview.
  }
}
