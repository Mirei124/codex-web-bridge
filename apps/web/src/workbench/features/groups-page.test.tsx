import { useState } from "react";
import { afterEach, beforeAll, afterAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { GroupSnapshot } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../test-bridge";
import { GroupsClient, creationProof } from "./groups-client";
import { GroupsPage } from "./groups-page";
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
const rangeBounds = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
});
afterAll(() => {
  if (rangeRects) Object.defineProperty(Range.prototype, "getClientRects", rangeRects);
  else Reflect.deleteProperty(Range.prototype, "getClientRects");
  if (rangeBounds) Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeBounds);
  else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
});
afterEach(cleanup);
function refreshGroups() {
  fireEvent.keyDown(screen.getByRole("button", { name: "更多群聊操作" }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "读取群聊状态" }));
}
function chooseLocalMember() {
  fireEvent.click(screen.getByRole("button", { name: "助手一 · 本机" }));
}
function chooseDetailTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}
function pasteGroupText(field: HTMLElement, text: string, html = "") {
  fireEvent.paste(field, { clipboardData: { getData: (type: string) => (type === "text/plain" ? text : html) } });
}
async function mentionMember(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: "提及成员或文件" }));
  fireEvent.click(await screen.findByRole("button", { name }));
}
const makeGroup = (id = "g"): GroupSnapshot => ({
  group: {
    id,
    name: id === "g" ? "设计群" : "其他群",
    mode: "mentions",
    revision: 1,
    paused: false,
    rounds: { epochId: "epoch", used: 0, manualPaused: false, limitPaused: false },
  },
  members: [{ id: "member", groupId: id, agentId: "a", conversationId: "group-conv", completedThrough: 0 }],
  messages: [],
  deliveries: [],
  capabilities: { localMentions: true, crossDevice: true, memberTools: true, automaticRouting: true },
});
function setup(
  initial: string | null = "g",
  onBrowser?: (agentId: string) => void,
  includeRemote = false,
  remountOnSelect = false,
) {
  const workspace: ReturnType<typeof emptySnapshot> = {
      ...emptySnapshot(),
      agents: [{ id: "a", engine: "codex", name: "助手一", avatar: "🐼" }],
      conversations: [
        {
          id: "group-conv",
          agentId: "a",
          cwd: "/tmp/chosen",
          purpose: { kind: "group-member" as const, groupId: "g", memberId: "member" },
        },
      ],
    },
    { bridge } = makeBridge(workspace),
    groups: Record<string, GroupSnapshot> = { g: makeGroup(), other: makeGroup("other") };
  if (includeRemote)
    groups.g = {
      ...groups.g!,
      members: [
        ...groups.g!.members,
        {
          id: "remote",
          groupId: "g",
          agentId: "remote-agent",
          conversationId: "remote-conv",
          completedThrough: 0,
          remote: {
            hostId: "host",
            bindingId: "binding",
            setupRequestId: "setup",
            setupIntentHash: "hash",
            coordinatorId: "coordinator",
            cwd: "/tmp",
            instanceId: "instance",
            state: "ready",
          },
        },
      ],
    };
  bridge.groups.mockImplementation(async () => Object.values(groups).map((value) => value.group));
  bridge.groupSnapshot.mockImplementation(async (id) => groups[id]);
  bridge.snapshot.mockResolvedValue(workspace);
  const client = new GroupsClient(bridge),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    onDevices = vi.fn();
  function View() {
    const [selected, onSelect] = useState<string | undefined>(initial ?? undefined),
      [active, setActive] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setActive((value) => !value)}>
          切换群页显示
        </button>
        <GroupsPage
          key={remountOnSelect ? (selected ?? "none") : undefined}
          client={client}
          bridge={bridge}
          devices={devices}
          snapshot={workspace}
          active={active}
          ready
          instanceId="test-runtime"
          selected={selected}
          onSelect={onSelect}
          onDevices={onDevices}
          onBrowser={onBrowser}
        />
      </>
    );
  }
  render(<View />);
  return { bridge, groups, workspace, client, devices, onDevices };
}
it("groups @ candidates by source and retains ordered paths without silently selecting recipients", async () => {
  const f = setup("g", undefined, true);
  f.bridge.groupSearchPaths.mockImplementation(async ({ conversationId }) => ({
    scope: {
      conversationId,
      cwd: `/${conversationId}`,
      root: `/${conversationId}`,
      scopeId: (conversationId === "group-conv" ? "a" : "b").repeat(64),
    },
    entries: [{ kind: "file", path: "nested/same.txt" }],
    partial: false,
  }));
  await screen.findByRole("heading", { name: "设计群" });
  const field = screen.getByRole("textbox", { name: "群消息" });
  expect(field.closest('[data-slot="input-group"]')).not.toBeNull();
  expect(screen.getByRole("button", { name: "发送群消息" })).toHaveAttribute("aria-label", "发送群消息");
  fireEvent.click(screen.getByRole("button", { name: "添加文件或目录" }));
  const matches = await screen.findByRole("group", { name: "按成员工作目录查找" });
  expect(matches.closest("[data-composer-floating]")).not.toBeNull();
  expect(matches.closest("form")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "查找成员或文件" }), { target: { value: "same" } });
  fireEvent.click(within(matches).getByRole("button", { name: "查找 助手一 · 本机 的目录" }));
  fireEvent.click(await screen.findByRole("button", { name: "文件 · nested/same.txt" }));
  expect(field.querySelectorAll('[data-kind="member"]')).toHaveLength(0);
  await waitFor(() => expect(field.querySelectorAll('[data-kind="path"]')).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "添加文件或目录" }));
  const again = await screen.findByRole("group", { name: "按成员工作目录查找" });
  fireEvent.click(within(again).getByRole("button", { name: /查找 remote-agent/ }));
  fireEvent.change(screen.getByRole("searchbox", { name: "查找成员或文件" }), { target: { value: "same" } });
  fireEvent.click(await screen.findByRole("button", { name: "文件 · nested/same.txt" }));
  expect(field.querySelectorAll('[data-kind="member"]')).toHaveLength(0);
  expect(f.bridge.groupSearchPaths.mock.calls.map(([item]) => item.conversationId)).toEqual([
    "group-conv",
    "remote-conv",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "其他群" }));
  await screen.findByRole("heading", { name: "其他群" });
  expect(screen.getByRole("textbox", { name: "群消息" }).querySelectorAll('[data-kind="path"]')).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "设计群" }));
  await screen.findByRole("heading", { name: "设计群" });
  const restored = await screen.findByRole("textbox", { name: "群消息" });
  expect(restored.querySelectorAll('[data-kind="path"]')).toHaveLength(2);
  await mentionMember("@ 助手一 · 本机");
  await mentionMember(/@ remote-agent/);
  pasteGroupText(restored, "compare the references");
  fireEvent.keyDown(restored, { key: "Enter", isComposing: true, keyCode: 229 });
  fireEvent.keyDown(restored, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(restored, { key: "Enter", shiftKey: true });
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  f.bridge.postGroupMessage.mockRejectedValueOnce(new Error("lost receipt"));
  fireEvent.click(screen.getByRole("button", { name: "发送群消息" }));
  const check = await screen.findByRole("button", { name: "核对原消息" });
  const intent = f.bridge.postGroupMessage.mock.calls[0][0];
  expect(intent).toMatchObject({
    mentions: ["member", "remote"],
    paths: [
      { memberId: "member", conversationId: "group-conv", path: "nested/same.txt" },
      { memberId: "remote", conversationId: "remote-conv", path: "nested/same.txt" },
    ],
  });
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: intent.id,
        groupId: "g",
        author: "user",
        text: intent.text,
        mentions: intent.mentions,
        mentionRanges: intent.mentionRanges,
        sequence: 1,
        createdAt: "2026-12-09T00:00:00Z",
      },
    ],
  };
  f.bridge.groupMessageProof.mockResolvedValueOnce({ accepted: true });
  fireEvent.click(check);
  await screen.findByText("已找到原消息，没有重新发送。");
  expect(f.bridge.groupMessageProof).toHaveBeenCalledExactlyOnceWith(intent);
  expect(f.bridge.postGroupMessage).toHaveBeenCalledOnce();
  expect(screen.getByRole("textbox", { name: "群消息" }).querySelectorAll("[data-kind=path]")).toHaveLength(0);
});

