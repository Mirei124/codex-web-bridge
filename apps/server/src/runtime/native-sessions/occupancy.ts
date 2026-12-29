import { constants } from "node:fs";
import { lstat, open, readFile, readdir, readlink } from "node:fs/promises";
import { join } from "node:path";

export type NativeOccupancy = "available" | "occupied" | "uncertain";

export async function claudeOccupancy(root: string, nativeId: string, ownedPid?: number): Promise<NativeOccupancy> {
  if (process.platform !== "linux") return "uncertain";
  const directory = join(root, "sessions");
  try {
    if (!(await lstat(directory)).isDirectory()) return "uncertain";
    const [machine, namespace] = await Promise.all([
      readFile("/etc/machine-id", "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return readFile("/var/lib/dbus/machine-id", "utf8");
      }),
      readlink("/proc/self/ns/pid"),
    ]);
    const machineId = machine.trim();
    if (!/^[a-f0-9]{32}$/.test(machineId)) return "uncertain";
    const domain = `linux:${machineId}:${namespace}`;
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (!item.isFile() || !/^\d+\.json$/.test(item.name)) continue;
      try {
        const record = await readRegistration(join(directory, item.name));
        if (
          !record ||
          record.sessionId !== nativeId ||
          record.pidDomain !== domain ||
          !Number.isSafeInteger(record.pid) ||
          record.pid <= 0 ||
          record.pid === ownedPid ||
          item.name !== `${record.pid}.json`
        )
          continue;
        const current = await readFile(`/proc/${record.pid}/stat`, "utf8");
        const end = current.lastIndexOf(")");
        const name = current.slice(current.indexOf("(") + 1, end);
        const fields = current.slice(end + 2).split(" ");
        if (fields[0] !== "Z" && fields[19] && record.procStart === fields[19] && /claude/i.test(name))
          return "occupied";
      } catch {
        // A vanished or incompletely written registration cannot disprove another live one.
      }
    }
  } catch {
    return "uncertain";
  }
  // Unregistered native clients can still write.
  return "uncertain";
}

async function readRegistration(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const metadata = await file.stat();
    if (!metadata.isFile() || metadata.size > 64 * 1024) return undefined;
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}
