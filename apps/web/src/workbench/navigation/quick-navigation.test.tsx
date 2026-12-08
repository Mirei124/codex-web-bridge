import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RemoteHost, RemoteState } from "@cwb/runtime-core";
import { afterEach, expect, it, vi } from "vitest";
import { Workbench } from "../Workbench";
import { BrowserClient } from "../features/browser/client";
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
  expect(dialog.getByLabelText("搜索设备")).toHaveDisplayValue("当前设备 · 测试设备");
  search(dialog, "项目");
  expect(dialog.queryByRole("button", { name: /主端项目/ })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: /远端项目.*测试设备/ }));
  await screen.findByRole("heading", { name: "远端项目" });
  expect(window.location.hash).toContain("remoteProjectId=p");

  state = { hostId: host.id, phase: "disconnected" };
  fireEvent.click(screen.getByRole("button", { name: "设备连接与记录" }));
  fireEvent.click(screen.getByRole("button", { name: /测试设备/ }));
  await screen.findByRole("button", { name: /测试设备.*未连接/ });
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