it("reads only the selected original group execution and submits public steering separately from mentions", async () => {
  const f = setup();
  const defaultTraceRead = f.bridge.conversationTraces.getMockImplementation()!;
  f.bridge.conversationTraces.mockImplementation(async (scope) => {
    const page = await defaultTraceRead(scope);
    if (scope.contextAttempt !== 1) return page;
    return {
      ...page,
      context: {
        attempt: 1,
        engine: "codex",
        applicationPrompt: false,
        limited: false,
        attemptInfo: {
          cwd: "/tmp/group-fixture",
          startedAt: "2026-12-09T00:00:00.000Z",
          finishedAt: "2026-12-09T00:00:01.200Z",
          state: "completed",
          nativeStarted: true,
          memoryIncluded: false,
        },
      },
    };
  });
  f.workspace.executions = [
    {
      id: "old-e",
      conversationId: "group-conv",
      agentId: "a",
      status: "failed",
      attempts: 1,
      input: "old trace",
      error: "tool failed",
    },
    {
      id: "run-e",
      conversationId: "group-conv",
      agentId: "a",
      status: "running",
      attempts: 1,
      input: "live trace",
      nativeTurnId: "turn",
    },
  ];
  const base = { groupId: "g", memberId: "member", conversationId: "group-conv" };
  f.groups.g = {
    ...f.groups.g,
    messages: ["previous", "current"].map((id, i) => ({
      id,
      groupId: "g",
      sequence: i + 1,
      author: "user",
      text: id,
      mentions: ["member"],
      createdAt: "2026-12-09T00:00:00Z",
    })),
    deliveries: [
      {
        ...base,
        id: "prior",
        executionId: "old-e",
        triggerMessageId: "previous",
        state: "failed",
        error: "tool failed",
      },
      {
        ...base,
        id: "running",
        executionId: "run-e",
        triggerMessageId: "current",
        state: "active",
        requests: { pendingInput: true, answeredInput: false, pendingApproval: false },
      },
    ],
  };
  f.workspace.pending = [
    {
      executionId: "run-e",
      conversationId: "group-conv",
      requestId: "approval",
      method: "item/commandExecution/requestApproval",
      state: "pending",
      attempt: 1,
      nativeTurnId: "turn",
      params: { command: "echo group" },
    },
  ];
  await f.client.reload("g");
  const row = (await screen.findByText("current")).closest("li")!;
  fireEvent.click(screen.getByRole("button", { name: /运行动态.*1 位成员/ }));
  const active = screen.getByRole("list", { name: "当前群执行" });
  expect(within(active).getByText(/消息 #2 · 待你回答/)).toBeVisible();
  expect(within(active).queryByText(/echo group/)).toBeNull();
  fireEvent.click(within(active).getByRole("button", { name: "去处理 · 消息 #2" }));
  const groupAside = screen.getByRole("complementary", { name: "群成员与设置" });
  expect(within(groupAside).getByRole("tab", { name: "协作" })).toHaveAttribute("aria-selected", "true");
  expect(within(groupAside).getByText("当前投递")).toBeVisible();
  const card = groupAside.querySelector<HTMLElement>("[data-slot=confirmation][data-pending-target]")!;
  await waitFor(() => expect(card).toHaveFocus());
  expect(within(card).getByRole("button", { name: "允许本次" })).toBeVisible();
  fireEvent.click(within(groupAside).getByRole("button", { name: "返回群消息" }));
  const openExecution = async () => {
    fireEvent.click(within(row).getByRole("button", { name: /查看执行详情/ }));
    return screen.findByRole("complementary", { name: "执行详情" });
  };
  const firstExecution = await openExecution();
  fireEvent.click(within(firstExecution).getByRole("button", { name: "打开本轮待办" }));
  await waitFor(() => expect(groupAside.querySelector("[data-slot=confirmation][data-pending-target]")).toHaveFocus());
  expect(screen.getByText("本机执行与授权").closest("details")).toHaveAttribute("open");
  expect(within(row).getByText(/待你回答/)).toBeInTheDocument();
  fireEvent.click(within(groupAside).getByRole("button", { name: "返回群消息" }));
  const executionPane = await openExecution();
  fireEvent.click(within(executionPane).getByRole("button", { name: "查看本轮执行" }));
  await waitFor(() =>
    expect(f.bridge.conversationTraces).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "group-conv",
        executionId: "run-e",
      }),
    ),
  );
  expect(f.bridge.conversationTraces.mock.calls.every(([scope]) => scope.executionId === "run-e")).toBe(true);
  expect(within(executionPane).getByText("live trace", { selector: "pre" })).toBeInTheDocument();
  expect(screen.queryByText("old trace")).not.toBeInTheDocument();
  expect(f.bridge.conversationTraces.mock.calls.every(([scope]) => scope.contextAttempt === undefined)).toBe(true);
  const engineInfo = within(executionPane).getByText("本轮引擎信息").closest("details")!;
  engineInfo.open = true;
  fireEvent(engineInfo, new Event("toggle"));
  expect(await within(engineInfo).findByText("主回合总耗时：1.20 s")).toBeVisible();
  expect(f.bridge.conversationTraces).toHaveBeenCalledWith(
    expect.objectContaining({ conversationId: "group-conv", executionId: "run-e", contextAttempt: 1 }),
  );

  f.bridge.steerGroupDelivery.mockImplementationOnce(async (intent) => {
    f.groups.g = {
      ...f.groups.g,
      messages: [
        ...f.groups.g.messages,
        {
          id: intent.id,
          groupId: "g",
          sequence: 3,
          author: "user",
          text: intent.input,
          steeringDeliveryId: "running",
          causeMessageId: "current",
          mentions: [],
          createdAt: "2026-12-09T00:00:00Z",
        },
      ],
    };
    return { ...intent, state: "accepted", executionId: "run-e", conversationId: "group-conv" };
  });
  fireEvent.change(within(executionPane).getByRole("textbox", { name: "公开插话" }), {
    target: { value: "@正文是插话" },
  });
  fireEvent.click(within(executionPane).getByRole("button", { name: "插话到本轮" }));
  await screen.findByText(/公开插话 · 原消息 #2/);
  expect(f.bridge.steerGroupDelivery).toHaveBeenCalledWith(
    expect.objectContaining({
      groupId: "g",
      deliveryId: "running",
      attempt: 1,
      nativeTurnId: "turn",
      input: "@正文是插话",
    }),
  );
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  fireEvent.click(within(executionPane).getByRole("button", { name: "停止本轮执行" }));
  await waitFor(() => expect(f.bridge.cancelExecution).toHaveBeenCalledExactlyOnceWith("run-e"));
});
it("quotes a departed member without swallowing the draft or retargeting the reply", async () => {
  const f = setup();
  f.groups.g = {
    ...f.groups.g,
    formerMembers: [{ ...f.groups.g.members[0], id: "departed", alias: "原成员", departedAt: "2026-12-09T00:00:00Z" }],
    messages: [
      {
        id: "original",
        groupId: "g",
        sequence: 1,
        author: "member",
        memberId: "departed",
        authorName: "原成员",
        text: "保留这句",
        mentions: [],
        createdAt: "2026-12-09T00:00:00Z",
      },
    ],
  };
  await f.client.reload("g");
  fireEvent.click(await screen.findByRole("button", { name: "回复消息 #1" }));
  const textbox = screen.getByRole("textbox", { name: "群消息" });
  pasteGroupText(textbox, "我的回复");
  expect(screen.getByRole("button", { name: "发送群消息" })).toBeDisabled();
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "移除提及 原成员" }));
  f.bridge.postGroupMessage.mockRejectedValueOnce(new Error("回执丢失"));
  fireEvent.click(screen.getByRole("button", { name: "发送群消息" }));
  const check = await screen.findByRole("button", { name: "核对原消息" });
  const intent = f.bridge.postGroupMessage.mock.calls[0][0];
  expect(intent).toMatchObject({ text: "我的回复", mentions: [], quoteMessageId: "original" });
  f.groups.g = {
    ...f.groups.g,
    messages: [
      ...f.groups.g.messages,
      {
        id: intent.id,
        groupId: "g",
        sequence: 2,
        author: "user",
        text: intent.text,
        mentions: intent.mentions,
        mentionRanges: intent.mentionRanges,
        quote: { messageId: "original", sequence: 1, authorName: "原成员", text: "保留这句" },
        createdAt: "2026-12-09T00:00:00Z",
      },
    ],
  };
  fireEvent.click(check);
  await screen.findByText("已找到原消息，没有重新发送。");
  expect(f.bridge.postGroupMessage).toHaveBeenCalledOnce();
});
it("uses explicit inline member IDs, ignores textual @ and IME confirmation, and recovers unknown messages by read proof only", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  const textbox = screen.getByRole("textbox", { name: "群消息" });
  pasteGroupText(textbox, "中文 @只是正文", '<span data-kind="member" data-id="member">@只是正文</span>');
  fireEvent.keyDown(textbox, { key: "Enter", code: "Enter", isComposing: true });
  fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  await mentionMember("@ 助手一 · 本机");
  f.bridge.postGroupMessage.mockRejectedValueOnce(new Error("回执丢失"));
  fireEvent.click(screen.getByRole("button", { name: "发送群消息" }));
  await screen.findByRole("button", { name: "核对原消息" });
  const intent = f.bridge.postGroupMessage.mock.calls[0][0];
  expect(intent).toMatchObject({ groupId: "g", mentions: ["member"] });
  expect(intent.text).toContain("中文 @只是正文");
  expect(intent.text).toContain("@助手一");
  expect(intent.text).toContain("\n");
  expect(textbox).toHaveAttribute("aria-readonly", "true");
  fireEvent.click(screen.getByRole("button", { name: "其他群" }));
  await screen.findByRole("heading", { name: "其他群" });
  expect(screen.getByRole("textbox", { name: "群消息" }).textContent).toBe("");
  pasteGroupText(screen.getByRole("textbox", { name: "群消息" }), "其他草稿");
  fireEvent.click(screen.getByRole("button", { name: "设计群" }));
  await screen.findByRole("heading", { name: "设计群" });
  expect(screen.getByRole("textbox", { name: "群消息" })).toHaveTextContent("中文 @只是正文");
  expect(screen.getByRole("button", { name: "移除提及 助手一" })).toBeDisabled();
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: intent.id,
        groupId: "g",
        sequence: 1,
        author: "user",
        text: intent.text,
        mentions: intent.mentions,
        mentionRanges: intent.mentionRanges,
        createdAt: "2026-11-12T00:00:00Z",
      },
    ],
  };
  fireEvent.click(screen.getByRole("button", { name: "核对原消息" }));
  await screen.findByText("已找到原消息，没有重新发送。");
  expect(f.bridge.postGroupMessage).toHaveBeenCalledOnce();
  expect(screen.getByRole("textbox", { name: "群消息" }).textContent).toBe("");
});
it("locks a known create acknowledgement when follow-up GET fails and verifies the original identity without another POST", async () => {
  const f = setup(null);
  f.bridge.createGroup.mockImplementation(async (input) => {
    const value: GroupSnapshot = {
      ...makeGroup(input.id),
      group: { ...makeGroup(input.id).group, name: input.name },
      members: [],
    };
    f.groups[input.id] = value;
    return value;
  });
  fireEvent.click(screen.getByRole("button", { name: "新建群聊" }));
  fireEvent.click(await screen.findByRole("button", { name: "下一步" }));
  fireEvent.change(screen.getByLabelText("群名称"), { target: { value: "远端专用群" } });
  f.bridge.groupSnapshot.mockRejectedValueOnce(new Error("读取暂时失败"));
  fireEvent.click(screen.getByRole("button", { name: "创建群聊" }));
  await screen.findByRole("button", { name: "核对原群创建结果" });
  expect(screen.getByRole("button", { name: "创建群聊" })).toBeDisabled();
  expect(screen.getByLabelText("群名称")).toHaveValue("远端专用群");
  const intent = f.bridge.createGroup.mock.calls[0][0];
  f.bridge.groupSnapshot.mockRejectedValueOnce(Object.assign(Error("temporary 404"), { statusCode: 404 }));
  fireEvent.click(screen.getByRole("button", { name: "核对原群创建结果" }));
  expect(await screen.findByText(/无法核对原群聊/)).toBeVisible();
  expect(screen.getByRole("button", { name: "创建群聊" })).toBeDisabled();
  expect(f.bridge.createGroup).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "核对原群创建结果" }));
  await screen.findByRole("heading", { name: "远端专用群" });
  expect(f.bridge.createGroup).toHaveBeenCalledOnce();
  expect(intent.members).toEqual([]);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "群消息" })).toHaveFocus());
});
it("requires exact local members and actual cwd for creation proof", () => {
  const snapshot = makeGroup(),
    intent = {
      id: "g",
      name: "设计群",
      members: [{ id: "member", agentId: "a", conversationId: "group-conv", cwd: "/chosen" }],
    },
    conversations = [{ id: "group-conv", agentId: "a", cwd: "/chosen" }];
  expect(creationProof(snapshot, intent, conversations)).toBe(true);
  expect(() =>
    creationProof(
      {
        ...snapshot,
        members: [...snapshot.members, { ...snapshot.members[0], id: "extra", agentId: "b", conversationId: "extra" }],
      },
      intent,
      conversations,
    ),
  ).toThrow("不同");
  expect(() => creationProof(snapshot, intent, [{ ...conversations[0], cwd: "/different" }])).toThrow("不同");
});
it("keeps unsaved routing across a pause and requires explicit comparison on CAS conflict", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  chooseDetailTab("设置");
  fireEvent.change(screen.getByLabelText("回复模式"), { target: { value: "assistant" } });
  fireEvent.change(screen.getByLabelText("群助理"), { target: { value: "member" } });
  f.bridge.setGroupPaused.mockImplementation(async () => {
    f.groups.g = {
      ...f.groups.g,
      group: {
        ...f.groups.g.group,
        revision: 2,
        paused: true,
        rounds: { ...f.groups.g.group.rounds!, used: 25, manualPaused: true },
      },
    };
    return f.groups.g.group;
  });
  chooseDetailTab("协作");
  fireEvent.click(screen.getByRole("button", { name: "暂停后续派发" }));
  await screen.findByRole("button", { name: "解除手动暂停" });
  const progress = screen.getByRole("progressbar", { name: "自动协作回合" });
  expect(progress).toHaveAttribute("aria-valuemax", "50");
  expect(progress).toHaveAttribute("aria-valuenow", "25");
  expect(progress.querySelector('[data-slot="progress-indicator"]')).toHaveStyle("transform: translateX(-50%)");
  chooseDetailTab("设置");
  expect(screen.getByLabelText("回复模式")).toHaveValue("assistant");
  f.bridge.configureGroupRouting.mockRejectedValueOnce(Object.assign(new Error("群配置已变化"), { statusCode: 409 }));
  fireEvent.click(screen.getByRole("button", { name: "保存回复模式" }));
  await screen.findByRole("button", { name: "已比较，保留模式草稿" });
  expect(f.bridge.configureGroupRouting.mock.calls[0][0]).toMatchObject({
    expectedRevision: 1,
    mode: "assistant",
    assistantMemberId: "member",
  });
  expect(screen.getByLabelText("回复模式")).toHaveValue("assistant");
  fireEvent.click(screen.getByRole("button", { name: "已比较，保留模式草稿" }));
  f.bridge.configureGroupRouting.mockImplementation(async (input) => {
    f.groups.g = {
      ...f.groups.g,
      group: { ...f.groups.g.group, mode: input.mode, assistantMemberId: input.assistantMemberId, revision: 3 },
    };
    return f.groups.g.group;
  });
  fireEvent.click(screen.getByRole("button", { name: "保存回复模式" }));
  await waitFor(() => expect(f.bridge.configureGroupRouting).toHaveBeenCalledTimes(2));
  expect(f.bridge.configureGroupRouting.mock.calls[1][0].expectedRevision).toBe(2);
});
it("keeps manual pause separate from limit continuation and never treats unknown as cached completion", async () => {
  const f = setup();
  f.groups.g = {
    ...f.groups.g,
    group: {
      ...f.groups.g.group,
      paused: true,
      rounds: { epochId: "e", used: 50, manualPaused: true, limitPaused: true },
    },
  };
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: "trigger",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "trigger",
        mentions: ["member"],
        createdAt: "now",
      },
    ],
  };
  f.groups.g = {
    ...f.groups.g,
    deliveries: [
      {
        id: "delivery",
        groupId: "g",
        memberId: "member",
        executionId: "execution",
        triggerMessageId: "trigger",
        state: "unknown",
        error: "原执行待核对",
      },
    ],
  };
  await screen.findByRole("heading", { name: "设计群" });
  refreshGroups();
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  chooseDetailTab("协作");
  await screen.findByRole("button", { name: "继续自动协作，增加50回合" });
  const progress = screen.getByRole("progressbar", { name: "自动协作回合" });
  expect(progress).toHaveAttribute("aria-valuemax", "50");
  expect(progress).toHaveAttribute("aria-valuenow", "50");
  expect(progress.querySelector('[data-slot="progress-indicator"]')).toHaveStyle("transform: translateX(-0%)");
  expect(screen.getByText("trigger").closest('[data-slot="bubble-content"]')).not.toBeNull();
  expect(screen.getByRole("button", { name: "继续自动协作，增加50回合" })).toBeDisabled();
  const trigger = screen.getByText("trigger").closest("li")!;
  fireEvent.click(within(trigger).getByRole("button", { name: /查看执行详情/ }));
  expect(
    within(await screen.findByRole("complementary", { name: "执行详情" })).getByText("原执行待核对"),
  ).toBeVisible();
  expect(f.bridge.continueGroup).not.toHaveBeenCalled();
});
it("preserves history scroll on new messages and provides an explicit jump instead of pulling the reader", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: "first",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "历史内容".repeat(300),
        mentions: [],
        createdAt: "now",
      },
    ],
  };
  refreshGroups();
  await screen.findByText("历史内容".repeat(300));
  const list = screen.getByRole("list", { name: "群消息记录" });
  Object.defineProperty(list, "scrollHeight", { value: 1200, configurable: true });
  Object.defineProperty(list, "clientHeight", { value: 200, configurable: true });
  list.scrollTop = 100;
  fireEvent.scroll(list);
  fireEvent.click(screen.getByRole("button", { name: "切换群页显示" }));
  list.scrollTop = 0;
  fireEvent.scroll(list);
  // FlexLayout can make the renewed panel visible after the layout effect.
  Object.defineProperty(list, "scrollHeight", { value: 0, configurable: true });
  Object.defineProperty(list, "clientHeight", { value: 0, configurable: true });
  fireEvent.click(screen.getByRole("button", { name: "切换群页显示" }));
  expect(list.scrollTop).toBe(100);
  fireEvent.scroll(list);
  Object.defineProperty(list, "scrollHeight", { value: 1200, configurable: true });
  Object.defineProperty(list, "clientHeight", { value: 200, configurable: true });
  f.groups.g = {
    ...f.groups.g,
    messages: [
      ...f.groups.g.messages,
      {
        id: "new",
        groupId: "g",
        sequence: 2,
        author: "member",
        memberId: "member",
        text: "新的回复",
        mentions: [],
        createdAt: "now",
      },
    ],
  };
  refreshGroups();
  await screen.findByText("新的回复");
  expect(list.scrollTop).toBe(100);
  const anchor = document.getElementById("group-message-first")!;
  let precedingHeight = 0;
  vi.spyOn(anchor, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 80 + precedingHeight - list.scrollTop, 200, 800),
  );
  vi.spyOn(document.getElementById("group-message-new")!, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 880 + precedingHeight - list.scrollTop, 200, 50),
  );
  fireEvent.scroll(list);
  precedingHeight = 140;
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: "older",
        groupId: "g",
        sequence: 0,
        author: "user",
        text: "更早的记录",
        mentions: [],
        createdAt: "now",
      },
      ...f.groups.g.messages,
    ],
  };
  refreshGroups();
  await screen.findByText("更早的记录");
  expect(list.scrollTop).toBe(240);
  expect(anchor.getBoundingClientRect().top).toBe(-20);
  fireEvent.click(screen.getByRole("button", { name: "有新消息，跳到最新" }));
  expect(list.scrollTop).toBeGreaterThan(240);
  f.groups.g = {
    ...f.groups.g,
    messages: [
      ...f.groups.g.messages,
      {
        id: "following",
        groupId: "g",
        sequence: 3,
        author: "member",
        memberId: "member",
        text: "继续跟随",
        mentions: [],
        createdAt: "now",
      },
    ],
  };
  Object.defineProperty(list, "scrollHeight", { value: 1600, configurable: true });
  refreshGroups();
  await screen.findByText("继续跟随");
  expect(list.scrollTop).toBe(1600);
  expect(screen.queryByRole("button", { name: "有新消息，跳到最新" })).not.toBeInTheDocument();
});
it("hides historical delivery errors after reconciliation succeeds while keeping current failures visible", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  const error = "远端群投递暂不可确认，请连接后只读核对；不会自动重发。";
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: "recovered-trigger",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "恢复执行",
        mentions: ["member"],
        createdAt: "now",
      },
    ],
    deliveries: [
      {
        id: "recovered-delivery",
        groupId: "g",
        memberId: "member",
        executionId: "recovered-execution",
        triggerMessageId: "recovered-trigger",
        state: "unknown",
        error,
      },
    ],
  };
  refreshGroups();
  const row = (await screen.findByText("恢复执行")).closest("li")!;
  fireEvent.click(await within(row).findByRole("button", { name: /1 项待核对/ }));
  let details = await screen.findByRole("complementary", { name: "执行详情" });
  expect(within(details).getByText(error)).toBeVisible();
  expect(within(row).queryByText(error)).toBeNull();
  for (const state of ["active", "completed"] as const) {
    f.groups.g = { ...f.groups.g, deliveries: [{ ...f.groups.g.deliveries[0], state }] };
    refreshGroups();
    if (state === "completed") {
      await waitFor(() => expect(within(row).queryByRole("button", { name: /查看执行详情/ })).toBeNull());
      fireEvent.click(within(details).getByRole("button", { name: "返回群消息" }));
      fireEvent.contextMenu(within(row).getByText("恢复执行"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "执行详情" }));
      details = await screen.findByRole("complementary", { name: "执行详情" });
      expect(within(within(details).getByRole("list", { name: "原消息的成员投递" })).getByText("已完成")).toBeVisible();
    } else await within(within(details).getByRole("list", { name: "原消息的成员投递" })).findByText("已入队 / 执行中");
    await waitFor(() => expect(within(details).queryByText(error)).toBeNull());
    expect(f.groups.g.deliveries[0].error).toBe(error);
  }
  f.groups.g = { ...f.groups.g, deliveries: [{ ...f.groups.g.deliveries[0], state: "failed", error: "当前执行失败" }] };
  refreshGroups();
  expect(await within(details).findByText("当前执行失败")).toBeVisible();
  expect(within(row).queryByText("当前执行失败")).toBeNull();
});

