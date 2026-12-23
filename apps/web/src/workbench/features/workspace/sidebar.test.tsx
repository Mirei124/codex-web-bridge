import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConversationReferenceChoice } from "../path-references/tree-choice";
import { WorkspaceDock } from "./dock";
import { deferred, makeBridge, emptySnapshot, makeDevicesClient } from "../../test-bridge";
import { RemoteWorkspace } from "../devices/workspace";
const scope = { conversationId: "c", cwd: "/work", root: "/work", scopeId: "a".repeat(64) };
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 1000, 600));
});
afterEach(() => {
  vi.restoreAllMocks();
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
      <WorkspaceDock
        bridge={f.bridge}
        target={{ conversationId: "c" }}
        cwd="/work"
        sequence={0}
        generation="test-instance"
        dark={false}
        ready
        pendingCount={1}
        id="panel"
        controlId="control"
        onClose={close}
        activity={<p>待处理授权</p>}
      />
    </>,
  );
  expect(await screen.findByText("待处理授权")).toBeVisible();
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
  fireEvent.keyDown(files, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Git" })).toHaveFocus();
  const history = screen.getByRole("tab", { name: "历史" });
  const panel = history.ownerDocument.getElementById(history.getAttribute("aria-controls")!);
  expect(panel).toHaveAttribute("role", "tabpanel");
  expect(history).toHaveAttribute("aria-selected", "true");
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
    generation: "test-instance",
    dark: false,
    pendingCount: 0,
    id: "panel",
    controlId: "control",
    onClose() {},
    activity: <p>Activity</p>,
  };
  const view = render(<WorkspaceDock {...props} ready />);
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "hello.html" }));
  await screen.findByRole("region", { name: "文件内容" });
  view.rerender(<WorkspaceDock {...props} ready={false} />);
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
    <WorkspaceDock
      bridge={f.bridge}
      target={{ conversationId: "c" }}
      cwd="/work"
      sequence={0}
      generation="test-instance"
      dark={false}
      ready
      pendingCount={0}
      id="panel"
      controlId="control"
      onClose={() => {}}
      activity={<p>Activity</p>}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  await waitFor(() => expect(f.bridge.workspaceScope).toHaveBeenCalled());
  fireEvent.click(await screen.findByRole("button", { name: "hello.html" }));
  await screen.findByRole("region", { name: "文件内容" });
  const reads = f.bridge.workspaceScope.mock.calls.length;
  f.bridge.workspaceScope.mockResolvedValue({ ...scope, scopeId: "c".repeat(64) });
  fireEvent.click(screen.getByRole("button", { name: "刷新工作区" }));
  await waitFor(() => expect(f.bridge.workspaceScope).toHaveBeenCalledTimes(reads + 1));
  expect(screen.queryByRole("region", { name: "文件内容" })).toBeNull();
});

