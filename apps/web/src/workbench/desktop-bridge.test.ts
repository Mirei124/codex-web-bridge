import { expect, it, vi } from "vitest";
import type { DesktopBridgeWire, DesktopResult } from "@cwb/desktop-contracts";
import type { CronPlan } from "@cwb/runtime-core";
import { connectDesktopBridge } from "./desktop-bridge";
import { CronClient } from "./features/cron/client";
const copied = <T>(value: DesktopResult<T>): DesktopResult<T> => JSON.parse(JSON.stringify(value));
it("reconstructs classification in the renderer after plain data crosses the bridge", async () => {
  const wire = {
    steerMessage: vi.fn(async () => copied({ ok: false, message: "Target ended", statusCode: 409 })),
  } as unknown as DesktopBridgeWire;
  const bridge = connectDesktopBridge(wire);
  await expect(
    bridge.steerMessage({
      id: "s",
      conversationId: "c",
      executionId: "e",
      attempt: 1,
      nativeTurnId: "t",
      input: "hello",
    }),
  ).rejects.toMatchObject({ message: "Target ended", statusCode: 409 });
  const unknown = connectDesktopBridge({
    steerMessage: async () => copied({ ok: false, message: "Unknown transport outcome" }),
  } as unknown as DesktopBridgeWire);
  await expect(unknown.steerMessage({} as never)).rejects.not.toHaveProperty("statusCode");
});
it("allows correction after a serialized 400 without pinning the invalid Cron intent", async () => {
  const create = vi.fn(async (input: { id: string; expression: string }): Promise<DesktopResult<CronPlan>> =>
    input.expression === "0 9"
      ? copied({ ok: false, message: "Cron 表达式必须包含 5 或 6 个字段", statusCode: 400 })
      : copied({ ok: true, value: { id: input.id } as CronPlan }),
  );
  const wire = {
    createCronPlan: create,
    cronSnapshot: async () => copied({ ok: true, value: { timezone: "UTC", ready: true, plans: [], runs: [] } }),
  } as unknown as DesktopBridgeWire;
  const client = new CronClient(connectDesktopBridge(wire));
  client.draft = { ...client.draft, expression: "0 9" };
  await expect(client.create()).rejects.toMatchObject({ statusCode: 400 });
  expect(client.getSnapshot().pending).toBeUndefined();
  client.draft = { ...client.draft, expression: "0 9 * * *" };
  await client.create();
  expect(create.mock.calls[1]![0].expression).toBe("0 9 * * *");
});
it("passes event subscriptions through without treating cleanup as a Promise result", () => {
  const cleanup = vi.fn(),
    subscribe = vi.fn(() => cleanup),
    listener = vi.fn();
  const bridge = connectDesktopBridge({ onState: subscribe } as unknown as DesktopBridgeWire);
  expect(bridge.onState(listener)).toBe(cleanup);
  expect(subscribe).toHaveBeenCalledWith(listener);
});
it("keeps resource CAS failures classified across the wire and retains unknown I/O outcomes", async () => {
  const wire = {
    selectAgentResources: async () => copied({ ok: false, message: "清单已变化", statusCode: 409 }),
    createSkillResource: async () => copied({ ok: false, message: "结果未确认", statusCode: 503 }),
  } as unknown as DesktopBridgeWire;
  const bridge = connectDesktopBridge(wire);
  await expect(
    bridge.selectAgentResources({ agentId: "a", expectedRevision: 0, resourceIds: [] }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await expect(
    bridge.createSkillResource({ id: "fixture", name: "Skill", sourceRoot: "/selected" }),
  ).rejects.toMatchObject({ statusCode: 503 });
});

it("preserves remote outcome envelopes and isolated-world rejection classification without parsing messages", async () => {
  const input = {
      hostId: "h",
      instanceId: "i",
      requestId: "r",
      execution: { id: "e", conversationId: "c", input: "body" },
    },
    operation = {
      requestId: "r",
      hostId: "h",
      instanceId: "i",
      action: "sendMessage",
      target: "e",
      requestHash: "a".repeat(64),
      state: "unknown",
      createdAt: "2026-11-11T00:00:00.000Z",
      updatedAt: "2026-11-11T00:00:00.000Z",
    };
  const send = vi.fn(async () =>
      copied({ ok: true as const, value: { operation, state: { hostId: "h", phase: "unknown" } } }),
    ),
    bridge = connectDesktopBridge({
      sendRemoteMessage: send,
      previewRemoteHost: async () =>
        copied({ ok: false, message: "Choose the SSH identity with its dedicated picker", statusCode: 400 }),
    } as unknown as DesktopBridgeWire);
  expect(await bridge.sendRemoteMessage(input)).toMatchObject({ operation: { state: "unknown" } });
  expect(send).toHaveBeenCalledWith(input);
  await expect(bridge.previewRemoteHost({} as never)).rejects.toMatchObject({ statusCode: 400 });
});
it("preserves browser navigation unknown outcomes and fixed takeover identities without retry", async () => {
  const navigateBrowserPanel = vi.fn(async () => copied({ ok: false as const, message: "navigation result unknown" }));
  const takeOverBrowser = vi.fn(async () => copied({ ok: false as const, message: "stale lease", statusCode: 409 }));
  const bridge = connectDesktopBridge({ navigateBrowserPanel, takeOverBrowser } as unknown as DesktopBridgeWire);
  const request = {
    panelNonce: "panel",
    ticket: "ticket",
    id: "navigation",
    expectedTakeoverId: "takeover",
    expectedRevision: 3,
    navigation: { kind: "reload" as const },
  };
  await expect(bridge.navigateBrowserPanel(request)).rejects.not.toHaveProperty("statusCode");
  expect(navigateBrowserPanel).toHaveBeenCalledOnce();
  expect(navigateBrowserPanel).toHaveBeenCalledWith(request);
  await expect(
    bridge.takeOverBrowser({ agentId: "a", id: "takeover", expectedRevision: 2, expectedLeaseId: "lease" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(takeOverBrowser).toHaveBeenCalledOnce();
});

it("keeps independent local management CAS/errors across the isolated wire without inventing write rejection", async () => {
  const wire = {
    localServerCommand: async () => copied({ ok: false, message: "实例变化，未发送停止", statusCode: 409 }),
    localServerInstall: async () => copied({ ok: false, message: "原复制回执未知" }),
  } as unknown as DesktopBridgeWire;
  const bridge = connectDesktopBridge(wire);
  await expect(
    bridge.localServerCommand({ requestId: "id", installId: "install", action: "stop", expectedInstanceId: "old" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await expect(bridge.localServerInstall({ previewId: "preview", requestId: "id" })).rejects.not.toHaveProperty(
    "statusCode",
  );
});

it("preserves worker first-message results and safe classification through the copied preload envelope", async () => {
  const input = {
    hostId: "h",
    instanceId: "i",
    requestId: "r",
    id: "r",
    conversationId: "c",
    executionId: "e",
    input: "first",
    preferencesRevision: 0,
  };
  const operation = {
    requestId: "r",
    hostId: "h",
    instanceId: "i",
    action: "startConversation",
    target: "r",
    requestHash: "a".repeat(64),
    state: "unknown",
    createdAt: "now",
    updatedAt: "now",
  };
  const start = vi.fn(async () =>
    copied({ ok: true as const, value: { operation, state: { hostId: "h", phase: "unknown" } } }),
  );
  const bridge = connectDesktopBridge({
    startRemoteConversation: start,
    saveRemoteWorkbenchPreferences: async () =>
      copied({ ok: false, message: "Invalid directory capability", statusCode: 400 }),
    renameRemoteConversation: async () => copied({ ok: false, message: "Title revision changed", statusCode: 409 }),
    remoteConversationStartReceipt: async () => copied({ ok: false, message: "Connection outcome unknown" }),
    remoteWorkbenchPreferences: async () =>
      copied({
        ok: true,
        value: {
          preferences: { revision: 2, defaultAgentId: "worker-agent", defaultCwd: "/worker", onboardingHandled: true },
          nativeDefaults: { codexConfig: "/worker/codex", codexAuth: "/worker/auth", claudeConfig: "/worker/claude" },
        },
      }),
  } as unknown as DesktopBridgeWire);
  expect(await bridge.startRemoteConversation(input)).toMatchObject({ operation: { state: "unknown" } });
  expect(start).toHaveBeenCalledWith(input);
  await expect(bridge.saveRemoteWorkbenchPreferences({} as never)).rejects.toMatchObject({ statusCode: 400 });
  await expect(bridge.renameRemoteConversation({} as never)).rejects.toMatchObject({ statusCode: 409 });
  await expect(bridge.remoteConversationStartReceipt({} as never)).rejects.not.toHaveProperty("statusCode");
  expect(await bridge.remoteWorkbenchPreferences({ hostId: "h", instanceId: "i" })).toMatchObject({
    preferences: { defaultCwd: "/worker" },
  });
});
