import { mkdtemp, chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { listSshIdentitySources, selectSshIdentitySource } from "./ssh-identity-sources.js";
it("selects private Server identity metadata without reading/disclosing key bytes or accepting linked/public files", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-identity-source-"));
  try {
    const path = join(root, "身份 key");
    await writeFile(path, Buffer.from([255, 254, 0, 1]), { mode: 0o600 });
    await mkdir(join(root, "folder"));
    await symlink(path, join(root, "linked"));
    const listing = await listSshIdentitySources(root);
    expect(listing.entries.map((entry) => entry.name)).toEqual(["folder", "身份 key"]);
    expect(selectSshIdentitySource(path)).toEqual({ kind: "ssh-identity", path });
    expect(() => selectSshIdentitySource(join(root, "linked"))).toThrow();
    expect(() => selectSshIdentitySource(root)).toThrow();
    expect(() => selectSshIdentitySource("relative")).toThrow();
    await chmod(path, 0o644);
    expect(() => selectSshIdentitySource(path)).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("strictly validates actual HTTP directory and identity sources before AJV stripping", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-source-api-")),
    store = new RuntimeStorage(":memory:"),
    service = new RuntimeService({ store, agentDataDirectory: root }),
    token = "source-api-token-private-32-characters",
    app = buildRuntimeApi({ service, token }),
    headers = { authorization: `Bearer ${token}` };
  try {
    const path = join(root, "private-key");
    await writeFile(path, "DO_NOT_DISCLOSE_KEY_BYTES", { mode: 0o600 });
    for (const route of ["/directories", "/ssh-identity-sources"]) {
      expect(
        (await app.inject({ method: "GET", url: `${route}?path=${encodeURIComponent(root)}&extra=x`, headers }))
          .statusCode,
      ).toBe(400);
      expect(
        (await app.inject({ method: "POST", url: `${route}/select`, headers, payload: { path, extra: true } }))
          .statusCode,
      ).toBe(400);
      expect(
        (await app.inject({ method: "POST", url: `${route}/select?extra=x`, headers, payload: { path } })).statusCode,
      ).toBe(400);
    }
    for (const url of ["/directories", "/ssh-identity-sources", "/engine-import-sources?kind=codex-auth"]) {
      expect((await app.inject({ method: "GET", url, headers, payload: { unexpected: true } })).statusCode).toBe(400);
    }
    const listing = await app.inject({
      method: "GET",
      url: `/ssh-identity-sources?path=${encodeURIComponent(root)}`,
      headers,
    });
    expect(listing.statusCode).toBe(200);
    expect(listing.json().instanceId).toBe(service.instanceId);
    expect(listing.body).not.toContain("DO_NOT_DISCLOSE_KEY_BYTES");
    const selected = await app.inject({
      method: "POST",
      url: "/ssh-identity-sources/select",
      headers,
      payload: { path },
    });
    expect(selected.json()).toEqual({ instanceId: service.instanceId, kind: "ssh-identity", path });
    expect(
      (await app.inject({ method: "POST", url: "/directories/select", headers, payload: { path } })).statusCode,
    ).toBe(422);
  } finally {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