it("offers the shared local browser only for local group members", async () => {
  const onBrowser = vi.fn();
  setup("g", onBrowser, true);
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  chooseLocalMember();
  await waitFor(() => expect(screen.getByRole("button", { name: "查看浏览器" })).toBeInTheDocument());
  expect(screen.getAllByRole("button", { name: "查看浏览器" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "查看浏览器" }));
  expect(onBrowser).toHaveBeenCalledWith("a");
  fireEvent.click(screen.getByRole("button", { name: "返回成员列表" }));
  fireEvent.click(screen.getByRole("button", { name: /remote-agent ·/ }));
  expect(screen.queryByRole("button", { name: "查看浏览器" })).not.toBeInTheDocument();
});

it("manages the original member from the group page and preserves a stale selected identity for explicit removal", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  await mentionMember("@ 助手一 · 本机");
  pasteGroupText(screen.getByRole("textbox", { name: "群消息" }), "保留草稿");
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  chooseLocalMember();
  fireEvent.click(screen.getByText("管理 助手一"));
  const form = screen.getByRole("form", { name: "群成员资料" });
  fireEvent.change(within(form).getByLabelText("群内别名"), { target: { value: "群助手" } });
  fireEvent.change(within(form).getByLabelText("群内职责"), { target: { value: "审阅" } });
  f.bridge.manageGroupMember.mockImplementationOnce(async () => {
    const original = f.groups.g;
    const member = { ...original.members[0], alias: "群助手", duty: "审阅" };
    return (f.groups.g = { ...original, group: { ...original.group, revision: 2 }, members: [member] });
  });
  fireEvent.click(within(form).getByRole("button", { name: "保存成员资料" }));
  await waitFor(() =>
    expect(f.bridge.manageGroupMember).toHaveBeenCalledWith({
      groupId: "g",
      action: "edit",
      expectedRevision: 1,
      memberId: "member",
      alias: "群助手",
      duty: "审阅",
      paused: false,
    }),
  );
  expect(await screen.findByRole("button", { name: "移除提及 助手一" })).toBeVisible();
  expect(f.client.draft("test-runtime", "g").mentions).toEqual(["member"]);

  const current = f.groups.g;
  f.groups.g = {
    ...current,
    group: { ...current.group, revision: 3 },
    formerMembers: [{ ...current.members[0], departedAt: "2026-12-09T06:00:00Z" }],
    members: [{ ...current.members[0], id: "fresh-member", conversationId: "fresh-conversation" }],
  };
  await f.client.reload("g");
  const remove = await screen.findByRole("button", { name: "移除提及 助手一" });
  expect(screen.getByText("请先移除已离群成员的提及，再发送。")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "群消息" })).toHaveTextContent("保留草稿");
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "发送群消息" }));
  await waitFor(() =>
    expect(f.bridge.postGroupMessage).toHaveBeenCalledWith(expect.objectContaining({ mentions: [] })),
  );
});

it("shows the original dispatch summary status and focuses the one published reply", async () => {
  const f = setup();
  const published = {
    id: "dispatch",
    groupId: "g",
    sequence: 1,
    author: "member" as const,
    memberId: "member",
    text: "Delegated question",
    mentions: ["member"],
    createdAt: "2026-12-09T00:00:00Z",
  };
  f.groups.g = {
    ...f.groups.g,
    messages: [published],
    summaries: [{ dispatchMessageId: published.id, state: "waiting" }],
  };
  await f.client.reload("g");
  await screen.findByText("汇总等待所有直接目标结束");
  expect(screen.queryByRole("button", { name: "查看汇总" })).not.toBeInTheDocument();
  f.groups.g = {
    ...f.groups.g,
    messages: [published, { ...published, id: "summary", sequence: 2, text: "Final answer", mentions: [] }],
    summaries: [{ dispatchMessageId: published.id, state: "completed", replyMessageId: "summary" }],
  };
  await f.client.reload("g");
  const dispatch = document.getElementById("group-message-dispatch")!;
  fireEvent.keyDown(dispatch, { key: "ContextMenu" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "执行详情" }));
  const detail = await screen.findByRole("complementary", { name: "执行详情" });
  const jump = within(detail).getByRole("button", { name: "查看汇总" });
  expect(within(detail).getByText("Delegated question")).toBeVisible();
  fireEvent.click(jump);
  expect(screen.getByText("Final answer").closest("li")).toHaveFocus();
});

it("uses the same stored animal image in the group member list and authored message", async () => {
  const f = setup();
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: "avatar-message",
        groupId: "g",
        sequence: 1,
        author: "member",
        memberId: "member",
        authorName: "助手一",
        text: "头像消息",
        mentions: [],
        createdAt: "2026-12-18T00:00:00Z",
      },
    ],
  };
  await f.client.reload("g");
  await screen.findByText("头像消息");
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  const avatar = document.querySelector("#group-message-avatar-message .agent-avatar img");
  expect(avatar).toBeTruthy();
  expect(
    screen.getByRole("complementary", { name: "群成员与设置" }).querySelector(".agent-avatar img"),
  ).toHaveAttribute("src", avatar!.getAttribute("src"));
});

it("keeps selected group and composer contents while returning from member management", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  expect(screen.getByRole("button", { name: "设计群" })).toHaveAttribute("aria-current", "page");
  const field = screen.getByRole("textbox", { name: "群消息" });
  pasteGroupText(field, "保留草稿");
  const toggle = screen.getByRole("button", { name: "群成员与设置" });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(screen.getByRole("button", { name: "返回群消息" }));
  expect(toggle).toHaveFocus();
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(field).toHaveTextContent("保留草稿");
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
});

