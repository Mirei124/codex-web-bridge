import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
it("authenticates a strict read-only identity and reflects default primary versus disabled worker", async () => {
  for (const groupCoordinator of [undefined, false, true]) {
    const directory = await mkdtemp(join(tmpdir(), "cwb-identity-")),
      store = new RuntimeStorage(":memory:"),
      service = new RuntimeService({ store, groupCoordinator, agentDataDirectory: directory }),
      token = "identity-test-token-private-32-characters",
      app = buildRuntimeApi({ service, token }),
      headers = { authorization: `Bearer ${token}` };
    try {
      expect((await app.inject({ method: "GET", url: "/connection/identity" })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/connection/identity",
            headers: { ...headers, origin: "https://evil.test" },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/connection/identity",
            headers: { ...headers, "x-cwb-runtime-instance": "wrong" },
          })
        ).statusCode,
      ).toBe(409);
      expect((await app.inject({ method: "GET", url: "/connection/identity?unexpected=x", headers })).statusCode).toBe(
        400,
      );
      expect(
        (await app.inject({ method: "GET", url: "/connection/identity", headers, payload: { unexpected: true } }))
          .statusCode,
      ).toBe(400);
      const reply = await app.inject({ method: "GET", url: "/connection/identity", headers });
      expect(reply.json()).toEqual({
        protocolVersion: 1,
        instanceId: service.instanceId,
        role: groupCoordinator === false ? "worker" : "primary",
      });
      expect(JSON.stringify(reply.json())).not.toContain(token);
    } finally {
      await service.stopOwnedExecutions();
      await app.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  }
});
