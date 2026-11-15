import * as fs from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { startRuntime } from "./bootstrap.js";
import { GroupService } from "./groups/service.js";
import { runManagedService, readServiceDiscovery, servicePaths, serviceRequest } from "./service-daemon.js";
it("keeps primary role enabled while automatic group dispatch is deferred until explicit startup", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-role-boot-")),
    start = vi.spyOn(GroupService.prototype, "start");
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  try {
    runtime = await startRuntime(
      { dataDir: root, tokenFile: join(root, "token"), port: 0 },
      { cron: false, groupCoordinator: true, startGroupCoordinator: false },
    );
    expect(runtime.service.connectionRole).toBe("primary");
    expect(start).not.toHaveBeenCalled();
    runtime.service.groups.start();
    expect(start).toHaveBeenCalledOnce();
  } finally {
    await runtime?.stop();
    start.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});
it("starts primary groups only after control/discovery publication and never when publication fails", async () => {
  for (const fail of [false, true]) {
    const root = await mkdtemp(join(tmpdir(), "cwb-role-ready-")),
      instanceId = randomUUID(),
      groups = vi.fn(() => {
        expect(fs.existsSync(servicePaths(root).socket)).toBe(true);
        expect(JSON.parse(fs.readFileSync(servicePaths(root).discovery, "utf8")).role).toBe("primary");
      });
    const boot = async () => ({
      address: "http://127.0.0.1:12345",
      service: {
        health: () => ({ healthy: true }),
        cron: { start() {}, isReady: () => true },
        groups: { start: groups },
      },
      stop: async () => {},
    });
    try {
      if (fail) {
        await writeFile(servicePaths(root).discovery, "untrusted", { mode: 0o644 });
        await expect(
          runManagedService({ dataDir: root, tokenFile: join(root, "token"), port: 0, role: "primary" }, instanceId, {
            boot,
          }),
        ).rejects.toThrow();
        expect(groups).not.toHaveBeenCalled();
      } else {
        await runManagedService(
          { dataDir: root, tokenFile: join(root, "token"), port: 0, role: "primary" },
          instanceId,
          { boot },
        );
        expect(groups).toHaveBeenCalledOnce();
        await serviceRequest(root, (await readServiceDiscovery(root))!, "stop");
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});
