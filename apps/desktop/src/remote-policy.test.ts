import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  remotePreviewInput,
  remoteMutationInput,
  remoteLifecycleInput,
  remoteTargetInput,
  remoteProjectTargetInput,
  remoteProjectMutationInput,
} from "./remote-policy.js";
import { registerRemoteHandlers } from "./remote-handlers.js";
import type { RuntimeHost } from "./runtime-host.js";
const hostId = randomUUID(),
  instanceId = randomUUID(),
  requestId = randomUUID();
const input = () => ({
  id: hostId,
  name: "remote",
  hostname: "127.0.0.1",
  apiOrigin: "http://api.example.test:12345",
  remotePort: 12345,
  port: 22,
  username: "fixture",
  authentication: "identity-file",
  identityFile: "/selected/key",
  node: "/remote/node",
  serverEntry: "/remote/entry",
  dataDir: "/remote/data",
  tokenFile: "/remote/token",
});
it("requires the dedicated local SSH identity capability and rejects password-bearing previews or shell-like hostname options", () => {
  expect(() => remotePreviewInput(input(), new Set())).toThrow("专用");
  expect(
    remotePreviewInput({ ...input(), apiOrigin: "https://api.example.test:443" }, new Set(["/selected/key"])),
  ).toMatchObject({ identityFile: "/selected/key", apiOrigin: "https://api.example.test", remotePort: 12345 });
  for (const invalid of [
    { ...input(), password: "secret" },
    { ...input(), hostname: "-Fconfig" },
    { ...input(), node: "relative" },
    { ...input(), apiOrigin: undefined },
    { ...input(), apiOrigin: "http://0.0.0.0:12345" },
    { ...input(), remotePort: 0 },
  ])
    expect(() => remotePreviewInput(invalid, new Set(["/selected/key"]))).toThrow();
});
it("keeps remote directory grants distinct from local cwd grants and binds every mutation to an instance and fixed request", () => {
  const target = { hostId, instanceId, requestId };
  expect(
    remoteMutationInput(
      { ...target, conversation: { id: "c", agentId: "a", selectionId: randomUUID() } },
      "conversation",
    ),
  ).toMatchObject({ hostId, instanceId, requestId });
  expect(() =>
    remoteMutationInput({ ...target, conversation: { id: "c", agentId: "a", cwd: "/locally-picked" } }, "conversation"),
  ).toThrow();
  expect(() => remoteTargetInput({ hostId, instanceId, url: "http://other" }, "snapshot")).toThrow();
  expect(() => remoteLifecycleInput({ hostId, operationId: requestId, expectedRevision: 1 }, true)).toThrow();
  const response = {
    executionId: "e",
    requestId: 0,
    attempt: 2,
    nativeTurnId: "native",
    answers: { q0: ["Other", "自由文本"] },
  };
  expect(remoteMutationInput({ ...target, response }, "respond")).toMatchObject({ response });
  expect(() => remoteMutationInput({ ...target, response: { ...response, method: "arbitrary" } }, "respond")).toThrow();
});
it("only confirms previews authorized by the same main-window handler and never dispatches an unpicked identity path", async () => {
  const actions = new Map<string, (value: unknown) => unknown>(),
    previewId = randomUUID(),
    fingerprint = "SHA256:" + "a".repeat(43),
    host = {
      previewRemoteHost: vi.fn(async () => ({
        previewId,
        fingerprint,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      })),
      confirmRemoteHost: vi.fn(async () => ({ id: hostId })),
    };
  registerRemoteHandlers(
    (channel, action) => actions.set(channel, action),
    host as unknown as RuntimeHost,
    async () => "/selected/key",
  );
  await expect(
    Promise.resolve().then(() => actions.get("workbench:preview-remote-host")!(input())),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(host.previewRemoteHost).not.toHaveBeenCalled();
  expect(() => actions.get("workbench:confirm-remote-host")!({ previewId, fingerprint })).toThrow("预览");
  await actions.get("workbench:choose-ssh-identity-file")!(undefined);
  await actions.get("workbench:preview-remote-host")!(input());
  await actions.get("workbench:confirm-remote-host")!({ previewId, fingerprint });
  expect(host.confirmRemoteHost).toHaveBeenCalledTimes(1);
  expect(actions.has("workbench:remote-request")).toBe(false);
});
it("binds project CRUD to native directory grants and immutable journal identity, permitting project-default conversation creation", () => {
  const remote = { hostId: "12345678-1234-4234-8234-123456789abc", instanceId: "12345678-1234-4234-8234-123456789abd" },
    requestId = "12345678-1234-4234-8234-123456789abe",
    selectionId = "12345678-1234-4234-8234-123456789abf";
  expect(
    remoteProjectMutationInput({ ...remote, requestId, project: { id: "p", name: "Project", selectionId } }, "create"),
  ).toMatchObject({ requestId, project: { id: "p", selectionId } });
  expect(
    remoteProjectMutationInput(
      { ...remote, requestId, projectId: "p", patch: { expectedRevision: 2, group: null, archived: true } },
      "update",
    ),
  ).toMatchObject({ patch: { expectedRevision: 2, group: null, archived: true } });
  expect(remoteProjectTargetInput({ ...remote, requestId }, "operation")).toEqual({ ...remote, requestId });
  expect(() =>
    remoteProjectMutationInput(
      { ...remote, requestId, project: { id: "p", name: "Project", cwd: "/arbitrary" } },
      "create",
    ),
  ).toThrow();
  expect(() =>
    remoteProjectMutationInput(
      { ...remote, requestId, projectId: "p", patch: { expectedRevision: 1, cwd: "/arbitrary" } },
      "update",
    ),
  ).toThrow();
  expect(
    remoteMutationInput(
      { ...remote, requestId, conversation: { id: "c", agentId: "a", projectId: "p" } },
      "conversation",
    ),
  ).toMatchObject({ conversation: { id: "c", agentId: "a", projectId: "p" } });
  expect(() =>
    remoteMutationInput({ ...remote, requestId, conversation: { id: "c", agentId: "a" } }, "conversation"),
  ).toThrow();
});

it("invalidates SSH identity and fingerprint preview capabilities on primary connection loss, including late native results", async () => {
  const { EventEmitter } = await import("node:events");
  const host = Object.assign(new EventEmitter(), {
    previewRemoteHost: vi.fn(async () => ({
      previewId: randomUUID(),
      fingerprint: "SHA256:" + "a".repeat(43),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    })),
    confirmRemoteHost: vi.fn(),
  });
  const actions = new Map<string, (value?: unknown) => unknown>();
  let finish: (value: string) => void = () => {};
  registerRemoteHandlers(
    (channel, action) => actions.set(channel, action),
    host as unknown as RuntimeHost,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = actions.get("workbench:choose-ssh-identity-file")!();
  host.emit("state", { status: "failed" });
  finish("/selected/key");
  await expect(pending).rejects.toMatchObject({ statusCode: 409 });
  await expect(actions.get("workbench:preview-remote-host")!(input())).rejects.toMatchObject({ statusCode: 400 });
  expect(host.previewRemoteHost).not.toHaveBeenCalled();
});

it("accepts explicit standalone launches without changing current Node registrations and rejects mixed or nested fields", () => {
  const old = input(),
    identities = new Set(["/selected/key"]);
  expect(remotePreviewInput(old, identities)).toEqual(old);
  const { node, serverEntry, ...base } = old;
  const single = { ...base, launch: { kind: "single-executable", executable: "/literal program $(false)" } };
  expect(remotePreviewInput(single, identities)).toEqual(single);
  for (const value of [
    { ...single, node },
    { ...single, serverEntry },
    { ...single, node: undefined },
    { ...base, launch: { ...single.launch, arguments: [] } },
    { ...base, launch: { kind: "single-executable" } },
    { ...base, launch: { kind: "single-executable", executable: "relative" } },
  ])
    expect(() => remotePreviewInput(value, identities)).toThrow(expect.objectContaining({ statusCode: 400 }));
});