it("associates controls with their own group when two group tabs are visible", async () => {
  setup();
  setup("other");
  await screen.findByRole("heading", { name: "设计群" });
  await screen.findByRole("heading", { name: "其他群" });
  const pages = screen.getAllByRole("region", { name: "群聊工作区" });
  expect(pages).toHaveLength(2);
  for (const page of pages) fireEvent.click(within(page).getByRole("button", { name: "群成员与设置" }));
  const modes = pages.map((page) => within(page).getByLabelText("回复模式"));
  expect(modes[0].id).not.toBe(modes[1].id);
  const hosts = pages.map((page) => within(page).getByLabelText("远端设备"));
  expect(hosts[0].id).not.toBe(hosts[1].id);
  fireEvent.change(modes[1], { target: { value: "assistant" } });
  expect(modes[0]).toHaveValue("mentions");
  expect(modes[1]).toHaveValue("assistant");
});

it("shows the real sidebar summary, prioritizes pending above running, and opens group settings", async () => {
  const { bridge, groups, client } = setup(null);
  bridge.groupSidebar.mockResolvedValue([
    {
      group: groups.g.group,
      preferences: { pinned: false, muted: false, archived: false, readThrough: 0 },
      latest: { author: "system", sequence: 9, createdAt: "2026-12-28T08:00:00Z", text: "已添加成员" },
      members: [{ agentId: "a", name: "助手一" }],
      unread: 0,
      running: false,
      pending: false,
    },
    {
      group: groups.other.group,
      preferences: { pinned: true, muted: true, archived: false, readThrough: 0 },
      latest: {
        author: "member",
        authorName: "助手一",
        sequence: 8,
        createdAt: "2026-12-26T08:00:00Z",
        text: "已**通过**核对",
      },
      members: [{ agentId: "a", name: "助手一" }],
      unread: 2,
      running: true,
      pending: true,
    },
  ]);
  await client.reload();
  const sidebar = within(screen.getByRole("complementary", { name: "群列表" }));
  const older = await sidebar.findByRole("button", { name: "其他群" });
  const newer = sidebar.getByRole("button", { name: "设计群" });
  expect(older.compareDocumentPosition(newer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(older).toHaveTextContent("助手一：已通过核对");
  expect(older).toHaveTextContent("待处理");
  expect(older).not.toHaveTextContent("运行中");
  expect(within(older).getByLabelText("2 条未读")).toHaveTextContent("•");
  expect(bridge.groupSnapshot).not.toHaveBeenCalled();

  fireEvent.contextMenu(older);
  fireEvent.click(screen.getByRole("menuitem", { name: "标为已读" }));
  await waitFor(() =>
    expect(bridge.updateGroupSidebar).toHaveBeenCalledWith({ groupId: "other", patch: { readThrough: 8 } }),
  );
  await waitFor(() => expect(older).toBeEnabled());
  fireEvent.contextMenu(newer);
  fireEvent.click(screen.getByRole("menuitem", { name: "群设置" }));
  expect(await screen.findByRole("button", { name: "返回群消息" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "设置" })).toHaveAttribute("aria-selected", "true");
});

it("keeps an initial system entry visible together with the empty-group introduction and composer", async () => {
  const { groups, client } = setup();
  groups.g = {
    ...groups.g,
    messages: [
      {
        id: "member-joined",
        groupId: "g",
        sequence: 4,
        author: "system",
        text: "成员已加入",
        createdAt: "2026-12-28T08:00:00Z",
        mentions: [],
      },
    ],
  };
  await client.reload("g");
  const messages = await screen.findByRole("list", { name: "群消息记录" });
  expect(within(messages).getByText("成员已加入")).toBeVisible();
  expect(within(messages).getByText(/还没有消息/)).toBeVisible();
  expect(screen.getByRole("form", { name: "发送群消息" })).toBeVisible();
});

it("keeps member edits mounted when switching the detail pane and closes via Escape", async () => {
  setup();
  const toggle = await screen.findByRole("button", { name: "群成员与设置" });
  fireEvent.click(toggle);
  const pane = screen.getByRole("complementary", { name: "群成员与设置" });
  chooseLocalMember();
  fireEvent.click(within(pane).getByText("管理 助手一"));
  const memberForm = within(pane).getByRole("form", { name: "群成员资料" });
  const alias = within(memberForm).getByRole("textbox", { name: "群内别名" });
  fireEvent.change(alias, { target: { value: "保留成员草稿" } });

  fireEvent.mouseDown(within(pane).getByRole("tab", { name: "协作" }), {
    button: 0,
  });
  expect(within(pane).getByRole("tabpanel", { name: "协作" })).toHaveTextContent("自动协作额度");
  expect(within(pane).queryByRole("textbox", { name: "群内别名" })).not.toBeInTheDocument();
  fireEvent.mouseDown(within(pane).getByRole("tab", { name: "成员" }), {
    button: 0,
  });
  expect(within(memberForm).getByRole("textbox", { name: "群内别名" })).toBe(alias);
  expect(alias).toHaveValue("保留成员草稿");
  fireEvent.keyDown(alias, { key: "Escape" });
  const row = within(pane).getByRole("button", { name: "助手一 · 本机" });
  expect(row).toHaveFocus();
  fireEvent.keyDown(row, { key: "Escape" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveFocus();
});

it("reaches Settings for an unopened group when the workbench replaces the previous tab component", async () => {
  setup("g", undefined, false, true);
  await screen.findByRole("heading", { name: "设计群" });
  const target = await screen.findByRole("button", { name: "其他群" });
  fireEvent.contextMenu(target);
  fireEvent.click(screen.getByRole("menuitem", { name: "群设置" }));
  expect(await screen.findByRole("heading", { name: "其他群" })).toBeVisible();
  expect(await screen.findByRole("tab", { name: "设置" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel", { name: "设置" })).toBeVisible();
});

it("opens an individual member, returns with Escape, and keeps the search and unsaved edit", async () => {
  const { bridge } = setup();
  bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "cfg" });
  bridge.engineConfigurations.mockResolvedValue([
    {
      id: "cfg",
      revision: 1,
      engine: "codex",
      name: "配置",
      model: "fixture-model",
      endpointOrigin: "http://localhost",
      authentication: "none",
    },
  ]);
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  const sidebar = screen.getByRole("complementary", { name: "群成员与设置" });
  const search = within(sidebar).getByRole("searchbox", { name: "搜索群成员" });
  fireEvent.change(search, { target: { value: "助手" } });
  const member = within(sidebar).getByRole("button", { name: "助手一 · 本机" });
  fireEvent.click(member);
  const back = within(sidebar).getByRole("button", { name: "返回成员列表" });
  expect(await within(sidebar).findByText("fixture-model")).toBeVisible();
  fireEvent.click(within(sidebar).getByText("管理 助手一"));
  const alias = within(within(sidebar).getByRole("form", { name: "群成员资料" })).getByRole("textbox", {
    name: "群内别名",
  });
  fireEvent.change(alias, { target: { value: "未保存昵称" } });
  fireEvent.keyDown(back, { key: "Escape" });
  expect(search).toHaveValue("助手");
  expect(member).toHaveFocus();
  fireEvent.click(member);
  expect(alias).toHaveValue("未保存昵称");
  expect(bridge.manageGroupMember).not.toHaveBeenCalled();
});

const groupPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=";
async function openGroupProfile() {
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  chooseDetailTab("设置");
  return within(screen.getByRole("form", { name: "群资料" }));
}

it("only reads after a lost group-profile receipt and applies the authoritative rename", async () => {
  const { bridge, groups } = setup();
  const form = await openGroupProfile();
  fireEvent.change(form.getByRole("textbox", { name: "群名称" }), { target: { value: "核对后显示" } });
  bridge.updateGroupProfile.mockImplementationOnce(async ({ profile }) => {
    groups.g = { ...groups.g, group: { ...groups.g.group, revision: 2, name: profile.name } };
    bridge.groupProfile.mockResolvedValue({
      name: profile.name,
      revision: 2,
      avatar: profile.avatar,
      lastRequestId: profile.requestId,
    });
    throw new Error("lost acknowledgement");
  });
  fireEvent.click(form.getByRole("button", { name: "保存群资料" }));
  const check = await form.findByRole("button", { name: "核对当前群资料" });
  expect(form.getByRole("button", { name: "保存群资料" })).toBeDisabled();
  fireEvent.click(check);
  expect(await screen.findByRole("heading", { name: "核对后显示" })).toBeVisible();
  expect(bridge.updateGroupProfile).toHaveBeenCalledOnce();
  expect(bridge.groupProfile).toHaveBeenCalledExactlyOnceWith("g");
});

it("keeps only edited profile fields when rebasing after a conflict", async () => {
  const { bridge, groups } = setup();
  const form = await openGroupProfile();
  const name = form.getByRole("textbox", { name: "群名称" });
  fireEvent.change(name, { target: { value: "我的群名" } });
  bridge.updateGroupProfile.mockRejectedValueOnce(Object.assign(Error("conflict"), { statusCode: 409 }));
  bridge.groupProfile.mockResolvedValue({ name: "另一端群名", revision: 3, avatar: groupPng });
  fireEvent.click(form.getByRole("button", { name: "保存群资料" }));
  fireEvent.click(await form.findByRole("button", { name: "核对当前群资料" }));
  expect(name).toHaveValue("我的群名");
  expect(bridge.updateGroupProfile).toHaveBeenCalledOnce();
  fireEvent.click(await form.findByRole("button", { name: "保留我的修改" }));
  bridge.updateGroupProfile.mockImplementationOnce(async ({ profile }) => {
    groups.g = { ...groups.g, group: { ...groups.g.group, name: profile.name, revision: 4 } };
    return { name: profile.name, revision: 4, avatar: profile.avatar, lastRequestId: profile.requestId };
  });
  fireEvent.click(form.getByRole("button", { name: "保存群资料" }));
  await screen.findByRole("heading", { name: "我的群名" });
  expect(bridge.updateGroupProfile.mock.calls[1][0]).toMatchObject({
    groupId: "g",
    profile: { name: "我的群名", expectedRevision: 3, avatar: groupPng },
  });
});

it("uses the new group revision for an untouched member and routing form", async () => {
  const { bridge, groups } = setup();
  const form = await openGroupProfile();
  bridge.updateGroupProfile.mockImplementationOnce(async ({ profile }) => {
    groups.g = { ...groups.g, group: { ...groups.g.group, name: profile.name, revision: 2 } };
    return { name: profile.name, revision: 2, avatar: profile.avatar, lastRequestId: profile.requestId };
  });
  fireEvent.change(form.getByRole("textbox", { name: "群名称" }), { target: { value: "群标题更新" } });
  fireEvent.click(form.getByRole("button", { name: "保存群资料" }));
  await screen.findByRole("heading", { name: "群标题更新" });
  chooseDetailTab("成员");
  chooseLocalMember();
  fireEvent.click(screen.getByText("管理 助手一"));
  const memberForm = within(screen.getByRole("form", { name: "群成员资料" }));
  expect(memberForm.queryByRole("button", { name: "已核对，保留我的编辑" })).toBeNull();
  fireEvent.change(memberForm.getByLabelText("群内别名"), { target: { value: "新别名" } });
  bridge.manageGroupMember.mockResolvedValueOnce(groups.g);
  fireEvent.click(memberForm.getByRole("button", { name: "保存成员资料" }));
  await waitFor(() =>
    expect(bridge.manageGroupMember).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: "g",
        memberId: "member",
        expectedRevision: 2,
        alias: "新别名",
      }),
    ),
  );
  chooseDetailTab("设置");
  fireEvent.change(screen.getByLabelText("回复模式"), { target: { value: "assistant" } });
  fireEvent.change(screen.getByLabelText("群助理"), { target: { value: "member" } });
  bridge.configureGroupRouting.mockResolvedValueOnce(groups.g.group);
  const saveMode = screen.getByRole("button", { name: "保存回复模式" });
  await waitFor(() => expect(saveMode).toBeEnabled());
  fireEvent.click(saveMode);
  await waitFor(() =>
    expect(bridge.configureGroupRouting).toHaveBeenCalledWith({
      groupId: "g",
      expectedRevision: 2,
      mode: "assistant",
      assistantMemberId: "member",
    }),
  );
});

it("prefers the group conversation model over the Agent and profile model", async () => {
  const { bridge, workspace, client } = setup();
  workspace.agents = [
    { ...workspace.agents[0], executionPreferences: { revision: 1, model: "agent-model", reasoningEffort: null } },
  ];
  workspace.conversations = [
    {
      ...workspace.conversations[0],
      executionPreferences: { revision: 1, model: "group-model", reasoningEffort: null },
    },
  ];
  await client.reload("g");
  fireEvent.click(await screen.findByRole("button", { name: "群成员与设置" }));
  chooseLocalMember();
  expect(await screen.findByText("group-model")).toBeVisible();
  expect(screen.queryByText("agent-model")).toBeNull();
  expect(bridge.agentEngineConfiguration).not.toHaveBeenCalled();
});

it("searches only public messages in the selected group and can return from a result to the latest", async () => {
  const { groups, client } = setup();
  groups.g = {
    ...groups.g,
    messages: [
      {
        id: "first",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "无关正文".repeat(80) + "公开华南清单",
        mentions: [],
        createdAt: "2026-12-28T09:00:00Z",
      },
      {
        id: "latest",
        groupId: "g",
        sequence: 2,
        author: "member",
        text: "本群最新消息",
        mentions: [],
        createdAt: "2026-12-28T09:04:00Z",
      },
    ],
  };
  groups.other = {
    ...groups.other,
    messages: [
      {
        id: "other-only",
        groupId: "other",
        sequence: 3,
        author: "member",
        text: "其他群的华南清单",
        mentions: [],
        createdAt: "2026-12-28T09:05:00Z",
      },
    ],
  };
  await client.reload("g");
  const open = await screen.findByRole("button", { name: "搜索群消息" });
  fireEvent.click(open);
  const pane = screen.getByRole("complementary", { name: "搜索群消息" });
  const search = within(pane).getByRole("searchbox", { name: "搜索群消息正文" });
  fireEvent.change(search, { target: { value: "华南" } });
  const result = within(pane).getByRole("button", { name: /公开华南清单/ });
  expect(within(pane).queryByText("其他群的华南清单")).not.toBeInTheDocument();
  fireEvent.click(result);
  expect(screen.queryByRole("complementary", { name: "搜索群消息" })).not.toBeInTheDocument();
  expect(document.getElementById("group-message-first")).toHaveFocus();
  const back = screen.getByRole("button", { name: "返回最新消息" });
  fireEvent.click(back);
  expect(screen.queryByRole("button", { name: "返回最新消息" })).not.toBeInTheDocument();
});

it("uses one real group heading and preserves settings and composer drafts across search", async () => {
  const { groups, client } = setup();
  groups.g = {
    ...groups.g,
    group: { ...groups.g.group, paused: true },
    members: Array.from({ length: 5 }, (_, index) => ({
      ...groups.g.members[0],
      id: index ? `member-${index}` : "member",
    })),
  };
  await client.reload("g");
  const header = within((await screen.findByRole("heading", { name: "设计群" })).closest("header")!);
  expect(header.getByText("已暂停")).toBeVisible();
  expect(header.getByRole("button", { name: "查看全部 5 位群成员" })).toHaveTextContent("+1");
  expect(header.queryByText(/仅@|助理分派/)).not.toBeInTheDocument();
  const count = header.getByRole("button", { name: "查看 5 位群成员" });
  fireEvent.click(count);
  expect(screen.getByRole("tab", { name: "成员" })).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(screen.getByRole("complementary", { name: "群成员与设置" }), { key: "Escape" });
  expect(count).toHaveFocus();

  const composer = screen.getByRole("textbox", { name: "群消息" });
  pasteGroupText(composer, "线程草稿");
  const more = header.getByRole("button", { name: "当前群聊更多操作" });
  fireEvent.keyDown(more, { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "群设置" }));
  const details = screen.getByRole("form", { name: "群资料" });
  fireEvent.change(within(details).getByRole("textbox", { name: "群名称" }), { target: { value: "尚未保存" } });

  const search = header.getByRole("button", { name: "搜索群消息" });
  fireEvent.click(search);
  const searchPane = screen.getByRole("complementary", { name: "搜索群消息" });
  expect(screen.queryByRole("tablist", { name: "群详情分类" })).not.toBeInTheDocument();
  fireEvent.change(within(searchPane).getByRole("searchbox"), { target: { value: "不匹配" } });
  expect(within(searchPane).getByText("没有匹配的群消息。")).toBeVisible();
  fireEvent.keyDown(searchPane, { key: "Escape" });
  expect(search).toHaveFocus();
  fireEvent.keyDown(more, { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "群设置" }));
  const settings = screen.getByRole("tabpanel", { name: "设置" });
  expect(within(settings).getByRole("textbox", { name: "群名称" })).toHaveValue("尚未保存");
  expect(composer).toHaveTextContent("线程草稿");
});

