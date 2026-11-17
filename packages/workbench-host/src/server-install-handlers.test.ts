import { expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { WorkbenchApiClient } from "./api-client.js";
import type { DesktopState } from "@cwb/desktop-contracts";
import { PrimarySources } from "./primary-sources.js";
import { registerServerInstallHandlers } from "./server-install-handlers.js";
it("keeps package/identity grants and confirmation purposes isolated and fences late writes as unknown", async () => {
  const instanceId = randomUUID(),
    previewId = randomUUID(),
    fingerprint = `SHA256:${"a".repeat(43)}`;
  const packages = new Set<string>(),
    identities = new Set<string>();
  const state: DesktopState = { status: "ready", ownership: "attached", instanceId };
  const source = {
    buildId: "a".repeat(64),
    bundleHash: "b".repeat(64),
    files: ["cwb-server", "README.txt", "THIRD_PARTY_NOTICES.txt", "SHA256SUMS", "manifest.json"].map(
      (name, index) => ({ name, bytes: 1, sha256: "c".repeat(64), mode: index ? 0o644 : 0o755 }),
    ),
  };
  const host = Object.assign(new EventEmitter(), {
    state: () => state,
    serverPackageSource: vi.fn(async () => ({ instanceId, selectionId: randomUUID(), source })),
    serverInstallPreview: vi.fn(async () => ({
      previewId,
      fingerprint,
      destination: "/new",
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      source,
    })),
    confirmServerInstall: vi.fn(async (input: { requestId: string }) => {
      state.status = "failed";
      host.emit("state", state);
      return { ...input };
    }),
  }) as unknown as WorkbenchApiClient & { state(): DesktopState };
  const sources = new PrimarySources(
    () => state,
    async () => undefined,
    {
      cwd: new Set(),
      skill: new Set(),
      "ssh-identity": identities,
      "server-package": packages,
      "codex-config": new Set(),
      "claude-config": new Set(),
      "codex-auth": new Set(),
      "codex-mcp": new Set(),
      "claude-mcp": new Set(),
    },
  );
  const handlers = new Map<string, (value: unknown) => unknown>();
  const close = registerServerInstallHandlers(
    (key, action) => handlers.set(key, action),
    host,
    sources,
    packages,
    identities,
    async () => "/package",
  );
  const call = (name: string, value?: unknown) =>
    Promise.resolve().then(() => handlers.get(`workbench:${name}`)!(value));
  const target = {
    hostname: "host.test",
    port: 22,
    username: "user",
    authentication: "identity-file",
    identityFile: "/key",
  };
  try {
    await expect(
      call("preview-server-install", { sourcePath: "/package", destination: "/new", target }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(host.serverPackageSource).not.toHaveBeenCalled();
    identities.add("/key");
    await expect(
      call("preview-server-install", { sourcePath: "/package", destination: "/new", target }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await call("choose-server-package-directory");
    await call("preview-server-install", { sourcePath: "/package", destination: "/new", target });
    await expect(
      call("confirm-server-install", { requestId: randomUUID(), previewId: randomUUID(), fingerprint }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(host.confirmServerInstall).not.toHaveBeenCalled();
    const failed = await call("confirm-server-install", { requestId: randomUUID(), previewId, fingerprint }).catch(
      (error) => error,
    );
    expect(failed).toBeInstanceOf(Error);
    expect(failed.statusCode).toBeUndefined();
    expect(host.confirmServerInstall).toHaveBeenCalledTimes(1);
  } finally {
    close.close();
  }
});
