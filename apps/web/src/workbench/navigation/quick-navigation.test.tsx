import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RemoteHost, RemoteState } from "@cwb/runtime-core";
import { afterEach, expect, it, vi } from "vitest";
import { Workbench } from "../Workbench";
import { registerQuickNavigationDocument } from "./quick-navigation-shortcut";
import { BrowserClient } from "../features/browser/client";
import * as nativeDirectory from "../native-directory-events";
import { deferred, emptySnapshot, makeBridge } from "../test-bridge";

const primary = {
  ...emptySnapshot(),
  agents: [{ id: "a", engine: "codex", name: "主端 Alpha" }],
  conversations: [{ id: "c", agentId: "a", cwd: "/primary", title: "主端会话" }],
  projects: [{ id: "p", name: "主端项目", cwd: "/primary", archived: false, revision: 1 }],
};
const target = { hostId: "worker", instanceId: "worker-instance" };
const host: RemoteHost = {
  id: target.hostId,
  name: "测试设备",
  hostname: "worker.test",
  apiOrigin: "https://worker.test",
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
};
const worker = {
  ...emptySnapshot(),
  agents: [{ id: "a", engine: "codex", name: "远端 Alpha" }],
  conversations: [{ id: "c", agentId: "a", cwd: "/worker", title: "远端会话" }],
  projects: [{ id: "p", name: "远端项目", cwd: "/worker", archived: false, revision: 1 }],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#/welcome");
});

async function palette(modifier: "ctrlKey" | "metaKey" = "ctrlKey") {
  fireEvent.keyDown(window, { key: "k", [modifier]: true });
  return within(await screen.findByRole("dialog", { name: "快速导航" }));
}
function search(dialog: ReturnType<typeof within>, text: string) {
  const input = dialog.getByRole("textbox", { name: /搜索会话/ });
  fireEvent.change(input, { target: { value: text } });
  return input;
}

