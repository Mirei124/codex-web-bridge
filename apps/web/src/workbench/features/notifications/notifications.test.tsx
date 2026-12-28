import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ClientNotification, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { StoredPendingRequest } from "@cwb/runtime-core";
import { Workbench } from "../../Workbench";
import { emptySnapshot, makeBridge, deferred } from "../../test-bridge";
import { BrowserNotificationGate, notificationCardVisible } from "./browser";

const request: StoredPendingRequest = {
  kind: "approval",
  executionId: "execution",
  conversationId: "conversation",
  requestId: 42,
  attempt: 1,
  nativeTurnId: "turn",
  method: "item/commandExecution/requestApproval",
  state: "pending",
  params: { command: "sensitive-command" },
};
const snapshot = (): RuntimeSnapshot => ({
  ...emptySnapshot(),
  agents: [{ id: "agent", name: "私有 Agent", engine: "codex" as const }],
  conversations: [{ id: "conversation", agentId: "agent", cwd: "/tmp/private", title: "私有会话" }],
});
const show = async (kind: "electron" | "dashboard", initial = snapshot()) => {
  const { bridge, emit } = makeBridge(initial);
  let click: ((id: string) => void) | undefined;
  const native = vi.fn<(notification: ClientNotification) => Promise<void>>().mockResolvedValue(undefined);
  render(
    <Workbench
      clientKind={kind}
      bridge={{
        ...bridge,
        showClientNotification: native,
        onClientNotificationClick(listener) {
          click = listener;
          return () => {
            click = undefined;
          };
        },
      }}
    />,
  );
  await screen.findByRole("heading", { name: "客户端通知" });
  return { bridge, emit, native, click: (id: string) => click?.(id) };
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "#/welcome");
});

it("Electron defaults on, sends only source/type, opens the original request using a fresh snapshot and never answers it", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const { bridge, emit, native, click } = await show("electron");
  expect(screen.getByRole("switch", { name: "系统通知" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "执行完成时也提醒" })).not.toBeChecked();
  act(() => emit({ sequence: 1, event: { type: "request.pending", conversationId: request.conversationId, request } }));
  expect(native).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    kind: "approval",
    sourceLabel: "主 Server",
  });
  bridge.snapshot.mockResolvedValue({ ...snapshot(), sequence: 2, pending: [request] });
  act(() => click(native.mock.calls[0][0].id));
  const card = (await screen.findByRole("button", { name: "允许本次" })).closest(".request-block");
  await waitFor(() => expect(card).toHaveFocus());
  expect(bridge.snapshot.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(bridge.respond).not.toHaveBeenCalled();
});

it("Electron opts in to execution completion only and handles a request already resolved by another client", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const { bridge, emit, native, click } = await show("electron");
  const execution = {
    id: "execution",
    conversationId: "conversation",
    agentId: "agent",
    input: "private input",
    status: "completed" as const,
    attempts: 1,
  };
  act(() =>
    emit({ sequence: 1, event: { type: "execution.stored", conversationId: execution.conversationId, execution } }),
  );
  expect(native).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("switch", { name: "执行完成时也提醒" }));
  act(() =>
    emit({
      sequence: 2,
      event: {
        type: "execution.stored",
        conversationId: execution.conversationId,
        execution: { ...execution, id: "second" },
      },
    }),
  );
  expect(native).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    kind: "completed",
    sourceLabel: "主 Server",
  });
  act(() => emit({ sequence: 3, event: { type: "request.pending", conversationId: request.conversationId, request } }));
  bridge.snapshot.mockResolvedValue({ ...snapshot(), sequence: 4 });
  act(() => click(native.mock.calls[1][0].id));
  expect(await screen.findByText("原请求已处理或不再等待处理。")).toBeVisible();
  expect(screen.queryByRole("button", { name: "允许本次" })).not.toBeInTheDocument();
  expect(bridge.respond).not.toHaveBeenCalled();
});

