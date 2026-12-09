import { createWorkbenchBroker } from "@cwb/workbench-host";
import { RuntimeHost } from "./runtime-host.js";
import {
  chatgptAuthImportInput,
  chatgptAuthConfirmationInput,
  claudeImportInput,
  engineConfigurationTarget,
} from "./bridge-policy.js";
import { describe, expect, it } from "vitest";
import {
  agentInput,
  desktopRuntimeDirectory,
  engineConfigurationInput,
  nativeImportInput,
  nativeImportPreviewId,
  cronPlanInput,
  cronPendingInput,
  cronEnabledInput,
  cronRunInput,
  knowledgeDocumentId,
  knowledgeListInput,
  knowledgeWriteInput,
  agentDocumentInput,
  applicationUrl,
  conversationInput,
  messageInput,
  responseInput,
  trustedFrame,
} from "./bridge-policy.js";
describe("desktop capability policy", () => {
  it("accepts only the exact application main frame from the owned webContents", () => {
    expect(trustedFrame({ url: applicationUrl, parent: null }, 1, 1)).toBe(true);
    expect(trustedFrame({ url: applicationUrl + "#/welcome", parent: null }, 1, 1)).toBe(true);
    expect(trustedFrame({ url: applicationUrl + "#/settings", parent: null }, 1, 1)).toBe(true);
    expect(trustedFrame({ url: applicationUrl + "?other#/welcome", parent: null }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: "cwb://other/index.html#/welcome", parent: null }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: "cwb://workbench/other.html#/welcome", parent: null }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: applicationUrl + "#/welcome", parent: {} }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: applicationUrl + "#/welcome", parent: null }, 1, 2)).toBe(false);
    expect(trustedFrame({ url: applicationUrl, parent: {} }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: "https://example.com", parent: null }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: applicationUrl + "?other", parent: null }, 1, 1)).toBe(false);
    expect(trustedFrame({ url: applicationUrl, parent: null }, 1, 2)).toBe(false);
  });
  it("rejects arbitrary paths, extra request keys and unsupported engines", () => {
    expect(() => conversationInput({ id: "c", agentId: "a", cwd: "/private" }, new Set())).toThrow("native picker");
    expect(conversationInput({ id: "c", agentId: "a", cwd: "/selected" }, new Set(["/selected"])).cwd).toBe(
      "/selected",
    );
    expect(() => agentInput({ id: "a", engine: "unsupported" })).toThrow("Unsupported");
    expect(() => messageInput({ id: "e", conversationId: "c", input: "hello", url: "http://evil" })).toThrow(
      "Invalid desktop",
    );
    expect(() => messageInput({ id: "../escape", conversationId: "c", input: "hello" })).toThrow("identifier");
  });
  it("rejects changing an existing conversation directory even after the native picker authorizes that path", async () => {
    const host = new RuntimeHost({
      nodeExecutable: process.execPath,
      serverEntry: "/unused/server.js",
      dataDirectory: "/unused",
      tokenFile: "/unused/token",
    });
    const broker = createWorkbenchBroker({ host, choose: async () => "/selected", quit() {} });
    try {
      expect(await broker.actions.get("workbench:choose-directory")!(undefined)).toBe("/selected");
      const change = broker.actions.get("workbench:change-directory")!;
      for (const cwd of ["/private", "/selected"]) {
        expect(() => change({ conversationId: "c", cwd })).toThrow(
          expect.objectContaining({ statusCode: 409, message: expect.stringContaining("会话工作目录已固定") }),
        );
      }
    } finally {
      broker.close();
    }
  });
  it("limits Agent document requests to a fixed identity, field, hash and bounded text", () => {
    expect(
      agentDocumentInput({ agentId: "a", field: "memory", expectedHash: "a".repeat(64), text: "中文" }).field,
    ).toBe("memory");
    expect(() =>
      agentDocumentInput({ agentId: "../escape", field: "memory", expectedHash: "a".repeat(64), text: "" }),
    ).toThrow("identifier");
    expect(() =>
      agentDocumentInput({ agentId: "a", field: "/tmp/path", expectedHash: "a".repeat(64), text: "" }),
    ).toThrow("document");
    expect(() =>
      agentDocumentInput({ agentId: "a", field: "memory", expectedHash: "a".repeat(64), text: "", path: "/tmp" }),
    ).toThrow("desktop");
  });
  it("preserves native RPC identifier types and permits no ambiguous response", () => {
    expect(
      responseInput({ attempt: 1, nativeTurnId: "turn", executionId: "e", requestId: 77, decision: "decline" })
        .requestId,
    ).toBe(77);
    expect(
      responseInput({ attempt: 1, nativeTurnId: "turn", executionId: "e", requestId: "77", answers: { q: ["answer"] } })
        .requestId,
    ).toBe("77");
    expect(() =>
      responseInput({
        attempt: 1,
        nativeTurnId: "turn",
        executionId: "e",
        requestId: 77,
        decision: "accept",
        answers: {},
      }),
    ).toThrow("one response");
  });
});