it("groups adjacent historical Agent messages and reveals a folded public reply through search", async () => {
  const f = setup();
  const base = {
    groupId: "g",
    author: "member" as const,
    authorName: "历史署名",
    authorCwd: "/private/example",
    memberId: "member",
    mentions: [],
  };
  f.groups.g = {
    ...f.groups.g!,
    group: { ...f.groups.g!.group, mode: "assistant", assistantMemberId: "member" },
    messages: [
      {
        ...base,
        id: "first",
        sequence: 1,
        createdAt: "2026-12-27T10:00:00.000Z",
        routing: { mode: "assistant", assistantMemberId: "member" },
        text: "**重点** [外部文本](https://example.com) <script>示意</script>",
      },
      {
        ...base,
        id: "second",
        sequence: 2,
        createdAt: "2026-12-27T10:03:00.000Z",
        routing: { mode: "assistant", assistantMemberId: "member" },
        text: ["```sh", "echo 完整", "```", "", "```sh", "echo 合成文本; ".repeat(50), "```", "", "搜索边界标记"].join(
          "\n",
        ),
      },
      {
        ...base,
        id: "third",
        sequence: 3,
        createdAt: "2026-12-27T10:08:00.000Z",
        text: "间隔后重新显示署名",
      },
      {
        groupId: "g",
        id: "my-message",
        author: "user",
        sequence: 4,
        createdAt: "2026-12-27T10:09:00.000Z",
        mentions: [],
        text: "我的群聊正文",
      },
    ],
  };
  await screen.findByRole("heading", { name: "设计群" });
  refreshGroups();
  const timeline = await screen.findByRole("list", { name: "群消息记录" });
  const first = (await within(timeline).findByText("重点")).closest("li")!;
  expect(within(first).getByText("重点").tagName).toBe("STRONG");
  expect(within(first).getByText(/外部文本/)).toBeVisible();
  expect(within(first).queryByRole("link")).toBeNull();
  expect(first.querySelector("script")).toBeNull();
  expect(within(first).getByText("历史署名")).toBeVisible();
  expect(first.querySelector('[data-slot="bubble"]')).toHaveAttribute("data-variant", "incoming");
  const own = within(timeline).getByText("我的群聊正文").closest("li")!;
  expect(own.querySelector('[data-slot="bubble"]')).toHaveAttribute("data-variant", "outgoing");
  expect(own.querySelector('[data-slot="avatar"] img')).not.toBeNull();
  expect(within(own).queryByText("你")).toBeNull();
  expect(within(first).getByText("群助理")).toBeVisible();
  expect(within(timeline).getAllByText("历史署名")).toHaveLength(2);
  expect(within(timeline).queryByText(/private\/example/)).toBeNull();
  fireEvent.keyDown(first, { key: "ContextMenu" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "消息详情" }));
  const details = await screen.findByRole("complementary", { name: "消息详情" });
  expect(within(details).getByText("发布时署名 · 历史署名")).toBeVisible();
  expect(within(details).getByText("当前成员 · 助手一 · 本机")).toBeVisible();
  expect(within(details).getByText("执行目录 · /private/example")).toBeVisible();
  fireEvent.click(within(details).getByRole("button", { name: "返回群消息" }));
  expect(within(timeline).queryByText(/private\/example/)).toBeNull();
  expect(within(timeline).queryByText("搜索边界标记")).toBeNull();
  const target = document.getElementById("group-message-second")!;
  expect(within(target).getAllByRole("button", { name: "复制代码" })).toHaveLength(1);
  expect(target.querySelector("pre[data-language='sh']:not([data-slot])")).toHaveTextContent("echo 合成文本");
  const expand = within(timeline).getByRole("button", { name: "展开全文" });
  fireEvent.click(expand);
  const body = within(timeline).getByRole("group", { name: "消息正文" });
  expect(body).toHaveFocus();
  expect(within(target).getAllByRole("button", { name: "复制代码" })).toHaveLength(2);
  fireEvent.click(within(timeline).getByRole("button", { name: "收起全文" }));
  expect(expand).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "搜索群消息" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索群消息正文" }), {
    target: { value: "搜索边界标记" },
  });
  const scrollToStart = vi.fn();
  target.scrollIntoView = scrollToStart;
  Object.defineProperty(timeline, "clientHeight", { value: 200 });
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 600));
  fireEvent.click(await screen.findByRole("button", { name: /搜索边界标记/ }));
  expect(await within(timeline).findByText("搜索边界标记")).toBeVisible();
  expect(scrollToStart).toHaveBeenCalledWith({ block: "start" });
  expect(within(timeline).getByRole("button", { name: "收起全文" })).toBeVisible();
});

it("opens message actions from the keyboard and quotes a system message without changing recipients", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  f.groups.g = {
    ...f.groups.g!,
    messages: [
      {
        id: "system-note",
        sequence: 1,
        groupId: "g",
        author: "system",
        text: "系统公告",
        createdAt: "2026-12-27T12:00:00Z",
        mentions: [],
      },
    ],
  };
  refreshGroups();
  const row = (await screen.findByText("系统公告")).closest("li")!;
  fireEvent.keyDown(row, { key: "ContextMenu" });
  expect(await screen.findByRole("menuitem", { name: "引用" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "回复" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "引用" }));
  expect(screen.getByRole("textbox", { name: "群消息" })).toHaveFocus();
  expect(screen.getByRole("button", { name: /引用.*系统/ })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "群消息" }).querySelectorAll("[data-kind=member]")).toHaveLength(0);
});