it("Dashboard never requests permission on mount, and a user denial leaves it off", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const notice = vi.fn();
  const permission = deferred<NotificationPermission>();
  const requestPermission = vi.fn(() => permission.promise);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("Notification", Object.assign(notice, { permission: "default", requestPermission }));
  Object.defineProperty(navigator, "locks", { value: { request: vi.fn() }, configurable: true });
  const { emit, native } = await show("dashboard");
  const toggle = screen.getByRole("switch", { name: "系统通知" });
  expect(toggle).not.toBeChecked();
  expect(requestPermission).not.toHaveBeenCalled();
  act(() => emit({ sequence: 1, event: { type: "request.pending", conversationId: request.conversationId, request } }));
  expect(notice).not.toHaveBeenCalled();
  expect(native).not.toHaveBeenCalled();
  expect(toggle).toHaveAccessibleDescription(/收到审批或提问时提醒/);
  fireEvent.click(screen.getByText("系统通知"));
  expect(toggle).toBeDisabled();
  expect(toggle).not.toBeChecked();
  fireEvent.click(screen.getByText("系统通知"));
  expect(requestPermission).toHaveBeenCalledOnce();
  await act(async () => permission.resolve("denied"));
  expect(await screen.findByText(/浏览器已禁止通知/)).toBeVisible();
  expect(toggle).toBeDisabled();
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(toggle).not.toBeChecked();
  Reflect.deleteProperty(navigator, "locks");
});

it("two tabs atomically dedupe and a visible exact source in one tab suppresses them both", async () => {
  let queue = Promise.resolve();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request(_key: string, operation: () => void) {
        queue = queue.then(operation);
        return queue;
      },
    },
  });
  const first = new BrowserNotificationGate(() => false);
  let visible = false;
  const second = new BrowserNotificationGate(() => visible);
  try {
    const send = vi.fn();
    const target = { key: "request", conversationId: "conversation", source: "source" };
    await Promise.all([first.deliver(target, send), second.deliver(target, send)]);
    expect(send).toHaveBeenCalledOnce();
    send.mockClear();
    visible = true;
    await first.deliver({ ...target, key: "visible" }, send);
    expect(send).not.toHaveBeenCalled();
  } finally {
    first.close();
    second.close();
    Reflect.deleteProperty(navigator, "locks");
  }
});

it("foreground card suppression requires the device, request, and real viewport intersection", () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const approval = document.createElement("details");
  const card = document.createElement("summary");
  approval.append(card);
  document.body.append(approval);
  card.dataset.pendingTarget = "request";
  card.dataset.pendingSource = "source";
  card.dataset.pendingConversation = "conversation";
  const bounds = new DOMRect(10, 10, 10, 10);
  vi.spyOn(card, "getClientRects").mockReturnValue([bounds] as unknown as DOMRectList);
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(bounds);
  const target = { key: "request", conversationId: "conversation", source: "source" };
  expect(notificationCardVisible(target)).toBe(true);
  expect(notificationCardVisible({ ...target, source: "worker" })).toBe(false);
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -100, 10, 10));
  expect(notificationCardVisible(target)).toBe(false);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(bounds);
  expect(notificationCardVisible(target)).toBe(false);
  approval.remove();
});

it("discovers a fresh Worker request while the workbench is hidden and opens the exact Worker", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const { bridge } = makeBridge(snapshot());
  const target = { hostId: "worker", instanceId: "worker-instance" };
  bridge.remoteHosts.mockResolvedValue([
    {
      id: target.hostId,
      name: "构建设备",
      hostname: "fixture.test",
      apiOrigin: "https://fixture.test",
      remotePort: 43123,
      port: 22,
      username: "user",
      authentication: "ssh-agent",
      node: "/usr/bin/node",
      serverEntry: "/server/cli.js",
      dataDir: "/data",
      tokenFile: "/token",
      revision: 1,
      hostKeySha256: "SHA256:fixture",
    },
  ]);
  bridge.remoteHostState.mockResolvedValue({
    hostId: target.hostId,
    phase: "connected",
    runtime: { instanceId: target.instanceId, role: "worker", phase: "ready", healthy: true, cron: "suspended" },
  });
  bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => ({ agentId, configurationId: null }));
  let worker = snapshot();
  bridge.remoteSnapshot.mockImplementation(async () => ({ ...target, snapshot: worker }));
  let click: ((id: string) => void) | undefined;
  const native = vi.fn<(notification: ClientNotification) => Promise<void>>().mockResolvedValue(undefined);
  render(
    <Workbench
      bridge={{
        ...bridge,
        showClientNotification: native,
        onClientNotificationClick(listener) {
          click = listener;
          return () => {
            click = undefined;
          };
        },
      }}
    />,
  );
  await waitFor(() => expect(bridge.remoteSnapshot).toHaveBeenCalledWith(target));
  worker = { ...worker, sequence: 1, pending: [request] };
  await waitFor(
    () =>
      expect(native).toHaveBeenCalledExactlyOnceWith({
        id: expect.any(String),
        kind: "approval",
        sourceLabel: "构建设备",
      }),
    { timeout: 4500 },
  );
  act(() => click?.(native.mock.calls[0][0].id));
  const card = (await screen.findByRole("button", { name: "允许本次" })).closest(".request-block");
  await waitFor(() => expect(card).toHaveFocus());
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.respondRemote).not.toHaveBeenCalled();
}, 6500);

