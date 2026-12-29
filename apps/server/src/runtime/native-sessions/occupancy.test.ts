import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeOccupancy } from "./occupancy.js";

it.skipIf(process.platform !== "linux")(
  "recognizes an independent registered Linux Claude writer after a partial registration and excludes the owned process",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "cwb-ns08-lock-"));
    const sessions = join(root, "sessions");
    const executable = join(root, "claude-fixture");
    let child: ReturnType<typeof spawn> | undefined;
    try {
      await mkdir(sessions);
      await copyFile("/bin/sleep", executable);
      child = spawn(executable, ["30"], { stdio: "ignore" });
      await once(child, "spawn");
      const pid = child.pid!;
      const [stat, machine, namespace] = await Promise.all([
        readFile(`/proc/${pid}/stat`, "utf8"),
        readFile("/etc/machine-id", "utf8").catch(() => readFile("/var/lib/dbus/machine-id", "utf8")),
        readlink("/proc/self/ns/pid"),
      ]);
      const procStart = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
      const record = {
        pid,
        sessionId: "native",
        cwd: "/alternate-project",
        procStart,
        pidDomain: `linux:${machine.trim()}:${namespace}`,
      };
      const file = join(sessions, `${pid}.json`);
      await writeFile(join(sessions, "0.json"), "{");
      await writeFile(file, JSON.stringify(record));
      expect(await claudeOccupancy(root, "native")).toBe("occupied");
      expect(await claudeOccupancy(root, "different")).toBe("uncertain");
      expect(await claudeOccupancy(root, "native", pid)).toBe("uncertain");
      await writeFile(file, JSON.stringify({ ...record, procStart: "0" }));
      expect(await claudeOccupancy(root, "native")).toBe("uncertain");
    } finally {
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const closed = once(child, "close");
        child.kill();
        await closed;
      }
      await rm(root, { recursive: true, force: true });
    }
  },
);