it("copies selected public text or full Markdown and jumps from a quoted reply without mixing recipients", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    const f = setup();
    await screen.findByRole("heading", { name: "设计群" });
    const markdown = [
      "**结论**",
      "",
      "第一行",
      "第二行",
      "",
      "| 名称 | 状态 |",
      "| --- | --- |",
      "| 测试 | 通过 |",
      "",
      "完整正文".repeat(90),
    ].join("\n");
    f.groups.g = {
      ...f.groups.g!,
      messages: [
        {
          id: "source",
          groupId: "g",
          sequence: 1,
          author: "member",
          memberId: "member",
          authorName: "原署名",
          authorCwd: "/private/directory",
          text: markdown,
          mentions: [],
          createdAt: "2026-12-27T12:00:00Z",
        },
        {
          id: "quoted",
          groupId: "g",
          sequence: 2,
          author: "user",
          text: "这个引用有原文",
          mentions: [],
          quote: { messageId: "source", sequence: 1, authorName: "原署名", text: "结论" },
          createdAt: "2026-12-27T12:01:00Z",
        },
        {
          id: "missing-quote",
          groupId: "g",
          sequence: 3,
          author: "user",
          text: "这个引用已经缺失",
          mentions: [],
          quote: { messageId: "missing", sequence: 0, authorName: "另外一人", text: "旧摘要" },
          createdAt: "2026-12-27T12:02:00Z",
        },
      ],
    };
    refreshGroups();
    const body = await screen.findByText("结论", { selector: "strong" });
    const row = body.closest("li")!;
    const openMenu = () => fireEvent.contextMenu(body);
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制正文" }));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining("第一行\n第二行\n\n名称\t状态\n测试\t通过"));
    expect(writeText.mock.calls.at(-1)?.[0]).toContain("完整正文".repeat(90));
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(body);
    selection.removeAllRanges();
    selection.addRange(range);
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制正文" }));
    expect(writeText).toHaveBeenLastCalledWith("结论");
    await waitFor(() => expect(selection.toString()).toBe("结论"));
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制 Markdown" }));
    expect(writeText).toHaveBeenLastCalledWith(markdown);
    await waitFor(() => expect(selection.toString()).toBe("结论"));
    selection.removeAllRanges();

    fireEvent.click(within(row).getByRole("button", { name: "回复消息 #1" }));
    const mention = await screen.findByRole("button", { name: "移除提及 助手一" });
    expect(mention).toBeVisible();
    const atom = mention.closest("[data-token-id]")!;
    expect(within(atom as HTMLElement).getByText("@助手一")).toHaveClass("truncate");
    expect(mention.querySelector(".lucide-x")).not.toBeNull();
    expect(mention).toHaveClass("shrink-0");
    const composer = screen.getByRole("form", { name: "发送群消息" });
    expect(within(composer).getByRole("button", { name: /引用 #1 · 原署名/ })).toBeVisible();
    fireEvent.click(mention);
    expect(within(composer).getByRole("button", { name: /引用 #1 · 原署名/ })).toBeVisible();
    fireEvent.click(within(row).getByRole("button", { name: "回复消息 #1" }));
    fireEvent.click(within(composer).getByRole("button", { name: "移除引用" }));
    expect(await screen.findByRole("button", { name: "移除提及 助手一" })).toBeVisible();
    fireEvent.click(within(document.getElementById("group-message-quoted")!).getByRole("button", { name: /引用 #1/ }));
    expect(row).toHaveFocus();
    expect(row).toHaveAttribute("data-highlighted", "true");
    expect(screen.getByRole("button", { name: "返回最新消息" })).toBeVisible();
    const missing = document.getElementById("group-message-missing-quote")!;
    expect(within(missing).getByText("原消息不可用")).toBeVisible();
    expect(within(missing).queryByRole("button", { name: /引用 #0/ })).toBeNull();
    expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("opens the real composer member picker from its @ toolbar", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "提及成员或文件" }));
  expect(await screen.findByRole("button", { name: "@ 助手一 · 本机" })).toBeVisible();
});

it("selects a saved knowledge title from a later page, keeps it private, and checks the original lost receipt", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  f.bridge.knowledgeList.mockImplementation(async (input) => ({
    root: "/private/root",
    query: input?.query ?? "",
    documents: input?.offset
      ? [
          {
            id: "nested/saved",
            path: "/private/root/nested/saved.md",
            title: "项目核验指南",
            hash: "unchanged",
            excerpt: "private",
          },
        ]
      : [],
    diagnostics: [],
    total: 21,
    matched: 21,
    offset: input?.offset ?? 0,
    limit: 20,
    hasMore: !input?.offset,
  }));
  fireEvent.click(screen.getByRole("button", { name: "引用知识库" }));
  const search = await screen.findByRole("searchbox", { name: "搜索知识文档" });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "下一页" }));
  expect(search).toHaveFocus();
  fireEvent.click(await screen.findByRole("button", { name: "nested/saved.md" }));
  const shelf = screen.getByRole("list", { name: "私有知识库引用" });
  expect(within(shelf).getByText("项目核验指南")).toBeVisible();
  expect(within(shelf).getByRole("button", { name: "移除知识库引用 nested/saved.md" })).toBeVisible();
  const send = screen.getByRole("button", { name: "发送群消息" });
  expect(send).toBeEnabled();
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
  await mentionMember("@ 助手一 · 本机");
  f.bridge.postGroupMessage.mockRejectedValueOnce(new Error("lost acknowledgement"));
  fireEvent.click(send);
  const check = await screen.findByRole("button", { name: "核对原消息" });
  const intent = f.bridge.postGroupMessage.mock.calls[0][0];
  expect(intent).toEqual({
    groupId: "g",
    id: expect.any(String),
    text: "@助手一 ",
    mentions: ["member"],
    mentionRanges: [{ memberId: "member", start: 0, end: 4 }],
    knowledgeReferences: ["nested/saved.md"],
  });
  expect(f.client.draft("test-runtime", "g").knowledgeTitles).toEqual({ "nested/saved.md": "项目核验指南" });
  f.groups.g = {
    ...f.groups.g!,
    messages: [
      {
        id: intent.id,
        groupId: "g",
        sequence: 1,
        text: intent.text,
        mentions: intent.mentions,
        mentionRanges: intent.mentionRanges,
        author: "user",
        createdAt: "2026-12-28T00:00:00Z",
      },
    ],
  };
  f.bridge.groupMessageProof.mockResolvedValueOnce({ accepted: true });
  fireEvent.click(check);
  await screen.findByText("已找到原消息，没有重新发送。");
  expect(f.bridge.groupMessageProof).toHaveBeenCalledExactlyOnceWith(intent);
  expect(f.bridge.postGroupMessage).toHaveBeenCalledTimes(1);
  expect(f.client.draft("test-runtime", "g").knowledgeTitles).toBeUndefined();
  expect(screen.queryByRole("list", { name: "私有知识库引用" })).toBeNull();
});

it("opens routing settings from the composer and keeps a focusable return after saving", async () => {
  const f = setup();
  const button = await screen.findByRole("button", { name: "群消息设置" });
  fireEvent.keyDown(button, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "仅 @ 指派 · 设置回复模式" }));
  const routing = await screen.findByRole("combobox", { name: "回复模式" });
  await waitFor(() => expect(routing).toHaveFocus());
  expect(f.bridge.configureGroupRouting).not.toHaveBeenCalled();
  fireEvent.change(routing, { target: { value: "assistant" } });
  fireEvent.change(screen.getByRole("combobox", { name: "群助理" }), { target: { value: "member" } });
  f.bridge.configureGroupRouting.mockImplementationOnce(async () => {
    const group = { ...f.groups.g!.group, mode: "assistant" as const, assistantMemberId: "member", revision: 2 };
    f.groups.g = { ...f.groups.g!, group };
    return group;
  });
  fireEvent.click(screen.getByRole("button", { name: "保存回复模式" }));
  await waitFor(() =>
    expect(f.bridge.configureGroupRouting).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ groupId: "g", expectedRevision: 1, mode: "assistant", assistantMemberId: "member" }),
    ),
  );
  const panel = screen.getByRole("complementary", { name: "群成员与设置" });
  expect(panel).toHaveFocus();
  fireEvent.keyDown(panel, { key: "Escape" });
  expect(button).toHaveFocus();
});

it("cancels toolbar pickers without adding text and resets undo after successful send", async () => {
  const f = setup();
  const editor = await screen.findByRole("textbox", { name: "群消息" });
  for (const label of ["提及成员或文件", "添加文件或目录"]) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    const search = await screen.findByRole("searchbox", { name: "查找成员或文件" });
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(editor).toHaveFocus();
    expect(editor.textContent).toBe("");
    expect(screen.getByRole("button", { name: "发送群消息" })).toBeDisabled();
  }
  await mentionMember("@ 助手一 · 本机");
  await mentionMember("@ 助手一 · 本机");
  expect(screen.getAllByRole("button", { name: "移除提及 助手一" })).toHaveLength(2);
  expect(f.client.draft("test-runtime", "g").mentions).toEqual(["member"]);
  fireEvent.click(screen.getAllByRole("button", { name: "移除提及 助手一" })[0]!);
  expect(f.client.draft("test-runtime", "g").mentions).toEqual(["member"]);
  fireEvent.click(screen.getByRole("button", { name: "移除提及 助手一" }));
  expect(f.client.draft("test-runtime", "g").mentions).toEqual([]);
  fireEvent.keyDown(editor, { key: "z", ctrlKey: true });
  expect(await screen.findByRole("button", { name: "移除提及 助手一" })).toBeVisible();
  f.bridge.postGroupMessage.mockImplementationOnce(async ({ id, groupId, text, mentions, mentionRanges }) => ({
    id,
    groupId,
    text,
    mentions,
    mentionRanges,
    sequence: 1,
    author: "user",
    createdAt: "2026-12-28T00:00:00Z",
  }));
  fireEvent.click(screen.getByRole("button", { name: "发送群消息" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "移除提及 助手一" })).toBeNull());
  const newEditor = screen.getByRole("textbox", { name: "群消息" });
  expect(newEditor).not.toBe(editor);
  fireEvent.keyDown(newEditor, { key: "z", ctrlKey: true });
  expect(screen.queryByRole("button", { name: "移除提及 助手一" })).toBeNull();
  expect(f.bridge.postGroupMessage).toHaveBeenCalledTimes(1);
});