it("explains why plain HTTP Dashboard cannot enable browser notifications", async () => {
  window.history.replaceState(null, "", "#/preferences");
  vi.stubGlobal("isSecureContext", false);
  await show("dashboard");
  expect(screen.getByRole("switch", { name: "系统通知" })).toBeDisabled();
  expect(screen.getByText(/需要 HTTPS/)).toBeVisible();
});

it("Dashboard asks on enable, sends approved native questions via the browser, and follows a click", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const alerts: { title: string; body: string; onclick?: () => void; close(): void }[] = [];
  class MockNotification {
    static permission: NotificationPermission = "default";
    static requestPermission = vi.fn(async () => (MockNotification.permission = "granted"));
    body: string;
    onclick?: () => void;
    close = vi.fn();
    constructor(
      readonly title: string,
      options: { body: string },
    ) {
      this.body = options.body;
      alerts.push(this);
    }
  }
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("Notification", MockNotification);
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async (_key: string, operation: () => void) => operation() },
  });
  const { bridge, emit, native } = await show("dashboard");
  const toggle = screen.getByRole("switch", { name: "系统通知" });
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toBeChecked());
  const question: StoredPendingRequest = {
    ...request,
    kind: "input",
    method: "item/tool/requestUserInput",
    params: { questions: [{ id: "question", question: "私有提问" }] },
  };
  act(() =>
    emit({
      sequence: 1,
      event: { type: "request.pending", conversationId: question.conversationId, request: question },
    }),
  );
  await waitFor(() => expect(alerts).toHaveLength(1));
  expect(alerts[0]).toMatchObject({ title: "原生提问", body: "主 Server" });
  expect(native).not.toHaveBeenCalled();
  bridge.snapshot.mockResolvedValue({ ...snapshot(), sequence: 2, pending: [question] });
  const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
  act(() => alerts[0].onclick?.());
  const card = (await screen.findByLabelText("私有提问")).closest(".request-block");
  await waitFor(() => expect(card).toHaveFocus());
  expect(focus).toHaveBeenCalledOnce();
  expect(bridge.respond).not.toHaveBeenCalled();
  Reflect.deleteProperty(navigator, "locks");
});

it("projects Agent takeover into the pending source card and sends only the notification type and device", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const { bridge, emit, native, click } = await show("electron");
  const takeover: import("@cwb/runtime-core").BrowserTakeoverRequest = {
    id: "takeover-id",
    agentId: "agent",
    owner: { leaseId: "lease", executionId: "execution", conversationId: "conversation", attempt: 1 },
    reason: "仅在应用内显示的原因",
    state: "pending",
  };
  act(() =>
    emit({
      sequence: 1,
      event: { type: "browser.takeover-request", conversationId: takeover.owner.conversationId, request: takeover },
    }),
  );
  expect(await screen.findByRole("button", { name: "待处理 1 项" })).toBeVisible();
  expect(native).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    kind: "takeover",
    sourceLabel: "主 Server",
  });
  bridge.snapshot.mockResolvedValue({ ...snapshot(), sequence: 2, browserTakeoverRequests: [takeover] });
  act(() => click(native.mock.calls[0][0].id));
  const card = (await screen.findByRole("heading", { name: "浏览器接管请求" })).closest(".request-block");
  await waitFor(() => expect(card).toHaveFocus());
  expect(screen.getByText(takeover.reason)).toBeVisible();
  expect(screen.queryByRole("button", { name: "打开浏览器处理" })).not.toBeInTheDocument();
  expect(bridge.takeOverBrowser).not.toHaveBeenCalled();
  act(() =>
    emit({
      sequence: 3,
      event: {
        type: "browser.takeover-request",
        conversationId: takeover.owner.conversationId,
        request: { ...takeover, state: "accepted" },
      },
    }),
  );
  expect(screen.queryByRole("heading", { name: "浏览器接管请求" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "待处理 1 项" })).not.toBeInTheDocument();
});