it("limits knowledge capabilities to canonical IDs, bounded search and text/hash bodies", () => {
  const id = "abcdef12-1234-4123-8123-abcdef123456";
  expect(knowledgeDocumentId(id)).toBe(id);
  expect(knowledgeDocumentId("运维 文档/配置.说明")).toBe("运维 文档/配置.说明");
  expect(knowledgeListInput({ folder: "运维 文档" })).toEqual({ folder: "运维 文档" });
  expect(() => knowledgeListInput({ folder: ".." })).toThrow();
  expect(() => knowledgeDocumentId(id.toUpperCase())).toThrow();
  expect(() => knowledgeDocumentId("../../escape")).toThrow();
  expect(() => knowledgeListInput({ url: "https://example.com" })).toThrow();
  expect(knowledgeListInput({ query: "中文", limit: 20 })).toMatchObject({ query: "中文", limit: 20 });
  expect(() => knowledgeWriteInput({ id, text: "body", path: "/tmp/escape" }, false)).toThrow();
  expect(() => knowledgeWriteInput({ id, text: "body", expectedHash: "bad" }, true)).toThrow("hash");
});

it("limits cron capabilities to bound conversations and fixed trigger identities", () => {
  const input = {
    id: "plan",
    name: "中文计划",
    expression: "0 9 * * *",
    conversationId: "conversation",
    input: "hello",
  };
  expect(cronPlanInput(input, false)).toEqual(input);
  expect(() => cronPlanInput({ ...input, timezone: "UTC" }, false)).toThrow("desktop");
  expect(() => cronPlanInput({ ...input, conversationId: "../escape" }, false)).toThrow("identifier");
  expect(() => cronRunInput({ id: "plan", requestId: "request", url: "http://example.com" })).toThrow();
  expect(cronRunInput({ id: "plan", requestId: "fixed" })).toEqual({ id: "plan", requestId: "fixed" });
  expect(() => cronEnabledInput({ id: "plan", enabled: "false" })).toThrow();
});

it("requires an exact pending run target for cancellation", () => {
  expect(cronPendingInput({ id: "plan", runId: "run" })).toEqual({ id: "plan", runId: "run" });
  expect(() => cronPendingInput({ id: "plan" })).toThrow();
  expect(() => cronPendingInput({ id: "plan", runId: "../escape" })).toThrow();
});

it("classifies preflight validation as a definite rejection before any host call", () => {
  try {
    cronPlanInput(
      { id: "plan", name: "   ", expression: "0 9 * * *", conversationId: "conversation", input: "hello" },
      false,
    );
    throw new Error("expected validation rejection");
  } catch (error) {
    expect(error).toMatchObject({ message: "Invalid cron plan", statusCode: 400 });
  }
});