it("shows one member with two separate pending deliveries above the composer", async () => {
  const f = setup("g", undefined, false, true);
  const composer = await screen.findByRole("form", { name: "发送群消息" });
  expect(screen.queryByRole("button", { name: /运行动态/ })).toBeNull();
  f.groups.g = {
    ...f.groups.g!,
    messages: ["one", "two"].map((id, index) => ({
      id,
      groupId: "g",
      sequence: index + 1,
      author: "user",
      text: `请求 ${id}`,
      mentions: ["member"],
      createdAt: "2026-12-28T00:00:00Z",
    })),
    deliveries: ["one", "two"].map((id) => ({
      id,
      executionId: `execution-${id}`,
      triggerMessageId: id,
      groupId: "g",
      memberId: "member",
      conversationId: "group-conv",
      state: "pending",
    })),
  };
  refreshGroups();
  const activity = await screen.findByRole("button", { name: /运行动态.*1 位成员/ });
  expect(composer).not.toContainElement(activity);
  fireEvent.click(activity);
  const list = screen.getByRole("list", { name: "当前群执行" });
  expect(within(list).getAllByText(/消息 #/)).toHaveLength(2);
  fireEvent.click(within(list).getByRole("button", { name: "查看撤回操作 · 消息 #2" }));
  const original = await screen.findByRole("complementary", { name: "执行详情" });
  expect(within(original).getByText("请求 two")).toBeVisible();
  expect(within(original).getByRole("button", { name: "撤回未入队投递" })).toHaveFocus();
  expect(f.bridge.withdrawGroupDelivery).not.toHaveBeenCalled();

  f.bridge.withdrawGroupDelivery.mockRejectedValueOnce(new Error("lost withdrawal receipt"));
  fireEvent.click(within(original).getByRole("button", { name: "撤回未入队投递" }));
  expect(await within(original).findByText(/撤回结果待核对/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "其他群" }));
  await screen.findByRole("heading", { name: "其他群" });
  fireEvent.click(screen.getByRole("button", { name: "设计群" }));
  fireEvent.click(await screen.findByRole("button", { name: /运行动态.*1 位成员/ }));
  fireEvent.click(
    within(screen.getByRole("list", { name: "当前群执行" })).getByRole("button", {
      name: "查看撤回核对 · 消息 #2",
    }),
  );
  const returned = await screen.findByRole("complementary", { name: "执行详情" });
  expect(within(returned).queryByRole("button", { name: "撤回未入队投递" })).toBeNull();
  const verify = within(returned).getByRole("button", { name: "只读核对撤回" });
  expect(verify).toHaveFocus();
  fireEvent.click(verify);
  await waitFor(() => expect(verify).toBeEnabled());
  expect(within(returned).queryByRole("button", { name: "撤回未入队投递" })).toBeNull();
  expect(f.bridge.withdrawGroupDelivery).toHaveBeenCalledExactlyOnceWith({ groupId: "g", deliveryId: "two" });
});

it("can locate a pending withdrawal for an offline Worker through the activity list", async () => {
  const f = setup("g", undefined, true, true);
  f.devices.setState({ hostId: "host", phase: "disconnected" });
  f.groups.g = {
    ...f.groups.g,
    messages: [
      {
        id: "remote-trigger",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "离线设备的待分派消息",
        mentions: ["remote"],
        createdAt: "2026-12-28T00:00:00Z",
      },
    ],
    deliveries: [
      {
        id: "remote-pending",
        groupId: "g",
        memberId: "remote",
        conversationId: "remote-conv",
        executionId: "remote-run",
        triggerMessageId: "remote-trigger",
        state: "pending",
      },
    ],
  };
  await screen.findByRole("heading", { name: "设计群" });
  await f.client.reload("g");
  fireEvent.click(await screen.findByRole("button", { name: /运行动态.*1 位成员/ }));
  const activity = screen.getByRole("list", { name: "当前群执行" });
  expect(within(activity).getByText(/原设备未连接/)).toBeVisible();
  const locate = within(activity).getByRole("button", { name: "查看撤回操作 · 消息 #1" });
  expect(locate).toBeEnabled();
  fireEvent.click(locate);
  const pane = await screen.findByRole("complementary", { name: "执行详情" });
  await waitFor(() => expect(within(pane).getByRole("button", { name: "撤回未入队投递" })).toHaveFocus());
  expect(f.bridge.withdrawGroupDelivery).not.toHaveBeenCalled();

  f.groups.g = { ...f.groups.g, deliveries: [{ ...f.groups.g.deliveries[0], state: "active" }] };
  await f.client.reload("g");
  await waitFor(() => expect(within(pane).queryByRole("button", { name: "撤回未入队投递" })).toBeNull());
  expect(within(activity).queryByRole("button", { name: /查看撤回|查看停止|查看取消排队|查看插话/ })).toBeNull();
});

it("keeps a lost stop read-only and does not enable a pending action without its matching request", async () => {
  const f = setup("g", undefined, false, true);
  const execution = {
    id: "running-execution",
    conversationId: "group-conv",
    agentId: "a",
    status: "running" as const,
    attempts: 2,
    input: "waiting",
    nativeTurnId: "turn-2",
  };
  f.workspace.executions = [execution];
  f.workspace.pending = [
    {
      executionId: execution.id,
      conversationId: execution.conversationId,
      attempt: 1,
      nativeTurnId: "turn-1",
      requestId: "stale",
      state: "pending",
      method: "item/commandExecution/requestApproval",
      params: { command: "other attempt" },
    },
  ];
  f.groups.g = {
    ...f.groups.g!,
    messages: [
      {
        id: "stop-message",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "停止前的原文",
        mentions: ["member"],
        createdAt: "2026-12-28T00:00:00Z",
      },
    ],
    deliveries: [
      {
        id: "stop-delivery",
        groupId: "g",
        memberId: "member",
        conversationId: execution.conversationId,
        executionId: execution.id,
        triggerMessageId: "stop-message",
        state: "active",
        requests: { pendingApproval: true, pendingInput: false, answeredInput: false },
      },
    ],
  };
  await f.client.reload("g");
  const expand = () => fireEvent.click(screen.getByRole("button", { name: /运行动态.*1 位成员/ }));
  expand();
  const rows = () => screen.getByRole("list", { name: "当前群执行" });
  expect(within(rows()).getByRole("button", { name: "去处理 · 消息 #1" })).toBeDisabled();
  expect(within(rows()).getByText("待办尚未同步")).toBeVisible();
  expect(within(rows()).queryByText("other attempt")).toBeNull();
  fireEvent.click(within(rows()).getByRole("button", { name: "查看插话操作 · 消息 #1" }));
  const steering = screen.getByRole("textbox", { name: "公开插话" });
  expect(steering).toHaveFocus();
  fireEvent.change(steering, { target: { value: "请求尚待核对" } });
  f.bridge.steerGroupDelivery.mockRejectedValueOnce(new Error("lost steering receipt"));
  fireEvent.click(screen.getByRole("button", { name: "插话到本轮" }));
  await screen.findByText(/插话结果待核对/);
  expect(within(rows()).queryByRole("button", { name: "查看插话操作 · 消息 #1" })).toBeNull();
  fireEvent.click(within(rows()).getByRole("button", { name: "查看插话核对 · 消息 #1" }));
  expect(screen.getByRole("button", { name: "只读核对" })).toHaveFocus();
  expect(f.bridge.steerGroupDelivery).toHaveBeenCalledTimes(1);
  fireEvent.click(within(rows()).getByRole("button", { name: "查看停止操作 · 消息 #1" }));
  const stop = screen.getByRole("button", { name: "停止本轮执行" });
  expect(stop).toHaveFocus();
  f.bridge.cancelExecution.mockRejectedValueOnce(new Error("lost stop receipt"));
  fireEvent.click(stop);
  await screen.findByText(/停止结果待核对/);
  expect(screen.queryByRole("button", { name: "停止本轮执行" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "公开插话" })).toBeNull();
  expect(within(rows()).queryByRole("button", { name: "查看插话操作 · 消息 #1" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "其他群" }));
  await screen.findByRole("heading", { name: "其他群" });
  fireEvent.click(screen.getByRole("button", { name: "设计群" }));
  await screen.findByRole("heading", { name: "设计群" });
  expand();
  fireEvent.click(within(rows()).getByRole("button", { name: "查看停止核对 · 消息 #1" }));
  const check = screen.getByRole("button", { name: "只读核对" });
  expect(check).toHaveFocus();
  fireEvent.click(check);
  await waitFor(() => expect(check).toBeEnabled());
  expect(f.bridge.cancelExecution).toHaveBeenCalledExactlyOnceWith(execution.id);
  expect(screen.queryByRole("button", { name: "停止本轮执行" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "公开插话" })).toBeNull();
});

it("opens one compact mixed delivery summary and hides it when all deliveries succeed", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  const common = { groupId: "g", triggerMessageId: "mixed", memberId: "member", conversationId: "group-conv" };
  f.groups.g = {
    ...f.groups.g!,
    messages: [
      {
        id: "mixed",
        groupId: "g",
        sequence: 1,
        author: "user",
        text: "原发布说明",
        mentions: ["member"],
        createdAt: "2026-12-28T00:00:00Z",
      },
    ],
    deliveries: [
      { ...common, id: "one", executionId: "e1", state: "completed" },
      { ...common, id: "two", executionId: "e2", state: "failed", error: "私有执行诊断" },
      { ...common, id: "three", executionId: "e3", state: "unknown" },
    ],
  };
  refreshGroups();
  const row = (await screen.findByText("原发布说明")).closest("li")!;
  const summary = within(row).getByRole("button", { name: /1 项失败.*1 项待核对/ });
  expect(within(row).queryByText("私有执行诊断")).toBeNull();
  expect(within(row).queryByRole("button", { name: "查看本轮执行" })).toBeNull();
  fireEvent.click(summary);
  const details = await screen.findByRole("complementary", { name: "执行详情" });
  expect(within(details).getByText("私有执行诊断")).toBeVisible();
  expect(within(details).getAllByRole("button", { name: /定位原消息 #1/ })).toHaveLength(1);
  fireEvent.click(within(details).getByRole("button", { name: "返回群消息" }));
  expect(summary).toHaveFocus();
  f.groups.g = {
    ...f.groups.g!,
    deliveries: f.groups.g!.deliveries.map((delivery) => ({ ...delivery, state: "completed", error: undefined })),
  };
  refreshGroups();
  await waitFor(() => expect(within(row).queryByRole("button", { name: /1 项失败/ })).toBeNull());
  fireEvent.keyDown(row, { key: "ContextMenu" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "执行详情" }));
  expect(await screen.findByRole("complementary", { name: "执行详情" })).toBeVisible();
});

it("opens member cards from the author and an actual mention without interpreting plain text as a recipient", async () => {
  const f = setup();
  const base = { groupId: "g", createdAt: "2026-12-28T00:00:00Z" };
  f.groups.g = {
    ...f.groups.g,
    messages: [
      { ...base, id: "literal", sequence: 1, author: "user", text: "@助手一", mentions: [] },
      { ...base, id: "directed", sequence: 2, author: "user", text: "@助手一 请看", mentions: ["member"] },
      {
        ...base,
        id: "reply",
        sequence: 3,
        author: "member",
        text: "收到",
        mentions: [],
        memberId: "member",
        authorName: "旧称",
      },
    ],
  };
  await f.client.reload("g");
  const plain = (await screen.findByText("@助手一", { selector: "[data-message-selection]" })).closest("li")!;
  expect(within(plain).queryByRole("button", { name: /查看.*名片/ })).toBeNull();
  const reply = screen.getByText("收到").closest("li")!;
  const author = within(reply).getByRole("button", { name: "查看旧称名片" });
  fireEvent.click(author);
  const card = await screen.findByRole("dialog", { name: "助手一" });
  expect(within(card).getByText("/tmp/chosen")).toBeVisible();
  fireEvent.keyDown(card, { key: "Escape" });
  await waitFor(() => expect(author).toHaveFocus());
  const directed = screen.getByText("@助手一 请看").closest("li")!;
  fireEvent.click(within(directed).getByRole("button", { name: "查看助手一名片" }));
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "助手一" })).getByRole("button", { name: "提及该成员" }),
  );
  const editor = screen.getByRole("textbox", { name: "群消息" });
  await waitFor(() => expect(editor.querySelector('[data-kind="member"]')).toHaveTextContent("@助手一"));
  expect(editor).toHaveFocus();
});

it("opens only authorized inline mentions and keeps old member links on their original identity", async () => {
  const f = setup();
  const base = { groupId: "g", createdAt: "2026-12-28T00:00:00Z" };
  const text = "🙂 @助手一\n@助手一、@助手一";
  const first = text.indexOf("@助手一", text.indexOf("\n"));
  const second = text.lastIndexOf("@助手一");
  f.groups.g = {
    ...f.groups.g,
    formerMembers: [{ ...f.groups.g.members[0]!, id: "former-member", departedAt: base.createdAt }],
    messages: [
      {
        ...base,
        id: "formatted",
        sequence: 1,
        text,
        author: "user",
        mentions: ["member"],
        mentionRanges: [first, second].map((start) => ({ memberId: "member", start, end: start + 4 })),
      },
      { ...base, id: "old", sequence: 2, text: "历史收件人", author: "user", mentions: ["former-member"] },
    ],
  };
  await f.client.reload("g");
  const inline = document.getElementById("group-message-formatted")!;
  const body = inline.querySelector("[data-message-selection]")!;
  expect(body.textContent).toBe(text);
  const mentions = within(body as HTMLElement).getAllByRole("button", { name: "查看助手一名片" });
  expect(mentions).toHaveLength(2);
  fireEvent.click(mentions[1]!);
  expect(within(await screen.findByRole("dialog", { name: "助手一" })).getByText("/tmp/chosen")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "关闭名片" }));
  const legacy = document.getElementById("group-message-old")!;
  fireEvent.click(within(legacy).getByRole("button", { name: "查看助手一名片" }));
  const old = await screen.findByRole("dialog", { name: "助手一" });
  expect(within(old).getByText("已离群或身份不可用")).toBeVisible();
  expect(within(old).queryByRole("button", { name: /提及该成员|成员详情|与该 Agent 私聊/ })).toBeNull();
  expect(within(old).queryByText("/tmp/chosen")).toBeNull();
});

it("opens a two-step group dialog without losing the current group and retains selected members when going back", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "设计群" });
  fireEvent.click(screen.getByRole("button", { name: "新建群聊" }));
  const dialog = await screen.findByRole("dialog", { name: "新建群聊" });
  expect(within(dialog).queryByLabelText("群名称")).toBeNull();
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /助手一/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "下一步" }));
  expect(within(dialog).getByLabelText("群名称")).toHaveValue("助手一");
  fireEvent.click(within(dialog).getByRole("button", { name: "上一步" }));
  expect(within(dialog).getByRole("checkbox", { name: /助手一/ })).toBeChecked();
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(await screen.findByRole("heading", { name: "设计群" })).toBeVisible();
  expect(f.bridge.createGroup).not.toHaveBeenCalled();
});