it("opens real file content from the idle workspace search and preserves the local filter across tabs", async () => {
  const f = fixture();
  render(
    <WorkspaceDock
      bridge={f.bridge}
      target={{ conversationId: "c" }}
      cwd="/work"
      sequence={0}
      generation="test-instance"
      dark={false}
      ready
      pendingCount={0}
      id="idle-workspace"
      controlId="control"
      onClose={() => {}}
      idle
      activity={<p>不应重复空活动面板</p>}
    />,
  );
  expect(await screen.findByRole("heading", { name: "在工作区继续" })).toBeVisible();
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

it("keeps long filenames accessible, raw preview scrollable, and shared checkbox scope explicit", async () => {
  const f = fixture();
  const name = `超长文件${"名称".repeat(80)}.txt`;
  const longText = "raw-text ".repeat(200);
  f.bridge.workspaceTree.mockResolvedValue({
    scope,
    path: "",
    parent: null,
    entries: [
      { name, path: name, kind: "file" },
      { name: ".hidden", path: ".hidden", kind: "file" },
    ],
  });
  f.bridge.workspaceFile.mockResolvedValue({
    scope,
    path: name,
    kind: "text",
    text: longText,
    bytes: longText.length,
    hash: "b".repeat(64),
  });
  render(
    <WorkspaceDock
      bridge={f.bridge}
      target={{ conversationId: "c" }}
      cwd="/work"
      sequence={0}
      generation="test-instance"
      dark={false}
      ready
      pendingCount={0}
      id="panel"
      controlId="control"
      onClose={() => {}}
      activity={<p>活动</p>}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  const file = await screen.findByRole("button", { name });
  expect(file).toHaveAttribute("title", name);
  expect(screen.queryByRole("button", { name: ".hidden" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "显示点号文件" }));
  expect(screen.getByRole("button", { name: ".hidden" })).toBeVisible();
  fireEvent.click(file);
  const preview = await screen.findByRole("region", { name: "文件内容" });
  expect(preview).toHaveAttribute("tabindex", "0");
  expect(preview.textContent).toBe(longText);
  expect(file).toHaveAttribute("data-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "Git" }));
  const gitScope = await screen.findByRole("checkbox", { name: "仅会话目录" });
  expect(gitScope).not.toBeChecked();
  fireEvent.click(gitScope);
  expect(gitScope).toBeChecked();
  await waitFor(() =>
    expect(f.bridge.workspaceGitStatus).toHaveBeenLastCalledWith(expect.objectContaining({ gitScope: "conversation" })),
  );
});

it("keeps loading feedback after the file and Git rows while detailed reads are pending", async () => {
  const f = fixture();
  const fileRead = deferred<Awaited<ReturnType<typeof f.bridge.workspaceFile>>>();
  const diffRead = deferred<Awaited<ReturnType<typeof f.bridge.workspaceGitDiff>>>();
  const commitRead = deferred<Awaited<ReturnType<typeof f.bridge.workspaceGitCommit>>>();
  f.bridge.workspaceFile.mockReturnValueOnce(fileRead.promise);
  f.bridge.workspaceGitDiff.mockReturnValueOnce(diffRead.promise);
  f.bridge.workspaceGitCommit.mockReturnValueOnce(commitRead.promise);
  render(
    <WorkspaceDock
      bridge={f.bridge}
      target={{ conversationId: "c" }}
      cwd="/work"
      sequence={0}
      generation="test-instance"
      dark={false}
      ready
      pendingCount={0}
      id="panel"
      controlId="control"
      onClose={() => {}}
      activity={<p>活动</p>}
    />,
  );
  async function expectFeedbackAfter(row: HTMLElement) {
    fireEvent.click(row);
    const status = await screen.findByText("正在读取…");
    expect(status).toHaveAttribute("role", "status");
    expect(row.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("tab", { name: "文件" }));
  const file = await screen.findByRole("button", { name: "hello.html" });
  await expectFeedbackAfter(file);
  await act(async () =>
    fileRead.resolve({ scope, path: "hello.html", kind: "text", text: "hello", bytes: 5, hash: "b".repeat(64) }),
  );
  expect(screen.getByRole("button", { name: "hello.html" })).toBe(file);
  expect(screen.queryByText("正在读取…")).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Git" }));
  const change = await screen.findByRole("button", { name: "hello.html 未核对" });
  await expectFeedbackAfter(change);
  await act(async () => diffRead.resolve({ scope, path: "hello.html", kind: "working", text: "+new", binary: false }));
  expect(screen.getByRole("button", { name: "hello.html 未核对" })).toBe(change);

  fireEvent.click(screen.getByRole("tab", { name: "历史" }));
  const commit = await screen.findByRole("button", { name: /First commit/ });
  await expectFeedbackAfter(commit);
  await act(async () =>
    commitRead.resolve({ scope, commit: "1".repeat(40), changes: [{ path: "hello.html", kind: "added" }] }),
  );
  expect(screen.getByRole("button", { name: /First commit/ })).toBe(commit);
  expect(screen.queryByText("正在读取…")).toBeNull();
});

it("keeps a long same-device target intact in the shared native selector", () => {
  const title = "完整会话名称".repeat(80);
  const target = { id: "target", title, cwd: "/long/path", agentId: "a" };
  const add = vi.fn(() => true);
  const added = vi.fn();
  render(
    <ConversationReferenceChoice
      label="添加路径引用"
      detail="文件 · /work/notes.md"
      candidates={[target, { ...target, id: "other", title: "其他会话" }]}
      add={add}
      added={added}
      close={() => {}}
    />,
  );
  const select = screen.getByRole("combobox", { name: "同设备目标会话" });
  expect(select).toHaveAttribute("data-slot", "native-select");
  expect(screen.getByRole("option", { name: `${title} · /long/path` })).toBeVisible();
  fireEvent.change(select, { target: { value: target.id } });
  fireEvent.click(screen.getByRole("button", { name: "添加路径引用" }));
  expect(add).toHaveBeenCalledOnce();
  expect(add).toHaveBeenCalledWith(target.id);
  expect(added).toHaveBeenCalledWith(target);
});
