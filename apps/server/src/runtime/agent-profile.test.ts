import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { buildRuntimeApi } from "./api.js";
import { RuntimeService } from "./service.js";
import { libraryAction, libraryResult } from "./remotes/library-actions.js";

it("updates Agent presentation through authenticated HTTP, and persists the revision across restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-agent-profile-"));
  const database = join(root, "runtime.sqlite");
  const token = "test-agent-profile-runtime-token-32";
  const headers = { authorization: `Bearer ${token}` };
  const profile = { name: "部署搭档", avatar: "🐶", expectedRevision: 0 };
  const store = new RuntimeStorage(database);
  const service = new RuntimeService({ store, executable: process.execPath, agentDataDirectory: join(root, "agents") });
  const app = buildRuntimeApi({ service, token });
  try {
    service.createAgent({ id: "alpha", engine: "codex", name: "原名" });
    service.setAgentPaused("alpha", true);
    const url = "/agents/alpha/profile";
    expect((await app.inject({ method: "POST", url, payload: profile })).statusCode).toBe(401);
    const send = (payload: object) => app.inject({ method: "POST", url, headers, payload });
    expect((await send({ ...profile, avatar: "https://example.org/image.png" })).statusCode).toBe(400);
    expect((await send({ ...profile, engine: "claude" })).statusCode).toBe(400);
    expect((await send({ ...profile, avatar: "data:image/png;base64,YWJj" })).statusCode).toBe(400);
    const updated = (await send(profile)).json();
    expect(updated).toMatchObject({
      id: "alpha",
      name: profile.name,
      avatar: profile.avatar,
      profileRevision: 1,
      engine: "codex",
      manuallyPaused: true,
    });
    expect((await send(profile)).json()).toEqual(updated);
    expect((await send({ ...profile, name: "其他草稿" })).statusCode).toBe(409);
    const result = await send({ ...profile, avatar: null, expectedRevision: 1 });
    expect(result.statusCode).toBe(200);
    expect(result.json()).not.toHaveProperty("avatar");
  } finally {
    await app.close();
    store.close();
  }
  try {
    const restarted = new RuntimeStorage(database);
    try {
      expect(restarted.agents()[0]).toMatchObject({
        id: "alpha",
        name: profile.name,
        profileRevision: 2,
        manuallyPaused: true,
      });
      expect(restarted.agents()[0]).not.toHaveProperty("avatar");
    } finally {
      restarted.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("routes Worker profile mutations only to the selected Agent and validates the returned identity", () => {
  const profile = { name: "远端", avatar: "🐱", expectedRevision: 0 };
  expect(libraryAction("updateAgentProfile", { profile }, "remote")).toEqual({
    path: "/agents/remote/profile",
    target: "remote",
    body: profile,
  });
  const reply = { id: "remote", engine: "claude", name: profile.name, avatar: profile.avatar, profileRevision: 1 };
  expect(libraryResult("updateAgentProfile", "remote", reply)).toMatchObject(reply);
  expect(() => libraryResult("updateAgentProfile", "other", reply)).toThrow();
});
