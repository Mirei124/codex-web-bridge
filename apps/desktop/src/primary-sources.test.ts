import { it, expect, vi } from "vitest";
import { PrimarySources } from "./primary-sources.js";
import type { DesktopState, PrimarySourcePurpose } from "@cwb/desktop-contracts";
const grants = () =>
  Object.fromEntries(
    [
      "server-package",
      "cwd",
      "skill",
      "codex-config",
      "claude-config",
      "codex-auth",
      "ssh-identity",
      "codex-mcp",
      "claude-mcp",
    ].map((purpose) => [purpose, new Set<string>()]),
  ) as Record<PrimarySourcePurpose, Set<string>>;
it("uses purpose-fixed routes and distinct grants, invalidating on loss and rejecting late selections", async () => {
  let state: DesktopState = { status: "ready", ownership: "attached", instanceId: "instance-a" };
  const sets = grants();
  let release: (value: unknown) => void = () => {};
  const request = vi.fn(async (_method: string, route: string) =>
    route.includes("/select")
      ? { instanceId: "instance-a", path: "/server/path" }
      : { instanceId: "instance-a", path: "/server", parent: "/", entries: [] },
  );
  const sources = new PrimarySources(() => state, request, sets);
  await sources.select({ purpose: "skill", path: "/server/path" });
  expect(sets.skill.has("/server/path")).toBe(true);
  expect(sets.cwd.size).toBe(0);
  expect(request).toHaveBeenLastCalledWith("POST", "/directories/select", { path: "/server/path" });
  request.mockResolvedValueOnce({ instanceId: "instance-a", path: "/server/package", kind: "server-package" });
  await sources.select({ purpose: "server-package", path: "/server/package" });
  expect(request).toHaveBeenLastCalledWith("POST", "/server-package-sources/select", { path: "/server/package" });
  expect(sets["server-package"].has("/server/package")).toBe(true);
  expect(sets.cwd.has("/server/package")).toBe(false);
  expect(sets.skill.has("/server/package")).toBe(false);

  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = sources.select({ purpose: "cwd", path: "/server/path" });
  sources.invalidate();
  expect(sets["server-package"].size).toBe(0);
  state = { ...state, status: "failed" };
  state = { ...state, status: "ready" };
  release({ instanceId: "instance-a", path: "/server/path" });
  await expect(pending).rejects.toMatchObject({ statusCode: 409 });
  expect(sets.cwd.size).toBe(0);
  expect(sets.skill.size).toBe(0);
  await expect(sources.select({ purpose: "cwd", path: "/path", url: "http://evil" })).rejects.toMatchObject({
    statusCode: 400,
  });
});
it("rebuilds metadata without extra secrets, rejects mismatched kinds and bounds grants", async () => {
  const sets = grants(),
    state: DesktopState = { status: "ready", instanceId: "instance-a" };
  const request = vi.fn(async () => ({
    kind: "codex-auth",
    path: "/server",
    parent: null,
    entries: [],
    secret: "not-returned",
  }));
  const sources = new PrimarySources(() => state, request, sets);
  expect(JSON.stringify(await sources.list({ purpose: "codex-auth" }))).not.toContain("not-returned");
  await expect(sources.list({ purpose: "ssh-identity" })).rejects.toMatchObject({ statusCode: 502 });
  await expect(sources.select({ purpose: "ssh-identity", path: "/server" })).rejects.toMatchObject({ statusCode: 502 });
  expect(sets["ssh-identity"].size).toBe(0);
  request.mockImplementation(async () => ({
    kind: "codex-auth",
    path: "/server",
    parent: null,
    entries: [],
    secret: "not-returned",
  }));
  for (let i = 0; i < 200; i++) sets["codex-auth"].add(`/old/${i}`);
  await sources.select({ purpose: "codex-auth", path: "/server" });
  expect(sets["codex-auth"].size).toBe(200);
});