it("uses shared keyboard navigation for all three primary entities and the command view", async () => {
  const { bridge } = makeBridge(primary);
  bridge.projects.mockResolvedValue(primary.projects);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "主端会话" });
  let dialog = await palette();
  expect(dialog.getByLabelText("搜索设备")).toHaveDisplayValue("当前设备 · 主 Server");
  const input = search(dialog, "主端会");
  expect(input).toHaveFocus();
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(screen.getByRole("dialog", { name: "快速导航" })).toBeVisible();
  fireEvent.keyDown(input, { key: "ArrowDown" });
  const conversation = dialog.getByRole("button", { name: /主端会话.*主 Server/ });
  expect(conversation).toHaveFocus();
  fireEvent.click(conversation);
  await waitFor(() => expect(window.location.hash).toBe("#/conversation?conversationId=c"));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument());

  dialog = await palette("metaKey");
  search(dialog, "主端项目");
  fireEvent.click(dialog.getByRole("button", { name: /主端项目.*主 Server/ }));
  await screen.findByRole("heading", { name: "主端项目" });
  expect(window.location.hash).toBe("#/project?projectId=p");

  dialog = await palette();
  search(dialog, "ALPHA");
  fireEvent.click(dialog.getByRole("button", { name: /主端 Alpha.*主 Server/ }));
  await waitFor(() => expect(window.location.hash).toBe("#/agent-configuration?agentId=a"));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument());

  dialog = await palette();
  search(dialog, ">授权管理");
  expect(dialog.getByRole("status")).toHaveTextContent("没有匹配的操作");
  search(dialog, ">默认");
  fireEvent.click(dialog.getByRole("button", { name: /打开默认设置/ }));
  await screen.findByRole("heading", { name: "工作台默认设置" });
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("loads connected Worker records in all-device search and opens exact cached entities without reconnecting", async () => {
  const { bridge } = makeBridge(primary);
  let state: RemoteState = {
    hostId: host.id,
    phase: "connected",
    runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
  };
  bridge.remoteHosts.mockResolvedValue([host]);
  bridge.remoteHostState.mockImplementation(async () => state);
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: worker });
  bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => ({ agentId, configurationId: null }));
  bridge.remoteProjects.mockResolvedValue(worker.projects);
  bridge.remoteProject.mockResolvedValue(worker.projects[0]!);
  render(<Workbench bridge={bridge} />);
  await screen.findByRole("button", { name: "主端会话" });

  let dialog = await palette();
  search(dialog, "远端");
  expect(dialog.queryByRole("button", { name: /远端会话/ })).not.toBeInTheDocument();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText("搜索设备"), { target: { value: "all" } });
  const result = await dialog.findByRole("button", { name: /远端会话.*测试设备/ });
  expect(bridge.remoteSnapshot).toHaveBeenCalledWith(target);
  fireEvent.click(result);
  await waitFor(() => expect(window.location.hash).toContain("remoteConversationId=c"));
  expect(window.location.hash).toContain("remoteInstanceId=worker-instance");
  const conversation = await screen.findByRole("region", { name: /测试设备.*远端会话.*c/ });
  expect(within(conversation).getByRole("heading", { name: "与 远端 Alpha 开始工作" })).toBeVisible();
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument());

  dialog = await palette();
  expect(dialog.getByLabelText("搜索设备")).toHaveDisplayValue("当前设备 · 测试设备 · https://worker.test");
  search(dialog, "项目");
  expect(dialog.queryByRole("button", { name: /主端项目/ })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: /远端项目.*测试设备/ }));
  await screen.findByRole("heading", { name: "远端项目" });
  expect(window.location.hash).toContain("remoteProjectId=p");

  state = { hostId: host.id, phase: "disconnected" };
  fireEvent.click(screen.getByRole("button", { name: "设备连接与记录" }));
  fireEvent.click(screen.getByRole("button", { name: /测试设备/ }));
  await screen.findByRole("row", { name: /测试设备.*未连接/ });
  const remoteReads = bridge.remoteSnapshot.mock.calls.length;
  dialog = await palette();
  search(dialog, "alpha");
  fireEvent.click(dialog.getByRole("button", { name: /远端 Alpha.*测试设备.*离线记录/ }));
  await waitFor(() => expect(window.location.hash).toContain("remoteAgentId=a"));
  expect(await screen.findByText(/此前读取的快照/)).toBeVisible();
  expect(await screen.findByRole("heading", { name: "远端 Alpha 的连接配置" })).toBeVisible();
  expect(bridge.remoteSnapshot).toHaveBeenCalledTimes(remoteReads);
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.startRemoteHost).not.toHaveBeenCalled();
});

it("keeps the native browser covered until close and releases a cover acquired after unmount", async () => {
  const { bridge } = makeBridge(primary);
  const pendingCover = deferred<() => void>();
  const release = vi.fn();
  const cover = vi.spyOn(BrowserClient.prototype, "coverPresentation").mockReturnValue(pendingCover.promise);
  let invoke!: () => void;
  const unsubscribe = vi.fn();
  const view = render(
    <Workbench
      bridge={{
        ...bridge,
        onQuickNavigation: (listener) => {
          invoke = listener;
          return unsubscribe;
        },
      }}
    />,
  );
  await screen.findByRole("button", { name: "主端会话" });
  act(() => invoke());
  expect(cover).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument();
  await act(async () => pendingCover.resolve(release));
  const dialog = await screen.findByRole("dialog", { name: "快速导航" });
  expect(release).not.toHaveBeenCalled();
  fireEvent.keyDown(dialog, { key: "Escape", keyCode: 27 });
  await waitFor(() => expect(release).toHaveBeenCalledOnce());

  const lateCover = deferred<() => void>();
  const lateRelease = vi.fn();
  cover.mockReturnValue(lateCover.promise);
  act(() => invoke());
  view.unmount();
  await act(async () => lateCover.resolve(lateRelease));
  expect(lateRelease).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalled();
});

