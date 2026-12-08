import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WorkspaceSidebar } from "./sidebar";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../../test-bridge";
import { RemoteWorkspace } from "../devices/workspace";
const scope = { conversationId: "c", cwd: "/work", root: "/work", scopeId: "a".repeat(64) };
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function fixture() {
  const f = makeBridge();
  f.bridge.workspaceScope.mockResolvedValue(scope);
  f.bridge.workspaceTree.mockResolvedValue({
    scope,
    path: "",
    parent: null,
    entries: [{ name: "hello.html", path: "hello.html", kind: "file" }],
  });
  f.bridge.workspaceFile.mockResolvedValue({
    scope,
    path: "hello.html",
    kind: "text",
    text: "<script>unsafe()</script>",
    bytes: 25,
    hash: "b".repeat(64),
  });
  f.bridge.workspaceGitStatus.mockResolvedValue({
    scope,
    available: true,
    comparison: "raw",
    branch: "main",
    partial: true,
    diagnostics: ["有内容未核对"],
    changes: [{ path: "hello.html", working: "unverified" }],
  });
  f.bridge.workspaceGitHistory.mockResolvedValue({
    scope,
    offset: 0,
    hasMore: false,
    commits: [{ id: "1".repeat(40), parents: [], author: "Fixture", timestamp: 0, subject: "First commit" }],
  });
  f.bridge.workspaceGitCommit.mockResolvedValue({
    scope,
    commit: "1".repeat(40),
    changes: [{ path: "hello.html", kind: "added" }],
  });
  f.bridge.workspaceGitDiff.mockResolvedValue({
    scope,
    path: "hello.html",
    kind: "commit",
    commit: "1".repeat(40),
    text: "+new line",
    binary: false,
  });
  return f;
}
it("keeps activity, text, raw Git and history in a named right workspace without interpreting HTML", async () => {
  const f = fixture();
  const close = vi.fn();
  render(
    <>
      <button type="button" id="control">
        工作区
      </button>
      <WorkspaceSidebar
        bridge={f.bridge}
        target={{ conversationId: "c" }}
        cwd="/work"
        sequence={0}
        ready
        pendingCount={1}
        id="panel"
        controlId="control"
        onClose={close}
        activity={<p>待处理授权</p>}
      />
    </>,
  );
  expect(screen.getByText("待处理授权")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "hello.html" }));
  expect(await screen.findByRole("region", { name: "文件内容" })).toHaveTextContent("<script>unsafe()</script>");
  expect(document.querySelector("script")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Git" }));
  expect(await screen.findByText("仅显示部分结果；未核对项不表示没有修改。")).toBeVisible();
  expect(screen.getByRole("button", { name: "hello.html 未核对" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "文件内容" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "历史" }));
  fireEvent.click(await screen.findByRole("button", { name: /First commit/ }));
  fireEvent.click(await screen.findByRole("button", { name: "hello.html 新增" }));
  expect(await screen.findByRole("region", { name: "Git 差异" })).toHaveTextContent("+new line");
  const files = screen.getByRole("tab", { name: "文件" });
  files.focus();
  fireEvent.keyDown(files, { key: "End" });
  expect(screen.getByRole("tab", { name: "活动 (1)" })).toHaveFocus();
  expect(screen.getByRole("tabpanel")).toHaveAttribute("id", files.getAttribute("aria-controls"));
  fireEvent.click(screen.getByRole("button", { name: "关闭工作区" }));
  expect(close).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "工作区" })).toHaveFocus();
});
it("hides file content immediately when its connection is no longer available", async () => {
  const f = fixture();
  const props = {
    bridge: f.bridge,
    target: { conversationId: "c" },
    cwd: "/work",
    sequence: 0,
    pendingCount: 0,
    id: "panel",
    controlId: "control",
    onClose() {},
    activity: <p>Activity</p>,
  };
  const view = render(<WorkspaceSidebar {...props} ready />);
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "hello.html" }));
  await screen.findByRole("region", { name: "文件内容" });
  view.rerender(<WorkspaceSidebar {...props} ready={false} />);
  expect(screen.queryByRole("region", { name: "文件内容" })).toBeNull();
  expect(screen.getByText(/连接不可用/)).toBeVisible();
});
it("opens files on the visible retained device rather than a hidden device with the same conversation ID", async () => {
  const f = fixture(),
    client = makeDevicesClient(f.bridge, [
      { hostId: "first", instanceId: "instance" },
      { hostId: "second", instanceId: "instance" },
    ]),
    snapshot = {
      ...emptySnapshot(),
      agents: [{ id: "a", engine: "codex" as const, name: "Agent" }],
      conversations: [{ id: "c", agentId: "a", cwd: "/work" }],
    };
  const workspace = (hostId: string) => ({
    target: { hostId, instanceId: "instance" },
    snapshot,
    profiles: [],
    bindings: {},
  });
  render(
    <>
      <div hidden data-testid="first">
        <RemoteWorkspace
          client={client}
          workspace={workspace("first")}
          connected
          writable
          connectionGeneration={1}
          busy={false}
          pollPaused={() => {}}
          visible={false}
        />
      </div>
      <div data-testid="second">
        <RemoteWorkspace
          client={client}
          workspace={workspace("second")}
          connected
          writable
          connectionGeneration={1}
          busy={false}
          pollPaused={() => {}}
        />
      </div>
    </>,
  );
  for (const id of ["first", "second"]) {
    const view = within(screen.getByTestId(id));
    fireEvent.change(view.getByLabelText("远端 Agent"), { target: { value: "a" } });
    fireEvent.change(view.getByLabelText("远端会话"), { target: { value: "c" } });
  }
  const first = within(screen.getByTestId("first")).getByRole("button", { name: "文件", hidden: true }),
    second = within(screen.getByTestId("second")).getByRole("button", { name: "文件" });
  expect(first.closest(".remote-dock-region")).toHaveAttribute("hidden");
  expect(second.closest(".remote-dock-region")).not.toHaveAttribute("hidden");
  fireEvent.click(second);
  await waitFor(() =>
    expect(f.bridge.workspaceTree).toHaveBeenCalledWith(
      expect.objectContaining({ remote: { hostId: "second", instanceId: "instance" } }),
    ),
  );
  expect(f.bridge.workspaceTree.mock.calls.every(([input]) => input.remote?.hostId === "second")).toBe(true);
});