it("applies the current group mute to completed notifications while the group page is closed", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const initial = snapshot();
  initial.conversations.push({
    id: "group-session",
    agentId: "agent",
    cwd: "/tmp/private",
    purpose: { kind: "group-member", groupId: "g", memberId: "member" },
  });
  const { bridge, emit, native } = await show("electron", initial);
  const row = {
    group: { id: "g", name: "合成群", revision: 1, mode: "mentions" as const, paused: false },
    preferences: { muted: true, archived: false, pinned: false, readThrough: 0 },
    unread: 3,
    members: [],
    running: false,
    pending: true,
  };
  bridge.groupSidebar.mockResolvedValue([row]);
  fireEvent.click(screen.getByRole("switch", { name: "执行完成时也提醒" }));
  const execution = {
    id: "group-completion",
    conversationId: "group-session",
    agentId: "agent",
    status: "completed" as const,
    input: "synthetic",
    attempts: 1,
  };
  await act(async () =>
    emit({ sequence: 1, event: { type: "execution.stored", conversationId: execution.conversationId, execution } }),
  );
  expect(native).not.toHaveBeenCalled();
  expect(bridge.groupSidebar).toHaveBeenCalledOnce();
  act(() =>
    emit({
      sequence: 2,
      event: {
        type: "request.pending",
        conversationId: execution.conversationId,
        request: { ...request, conversationId: execution.conversationId, executionId: execution.id },
      },
    }),
  );
  expect(native).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    kind: "approval",
    sourceLabel: "主 Server",
  });
  expect(bridge.groupSidebar).toHaveBeenCalledOnce();

  bridge.groupSidebar.mockResolvedValue([{ ...row, preferences: { ...row.preferences, muted: false } }]);
  await act(async () =>
    emit({
      sequence: 3,
      event: {
        type: "execution.stored",
        conversationId: execution.conversationId,
        execution: { ...execution, id: "group-next-completion" },
      },
    }),
  );
  expect(native.mock.calls.map(([notice]) => notice.kind)).toEqual(["approval", "completed"]);
  expect(bridge.groupSidebar).toHaveBeenCalledTimes(2);
});

it("discards a deferred group completion after preferences are disabled while leaving private completion immediate", async () => {
  window.history.replaceState(null, "", "#/preferences");
  const initial = snapshot();
  initial.conversations.push({
    id: "coordinated",
    agentId: "agent",
    cwd: "/tmp/private",
    purpose: { kind: "group-member", groupId: "g", memberId: "member" },
  });
  const { bridge, emit, native } = await show("electron", initial);
  const response = deferred<Awaited<ReturnType<typeof bridge.groupSidebar>>>();
  bridge.groupSidebar.mockReturnValueOnce(response.promise);
  fireEvent.click(screen.getByRole("switch", { name: "执行完成时也提醒" }));
  const complete = (sequence: number, conversationId: string, id: string) =>
    emit({
      sequence,
      event: {
        type: "execution.stored",
        conversationId,
        execution: { id, conversationId, agentId: "agent", status: "completed", input: "private", attempts: 1 },
      },
    });
  act(() => complete(1, "coordinated", "held-group"));
  expect(bridge.groupSidebar).toHaveBeenCalledOnce();
  act(() => complete(2, "conversation", "ordinary"));
  expect(native.mock.calls.map(([notice]) => notice.kind)).toEqual(["completed"]);
  fireEvent.click(screen.getByRole("switch", { name: "执行完成时也提醒" }));
  await act(async () =>
    response.resolve([
      {
        group: { id: "g", name: "测试群", revision: 1, mode: "mentions", paused: false },
        preferences: { muted: false, archived: false, pinned: false, readThrough: 0 },
        unread: 0,
        running: false,
        pending: false,
        members: [],
      },
    ]),
  );
  expect(native).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("switch", { name: "执行完成时也提醒" }));
  expect(native).toHaveBeenCalledOnce();
});