it("restricts native imports to picker-authorized file kinds and previews", () => {
  const configPath = "/tmp/selected.toml",
    authPath = "/tmp/selected.json",
    id = "abcdef12-1234-4123-8123-abcdef123456";
  expect(nativeImportInput({ configPath, authPath }, new Set([configPath]), new Set([authPath]))).toEqual({
    configPath,
    authPath,
  });
  expect(() => nativeImportInput({ configPath: "/tmp/arbitrary" }, new Set([configPath]), new Set())).toThrow("picker");
  expect(() => nativeImportInput({ configPath, authPath }, new Set([configPath]), new Set())).toThrow("picker");
  expect(nativeImportPreviewId(id, new Set([id]))).toBe(id);
  expect(() => nativeImportPreviewId(id, new Set())).toThrow("预览");
  expect(desktopRuntimeDirectory).not.toBe("runtime");
});
it("keeps configuration credentials write-only and permits preserving a private endpoint on update", () => {
  const id = "abcdef12-1234-4123-8123-abcdef123456";
  expect(
    engineConfigurationInput({
      id,
      name: "Owned",
      model: "model",
      baseUrl: "https://api.example.com/v1",
      authentication: { kind: "api-key", key: "fixture-private-key" },
    }),
  ).toMatchObject({ authentication: { kind: "api-key" } });
  expect(
    engineConfigurationInput({ id, expectedRevision: 1, name: "Owned", model: "new-model" }, true),
  ).not.toHaveProperty("authentication");
  expect(() =>
    engineConfigurationInput({
      id,
      name: "Owned",
      model: "model",
      baseUrl: "https://user:key@example.com",
      authentication: { kind: "none" },
    }),
  ).toThrow("服务地址");
  expect(() =>
    engineConfigurationInput({
      id,
      name: "Owned",
      model: "model",
      baseUrl: "https://api.example.com",
      authentication: { kind: "api-key", key: "fixture", command: "never run" },
    }),
  ).toThrow("desktop");
});

it("keeps Claude settings capabilities separate and rejects Codex-only or credential-helper inputs", () => {
  const configPath = "/tmp/settings.json",
    id = "abcdef12-1234-4123-8123-abcdef123456";
  expect(claudeImportInput({ configPath }, new Set([configPath]))).toEqual({ configPath });
  expect(() => claudeImportInput({ configPath, authPath: "/tmp/oauth.json" }, new Set([configPath]))).toThrow();
  expect(() => claudeImportInput({ configPath }, new Set())).toThrow("picker");
  const input = {
    id,
    engine: "claude",
    name: "Claude",
    model: "claude-sonnet-4-6",
    baseUrl: "https://provider.example",
    authentication: { kind: "api-key", key: "fixture-key" },
  };
  expect(engineConfigurationInput(input)).toMatchObject({ engine: "claude" });
  expect(() => engineConfigurationInput({ ...input, reasoningEffort: "high" })).toThrow("Claude");
  expect(() => engineConfigurationInput({ ...input, authentication: { kind: "none" } })).toThrow("Claude");
  expect(
    engineConfigurationInput(
      { id, engine: "claude", name: "Claude", model: "claude-opus-4-6", expectedRevision: 1 },
      true,
    ),
  ).not.toHaveProperty("authentication");
  expect(engineConfigurationTarget({ id, engine: "claude" })).toEqual({ id, engine: "claude" });
  expect(() => engineConfigurationTarget({ id, engine: "other" })).toThrow();
  expect(agentInput({ id: "claude", engine: "claude" }).engine).toBe("claude");
});

it("authorizes ChatGPT auth imports only from native-picked files and binds confirmation to the selected config", () => {
  const id = "00000000-0000-4000-8000-000000000001",
    other = "00000000-0000-4000-8000-000000000002",
    previewId = "00000000-0000-4000-8000-000000000003",
    input = { id, expectedRevision: 1, authPath: "/selected/auth.json" };
  expect(chatgptAuthImportInput(input, new Set([input.authPath]))).toEqual(input);
  for (const bad of [
    { ...input, authPath: "/arbitrary/auth.json" },
    { ...input, expectedRevision: 0 },
    { ...input, token: "must-not-pass" },
  ]) {
    try {
      chatgptAuthImportInput(bad, new Set([input.authPath]));
      throw new Error("should reject");
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 400 });
    }
  }
  const authorized = new Map([[previewId, id]]);
  expect(chatgptAuthConfirmationInput({ id, previewId }, authorized)).toEqual({ id, previewId });
  expect(() => chatgptAuthConfirmationInput({ id: other, previewId }, authorized)).toThrow("预览");
  expect(() => chatgptAuthConfirmationInput({ id, previewId: other }, authorized)).toThrow("预览");
});