it("rechecks directory identity on manual refresh instead of reusing a stale scope", async () => {
  const f = fixture();
  render(
    <WorkspaceSidebar
      bridge={f.bridge}
      target={{ conversationId: "c" }}
      cwd="/work"
      sequence={0}
      ready
      pendingCount={0}
      id="panel"
      controlId="control"
      onClose={() => {}}
      activity={<p>Activity</p>}
    />,
  );
  await waitFor(() => expect(f.bridge.workspaceScope).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "hello.html" }));
  await screen.findByRole("region", { name: "文件内容" });
  f.bridge.workspaceScope.mockResolvedValue({ ...scope, scopeId: "c".repeat(64) });
  fireEvent.click(screen.getByRole("button", { name: "刷新工作区" }));
  await waitFor(() => expect(f.bridge.workspaceScope).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("region", { name: "文件内容" })).toBeNull();
});

it("opens real file content from the idle workspace search and preserves the local filter across tabs", async () => {
  const f = fixture();
  render(
    <WorkspaceSidebar
      bridge={f.bridge}
      target={{ conversationId: "c" }}
      cwd="/work"
      sequence={0}
      ready
      pendingCount={0}
      id="idle-workspace"
      controlId="control"
      onClose={() => {}}
      idle
      activity={<p>不应重复空活动面板</p>}
    />,
  );
  expect(screen.getByRole("heading", { name: "在工作区继续" })).toBeVisible();
  expect(screen.queryByText("不应重复空活动面板")).not.toBeInTheDocument();
  const search = screen.getByRole("searchbox", { name: "筛选当前目录文件" });
  fireEvent.change(search, { target: { value: "HELLO" } });
  expect(screen.getByRole("tab", { name: "文件" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(await screen.findByRole("button", { name: "hello.html" }));
  expect(await screen.findByRole("region", { name: "文件内容" })).toHaveTextContent("<script>unsafe()</script>");
  expect(screen.getByRole("button", { name: "hello.html" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(search, { target: { value: "missing" } });
  expect(screen.getByText("已加载条目中没有匹配文件。")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "Git" }));
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  expect(screen.getByRole("searchbox", { name: "筛选当前目录文件" })).toHaveValue("missing");
  expect(screen.queryByRole("button", { name: "hello.html" })).not.toBeInTheDocument();
});