it("recovers an absent original group without replacing its id or its ordinary member directory selection", async () => {
  const f = setup();
  f.workspace.conversations.push(
    { id: "ordinary-old", agentId: "a", cwd: "/ordinary/previous" },
    { id: "ordinary-recent", agentId: "a", cwd: "/ordinary/recent", reading: { activitySequence: 7, readSequence: 0 } },
  );
  f.bridge.selectPrimarySource.mockResolvedValue({
    instanceId: "test-runtime",
    path: "/ordinary/recent",
    purpose: "cwd",
  });
  f.bridge.createGroup.mockRejectedValueOnce(
    new Error("Runtime operation failed; inspect health and persisted execution state"),
  );
  fireEvent.click(await screen.findByRole("button", { name: "新建群聊" }));
  const dialog = await screen.findByRole("dialog", { name: "新建群聊" });
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /助手一/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "下一步" }));
  expect(within(dialog).getByLabelText("成员工作目录")).toHaveValue("/ordinary/recent");
  fireEvent.change(within(dialog).getByLabelText("群名称"), { target: { value: "" } });
  expect(within(dialog).getByRole("button", { name: "创建群聊" })).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("群名称"), { target: { value: "第一次" } });
  f.bridge.groupSnapshot.mockImplementation(async (id) => {
    const group = f.groups[id];
    if (!group) throw Object.assign(Error("Missing"), { statusCode: 404 });
    return group;
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "创建群聊" }));
  expect(await within(dialog).findByText(/尚未找到原群聊/)).toBeVisible();
  expect(within(dialog).getByLabelText("群名称")).toBeEnabled();
  expect(within(dialog).queryByText(/Runtime operation failed/)).toBeNull();
  const original = f.bridge.createGroup.mock.calls[0]![0];
  expect(original.members[0]?.cwd).toBe("/ordinary/recent");
  fireEvent.change(within(dialog).getByLabelText("群名称"), { target: { value: "第二次" } });
  f.bridge.createGroup.mockRejectedValueOnce(Object.assign(Error("暂未创建，请重试。"), { statusCode: 409 }));
  fireEvent.click(within(dialog).getByRole("button", { name: "创建群聊" }));
  await waitFor(() => expect(f.bridge.createGroup).toHaveBeenCalledTimes(2));
  const retry = f.bridge.createGroup.mock.calls[1]![0];
  expect(retry).toEqual({ ...original, name: "第二次" });
});

it("combines local day, original sender identity and rendered public message text", async () => {
  const f = setup();
  const localTime = new Date(2026, 11, 28, 23, 55).toISOString();
  const earlier = new Date(2026, 11, 27, 23, 55).toISOString();
  const base = { groupId: "g", mentions: [], author: "member" as const, authorName: "重名成员" };
  f.groups.g = {
    ...f.groups.g,
    formerMembers: [{ ...f.groups.g.members[0]!, id: "former-member", departedAt: localTime, alias: "重名成员" }],
    messages: [
      { ...base, id: "prior-day", sequence: 1, memberId: "former-member", text: "昨日结果", createdAt: earlier },
      {
        ...base,
        id: "old-member",
        sequence: 2,
        memberId: "former-member",
        text: "## 可见命中\n\n只给 **Alpha** 查找",
        createdAt: localTime,
      },
      { ...base, id: "new-member", sequence: 3, memberId: "member", text: "同名新成员的 Alpha", createdAt: localTime },
    ],
  };
  await f.client.reload("g");
  fireEvent.click(await screen.findByRole("button", { name: "搜索群消息" }));
  const pane = screen.getByRole("complementary", { name: "搜索群消息" });
  const sender = within(pane).getByRole("combobox", { name: "发送者" });
  const former = within(sender).getByRole("option", { name: /重名成员.*离群/ }) as HTMLOptionElement;
  fireEvent.change(sender, { target: { value: former.value } });
  const results = within(pane).getByRole("list", { name: "搜索结果" });
  expect(within(results).getAllByRole("button")).toHaveLength(2);
  expect(within(results).getAllByRole("button")[0]).toHaveTextContent("可见命中");
  fireEvent.change(within(pane).getByLabelText("日期"), { target: { value: "day" } });
  fireEvent.change(within(pane).getByLabelText("选择日期"), { target: { value: "2026-12-28" } });
  const query = within(pane).getByRole("searchbox", { name: "搜索群消息正文" });
  fireEvent.change(query, { target: { value: "**" } });
  expect(within(results).getByText("原文匹配")).toBeVisible();
  fireEvent.change(query, { target: { value: "给 aLPHa 查找" } });
  expect(within(results).getByRole("button")).toHaveTextContent("Alpha");
  expect(results.querySelector("mark")).toHaveTextContent("给 Alpha 查找");
  expect(within(results).queryByText(/同名新成员/)).toBeNull();
  fireEvent.change(within(pane).getByLabelText("日期"), { target: { value: "range" } });
  fireEvent.change(within(pane).getByLabelText("开始日期"), { target: { value: "2026-12-27" } });
  fireEvent.change(within(pane).getByLabelText("结束日期"), { target: { value: "2026-12-28" } });
  fireEvent.change(query, { target: { value: "" } });
  expect(within(results).getAllByRole("button")).toHaveLength(2);
  fireEvent.change(within(pane).getByLabelText("结束日期"), { target: { value: "2026-12-26" } });
  expect(within(pane).getByText("结束日期应在开始日期当天或之后。")).toBeVisible();
  fireEvent.click(within(pane).getByRole("button", { name: "清除搜索条件" }));
  expect(sender).toHaveValue("");
  expect(within(pane).getByLabelText("日期")).toHaveValue("all");
  expect(within(pane).queryByRole("list", { name: "搜索结果" })).toBeNull();
  expect(query).toHaveFocus();
});

it("keeps a failed group refresh scoped to its search and retries without modifying the draft", async () => {
  const f = setup();
  const outside = new Error("synthetic read unavailable");
  await screen.findByRole("heading", { name: "设计群" });
  fireEvent.click(screen.getByRole("button", { name: "搜索群消息" }));
  const pane = screen.getByRole("complementary", { name: "搜索群消息" });
  fireEvent.change(within(pane).getByRole("searchbox"), { target: { value: "无结果" } });
  f.bridge.groupSnapshot.mockRejectedValueOnce(outside);
  await expect(f.client.reload("other")).rejects.toBe(outside);
  expect(within(pane).getByText("没有匹配的群消息。")).toBeVisible();
  expect(within(pane).queryByRole("button", { name: "重新读取群消息" })).toBeNull();
  f.bridge.groupSnapshot.mockRejectedValueOnce(outside);
  await expect(f.client.reload("g")).rejects.toBe(outside);
  const retry = await within(pane).findByRole("button", { name: "重新读取群消息" });
  retry.focus();
  fireEvent.click(retry);
  await waitFor(() => expect(within(pane).queryByRole("button", { name: "重新读取群消息" })).toBeNull());
  expect(within(pane).getByRole("searchbox")).toHaveValue("无结果");
  expect(within(pane).getByRole("searchbox")).toHaveFocus();
  fireEvent.keyDown(within(pane).getByRole("searchbox"), { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "搜索群消息" })).toBeNull();
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
});

it("keeps keyboard focus on newly revealed older search results when the paging button disappears", async () => {
  const f = setup();
  f.groups.g = {
    ...f.groups.g,
    messages: Array.from({ length: 41 }, (_, index) => ({
      id: `msg-${index}`,
      groupId: "g",
      sequence: index + 1,
      author: "user",
      text: `分页正文 ${index}`,
      mentions: [],
      createdAt: "2026-12-28T00:00:00Z",
    })),
  };
  await f.client.reload("g");
  fireEvent.click(await screen.findByRole("button", { name: "搜索群消息" }));
  const pane = screen.getByRole("complementary", { name: "搜索群消息" });
  fireEvent.change(within(pane).getByRole("searchbox"), { target: { value: "分页正文" } });
  const older = within(pane).getByRole("button", { name: "显示更早结果" });
  older.focus();
  fireEvent.click(older);
  expect(within(pane).queryByRole("button", { name: "显示更早结果" })).toBeNull();
  expect(within(pane).getByRole("button", { name: /分页正文 0 ·/ })).toHaveFocus();
});

it("shows the selected group read error even without an initial snapshot", async () => {
  const f = setup(null);
  await screen.findByRole("button", { name: "设计群" });
  f.bridge.groupSnapshot.mockRejectedValueOnce(Object.assign(Error("Runtime operation failed"), { statusCode: 500 }));
  fireEvent.click(screen.getByRole("button", { name: "设计群" }));
  expect(await screen.findByText("无法读取群聊，请检查主服务后重新读取。")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "设计群" })).toBeNull();
  refreshGroups();
  expect(await screen.findByRole("heading", { name: "设计群" })).toBeVisible();
});

it("sends everyone only from the structured picker and retains individual member identities", async () => {
  const f = setup();
  await screen.findByRole("textbox", { name: "群消息" });
  fireEvent.click(screen.getByRole("button", { name: "提及成员或文件" }));
  const search = await screen.findByRole("searchbox", { name: "查找成员或文件" });
  fireEvent.change(search, { target: { value: "all" } });
  fireEvent.click(await screen.findByRole("button", { name: "@ 所有人" }));
  await mentionMember("@ 所有人");
  await mentionMember("@ 助手一 · 本机");
  fireEvent.click(screen.getAllByRole("button", { name: "移除提及 所有人" })[0]!);
  expect(screen.getByRole("button", { name: "移除提及 所有人" })).toBeVisible();
  f.bridge.postGroupMessage.mockImplementationOnce(
    async ({ id, groupId, text, mentions, mentionAll, mentionRanges }) => ({
      id,
      groupId,
      text,
      mentions,
      mentionAll,
      mentionRanges,
      sequence: 1,
      author: "user",
      createdAt: new Date().toISOString(),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送群消息" }));
  await waitFor(() =>
    expect(f.bridge.postGroupMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mentionAll: true,
        mentions: ["member"],
        text: expect.stringContaining("@所有人"),
      }),
    ),
  );
});

it("keeps image-only drafts, retries only unconfirmed uploads and verifies a lost publication without resending", async () => {
  const f = setup();
  const bitmap = vi.fn(async () => ({ width: 960, height: 720, close: vi.fn() }));
  vi.stubGlobal("createImageBitmap", bitmap);
  const draw = vi.fn();
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: draw } as never);
  const encode = vi
    .spyOn(HTMLCanvasElement.prototype, "toDataURL")
    .mockReturnValue(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=",
    );
  try {
    const editor = await screen.findByRole("textbox", { name: "群消息" });
    const png = (name: string) => new File([name], name, { type: "image/png" });
    const form = editor.closest("form")!;
    fireEvent.paste(editor, { clipboardData: { files: [png("first.png")], getData: () => "" } });
    fireEvent.drop(editor, { dataTransfer: { files: [png("second.png")], types: ["Files"] } });
    expect(within(form).getByRole("list", { name: "待发送图片" })).toHaveTextContent("first.png");
    expect(within(form).getByRole("list", { name: "待发送图片" })).toHaveTextContent("second.png");

    f.bridge.uploadGroupImage.mockImplementationOnce(async ({ imageId }) => ({ id: imageId }));
    f.bridge.uploadGroupImage.mockRejectedValueOnce(new Error("simulated missing upload response"));
    f.bridge.postGroupMessage.mockRejectedValueOnce(new Error("simulated missing publication response"));
    const send = screen.getByRole("button", { name: "发送群消息" });
    fireEvent.click(send);
    expect(await screen.findByText("图片上传未完成，可重新尝试。")).toBeVisible();
    expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
    fireEvent.click(send);
    const check = await screen.findByRole("button", { name: "核对原消息" });
    const [first, second, retried] = f.bridge.uploadGroupImage.mock.calls.map(([input]) => input);
    expect(f.bridge.uploadGroupImage).toHaveBeenCalledTimes(3);
    expect(retried).toEqual(second);
    expect(first.imageId).not.toBe(second.imageId);
    expect(draw).toHaveBeenCalledWith(expect.anything(), 0, 0, 160, 120);
    const intent = f.bridge.postGroupMessage.mock.calls[0][0];
    expect(intent).toMatchObject({ groupId: "g", text: "", mentions: [], imageIds: [first.imageId, second.imageId] });
    expect(first.messageId).toBe(intent.id);
    expect(second.messageId).toBe(intent.id);

    f.groups.g = {
      ...f.groups.g!,
      messages: [
        {
          groupId: "g",
          id: intent.id,
          sequence: 1,
          author: "user",
          createdAt: "2026-12-28T00:00:00Z",
          text: "",
          mentions: [],
          attachments: intent.imageIds!.map((id) => ({ kind: "image", id })),
        },
      ],
    };
    f.bridge.groupMessageProof.mockResolvedValueOnce({ accepted: true });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    expect(await screen.findByText("已找到原消息，没有重新发送。")).toBeVisible();
    expect(f.bridge.groupMessageProof).toHaveBeenCalledExactlyOnceWith(intent);
    expect(f.bridge.postGroupMessage).toHaveBeenCalledOnce();
    expect(screen.queryByRole("list", { name: "待发送图片" })).toBeNull();
  } finally {
    encode.mockRestore();
    context.mockRestore();
    vi.unstubAllGlobals();
  }
});
