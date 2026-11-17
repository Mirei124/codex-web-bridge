import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LocalServerManager } from "./manager.js";
import { registerLocalServerHandlers } from "./handlers.js";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it("rejects renderer filesystem paths and late native chooser responses after source revocation", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-local-handler-"));
  roots.push(root);
  const manager = new LocalServerManager(root),
    actions = new Map<string, (value: unknown, owner: string) => unknown>();
  let resolve!: (path: string) => void;
  registerLocalServerHandlers(
    (name, handler) => actions.set(name, handler),
    manager,
    () => new Promise<string>((done) => (resolve = done)),
  );
  const choose = actions.get("workbench:local-server-choose-package")!;
  await expect(choose({ path: "/not-authorized" }, "frame")).rejects.toMatchObject({ statusCode: 400 });
  const pending = choose(undefined, "frame");
  manager.revokeAllSources();
  resolve("/not-used-because-revoked");
  await expect(pending).rejects.toMatchObject({ statusCode: 409 });
  expect(() =>
    actions.get("workbench:local-server-operations")!({ kind: "service", token: "never-accepted" }, "frame"),
  ).toThrow();
});