it("groups ordinary page and document results without reading document bodies during search", async () => {
  const { bridge } = makeBridge(primary);
  const document = {
    id: "发布/版本 1",
    title: "发布文档",
    path: "/data/knowledge/发布/版本 1.md",
    hash: "a".repeat(64),
    excerpt: "设置",
  };
  bridge.knowledgeList.mockImplementation(async (input) => ({
    root: "/data/knowledge",
    query: input?.query ?? "",
    documents: input?.query === "设置" ? [document] : [],
    diagnostics: [],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "主端会话" });
  const dialog = await palette();
  search(dialog, "设置");
  const result = await dialog.findByRole("button", { name: /发布文档.*主 Server/ });
  expect(dialog.getByRole("heading", { name: "知识库文档" })).toBeVisible();
  expect(dialog.getByRole("heading", { name: "功能页面" })).toBeVisible();
  expect(dialog.getByRole("button", { name: /默认设置/ })).toBeVisible();
  expect(bridge.knowledgeDocument).not.toHaveBeenCalled();
  fireEvent.click(result);
  await waitFor(() => expect(bridge.knowledgeDocument).toHaveBeenCalledWith(document.id));
});

it("routes same-named documents to their exact Worker and discards a previous keyword result", async () => {
  const { bridge } = makeBridge(primary);
  const document = {
    id: "发布/版本 1",
    title: "发布文档",
    path: "/data/knowledge/发布/版本 1.md",
    hash: "a".repeat(64),
    excerpt: "关键词",
  };
  const listing = (query: string) => ({
    root: "/data/knowledge",
    query,
    documents: [document],
    diagnostics: [],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
  });
  const old = deferred<ReturnType<typeof listing>>();
  bridge.knowledgeList.mockImplementation(async (input) =>
    input?.query === "旧词" ? old.promise : listing(input?.query ?? ""),
  );
  bridge.remoteHosts.mockResolvedValue([host]);
  bridge.remoteHostState.mockResolvedValue({
    hostId: host.id,
    phase: "connected",
    runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
  });
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: worker });
  bridge.remoteKnowledgeList.mockImplementation(async (input) => listing(input.query ?? ""));
  bridge.remoteKnowledgeDocument.mockResolvedValue({ ...document, text: "# 远端原文" });
  render(<Workbench bridge={bridge} />);
  await screen.findByRole("button", { name: "主端会话" });
  const dialog = await palette();
  search(dialog, "旧词");
  await waitFor(() => expect(bridge.knowledgeList).toHaveBeenCalledWith(expect.objectContaining({ query: "旧词" })));
  search(dialog, "关键词");
  fireEvent.change(dialog.getByLabelText("搜索设备"), { target: { value: "all" } });
  const remote = await dialog.findByRole("button", { name: /发布文档.*测试设备/ });
  expect(dialog.getByRole("button", { name: /发布文档.*主 Server/ })).toBeVisible();
  await act(async () => old.resolve({ ...listing("旧词"), documents: [{ ...document, title: "过期文档" }] }));
  expect(dialog.queryByRole("button", { name: /过期文档/ })).not.toBeInTheDocument();
  expect(bridge.remoteKnowledgeDocument).not.toHaveBeenCalled();
  fireEvent.click(remote);
  await waitFor(() =>
    expect(bridge.remoteKnowledgeDocument).toHaveBeenCalledWith({ ...target, documentId: document.id }),
  );
  expect(window.location.hash).toContain("remoteDocumentId=");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument());
  fireEvent.click(await screen.findByRole("button", { name: "新建文档" }));
  const afterFirstRead = bridge.remoteKnowledgeDocument.mock.calls.length;
  const again = await palette();
  search(again, "关键词");
  fireEvent.click(await again.findByRole("button", { name: /发布文档.*测试设备/ }));
  await waitFor(() => expect(bridge.remoteKnowledgeDocument.mock.calls.length).toBeGreaterThan(afterFirstRead));
  expect(bridge.knowledgeDocument).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("switches project device from the shared single-selection filter without implicitly connecting", async () => {
  const { bridge } = makeBridge(primary);
  const other = { ...host, id: "other-device", apiOrigin: "https://worker.test:9443" };
  bridge.state.mockResolvedValue({ status: "ready", instanceId: "test-runtime", ownership: "attached" });
  bridge.remoteHosts.mockResolvedValue([host, other]);
  bridge.remoteHostState.mockImplementation(async (hostId) => ({ hostId, phase: "disconnected" }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  expect(screen.queryByRole("button", { name: "项目设备" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  const device = await screen.findByRole("button", { name: "项目设备" });
  fireEvent.keyDown(device, { key: "Enter" });
  expect(await screen.findByRole("menuitemradio", { name: "主 Server" })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("menuitemradio", { name: "测试设备 · https://worker.test" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  fireEvent.click(screen.getByRole("menuitemradio", { name: "测试设备 · https://worker.test:9443" }));
  await waitFor(() => expect(window.location.hash).toContain("hostId=other-device"));
  expect(window.location.hash).toContain("remoteView=projects");
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("restores the search entry after closing and keeps expanded navigation controls named", async () => {
  const { bridge } = makeBridge(primary);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "主端会话" });
  const sidebarSearch = screen.getByRole("button", { name: "搜索工作区" });
  sidebarSearch.focus();
  fireEvent.click(sidebarSearch);
  const dialog = await screen.findByRole("dialog", { name: "快速导航" });
  expect(within(dialog).getByRole("textbox", { name: /搜索会话/ })).toHaveFocus();
  fireEvent.keyDown(dialog, { key: "Escape", keyCode: 27 });
  await waitFor(() => expect(sidebarSearch).toHaveFocus());
  fireEvent.keyDown(screen.getByRole("separator", { name: "功能栏宽度" }), { key: "ArrowRight" });
  const rail = document.getElementById("workbench-functions")!;
  expect(within(rail).getByRole("button", { name: "浏览器" })).toHaveTextContent("浏览器");
  fireEvent.keyDown(screen.getByRole("separator", { name: "功能栏宽度" }), { key: "ArrowLeft" });
  expect(within(rail).getByRole("button", { name: "浏览器" })).not.toHaveTextContent("浏览器");
});

it("releases a late native cover when the source window closes", async () => {
  const { bridge } = makeBridge(primary);
  const pendingCover = deferred<() => void>();
  const release = vi.fn();
  const cover = vi.spyOn(BrowserClient.prototype, "coverPresentation").mockReturnValue(pendingCover.promise);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "主端会话" });
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(cover).toHaveBeenCalledOnce();
  act(() => window.dispatchEvent(new Event("pagehide")));
  await act(async () => pendingCover.resolve(release));
  expect(release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument();
});

it("opens a single palette in the last focused detached document and releases it on window disposal", async () => {
  const { bridge } = makeBridge(primary);
  let invoke!: () => void;
  const release = vi.fn();
  const cover = vi.spyOn(BrowserClient.prototype, "coverPresentation").mockResolvedValue(release);
  render(
    <Workbench
      bridge={{
        ...bridge,
        onQuickNavigation: (listener) => {
          invoke = listener;
          return () => {};
        },
      }}
    />,
  );
  await screen.findByRole("button", { name: "主端会话" });
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const owner = iframe.contentDocument!;
  // jsdom has no native top layer. Real focus containment is verified in Electron.
  const prototype = owner.defaultView!.HTMLDialogElement.prototype;
  Object.assign(prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  // FlexLayout adopts elements that were originally constructed in the main realm.
  const input = document.createElement("textarea");
  owner.body.append(input);
  expect(input.ownerDocument).toBe(owner);
  expect(input).not.toBeInstanceOf(owner.defaultView!.HTMLElement);
  const unregister = registerQuickNavigationDocument(owner);
  try {
    input.focus();
    fireEvent.focusIn(input);
    act(() => invoke());
    fireEvent.keyDown(owner.defaultView!, { key: "k", ctrlKey: true });
    await waitFor(() => expect(within(owner.body).getByRole("dialog", { name: "快速导航" })).toBeVisible());
    expect(cover).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "快速导航" })).not.toBeInTheDocument();
    expect(owner.activeElement).toBe(within(owner.body).getByRole("textbox", { name: /搜索会话/ }));
    const dialog = within(owner.body).getByRole("dialog", { name: "快速导航" });
    expect(dialog).toHaveAttribute("open");
    const searchBox = within(dialog).getByRole("textbox", { name: /搜索会话/ });
    fireEvent.change(searchBox, { target: { value: ">计划任务" } });
    fireEvent.keyDown(searchBox, { key: "ArrowDown" });
    const result = within(dialog).getByRole("button", { name: /打开计划任务/ });
    expect(owner.activeElement).toBe(result);
    fireEvent.keyDown(result, { key: "ArrowUp" });
    expect(owner.activeElement).toBe(searchBox);
    fireEvent(dialog, new owner.defaultView!.Event("cancel", { cancelable: true }));
    await waitFor(() => expect(owner.activeElement).toBe(input));
    expect(release).toHaveBeenCalledOnce();

    const pendingCover = deferred<() => void>();
    const lateRelease = vi.fn();
    cover.mockReturnValueOnce(pendingCover.promise);
    fireEvent.keyDown(owner.defaultView!, { key: "k", ctrlKey: true });
    act(unregister);
    await act(async () => pendingCover.resolve(lateRelease));
    expect(lateRelease).toHaveBeenCalledOnce();
    expect(within(owner.body).queryByRole("dialog")).not.toBeInTheDocument();

    act(() => invoke());
    expect(await screen.findByRole("dialog", { name: "快速导航" })).toBeVisible();
  } finally {
    unregister();
    iframe.remove();
  }
});

it("updates an open native-session search after a confirmed title change without reading on keystrokes", async () => {
  const subscriptions = vi.spyOn(nativeDirectory, "subscribeNativeDirectory");
  const { bridge } = makeBridge(primary);
  const identity = {
    version: 1,
    deviceId: "00000000-0000-4000-8000-000000000081",
    instanceId: "00000000-0000-4000-8000-000000000082",
  } as const;
  const source = { engine: "codex", environmentId: "a".repeat(64), deviceId: identity.deviceId } as const;
  const associationId = "00000000-0000-4000-8000-000000000083";
  const reads = vi.fn();
  let title = "可检索旧名";
  bridge.state.mockResolvedValue({ status: "ready", instanceId: identity.instanceId });
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    if (input.request.operation !== "directory") throw Error("unexpected " + input.request.operation);
    reads();
    return {
      identity,
      operation: "directory",
      value: {
        entries: [
          {
            ...source,
            id: associationId,
            nativeId: "00000000-0000-4000-8000-000000000084",
            title,
            cwd: "/isolated",
            revision: 0,
            projectId: null,
          },
        ],
      },
    };
  });
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "主端会话" });
  const dialog = await palette();
  search(dialog, "可检索");
  await dialog.findByRole("button", { name: /可检索旧名/ });
  const before = reads.mock.calls.length;
  search(dialog, "可检索旧");
  expect(dialog.getByRole("button", { name: /可检索旧名/ })).toBeVisible();
  search(dialog, "可检索");
  expect(reads).toHaveBeenCalledTimes(before);
  title = "可检索新名";
  const activeBridge = subscriptions.mock.calls.at(-1)![0];
  act(() =>
    nativeDirectory.notifyNativeDirectory(activeBridge, {
      ...identity,
      source,
      associationId,
      title,
      fromPrompt: false,
    }),
  );
  await dialog.findByRole("button", { name: /可检索新名/ });
  expect(dialog.queryByRole("button", { name: /可检索旧名/ })).toBeNull();
  expect(reads).toHaveBeenCalledTimes(before + 1);
});
