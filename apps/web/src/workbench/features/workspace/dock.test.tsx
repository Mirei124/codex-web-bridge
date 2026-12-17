import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkspaceDock, workspaceDockTranslation } from "./dock";
import { makeBridge, deferred } from "../../test-bridge";
import { sessionDockLayouts } from "../../layout/session-layouts";
import { workspaceTargetKey } from "../../layout/panel-identity";
import type { WorkspaceFile } from "@cwb/runtime-core";
const stable = { deviceId: "primary", conversationId: "a" };
const scope = { conversationId: "a", cwd: "/fixture", root: "/fixture", scopeId: "a".repeat(64) };
beforeEach(() => {
  // jsdom supplies no layout. Only business routing/cleanup is asserted here; real DnD is browser-tested.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 1000, 600));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function fixture() {
  const { bridge } = makeBridge();
  bridge.workspaceScope.mockResolvedValue(scope);
  bridge.workspaceTree.mockResolvedValue({
    scope,
    path: "",
    parent: null,
    entries: [{ kind: "file", path: "alpha.txt", name: "alpha.txt" }],
  });
  bridge.workspaceGitHistory.mockResolvedValue({
    scope,
    offset: 0,
    hasMore: false,
    commits: [{ id: "1".repeat(40), parents: [], author: "Fixture", timestamp: 0, subject: "Commit A" }],
  });
  const props = {
    bridge,
    target: { conversationId: "a" },
    generation: "one",
    cwd: "/fixture",
    sequence: 1,
    ready: true,
    dark: false,
    activity: <p>原任务仍在执行</p>,
    idle: false,
    pendingCount: 1,
    id: "workspace",
    controlId: "workspace-control",
    onClose: vi.fn(),
  };
  return { bridge, props };
}
it("keeps simultaneous file/history reads and previews in separate lanes without cancelling business", async () => {
  const f = fixture(),
    file = deferred<WorkspaceFile>();
  f.bridge.workspaceFile.mockReturnValue(file.promise);
  sessionDockLayouts(f.bridge).save("one", workspaceTargetKey(stable), {
    version: 1,
    groups: [
      { id: "left", weight: 50, selected: "files", panels: [{ id: "files", kind: "files", target: stable }] },
      { id: "right", weight: 50, selected: "history", panels: [{ id: "history", kind: "history", target: stable }] },
    ],
  });
  render(<WorkspaceDock {...f.props} />);
  fireEvent.click(await screen.findByRole("button", { name: "alpha.txt" }));
  expect(await screen.findByText("Commit A")).toBeInTheDocument();
  await act(async () =>
    file.resolve({
      scope,
      path: "alpha.txt",
      kind: "text",
      text: "File A preview survives the history lane",
      bytes: 42,
      hash: "b".repeat(64),
    }),
  );
  expect(await screen.findByText("File A preview survives the history lane")).toBeInTheDocument();
  expect(f.bridge.workspaceFile).toHaveBeenCalledWith({
    conversationId: "a",
    scopeId: scope.scopeId,
    path: "alpha.txt",
  });
  expect(f.bridge.workspaceGitHistory).toHaveBeenCalledWith({
    conversationId: "a",
    scopeId: scope.scopeId,
    offset: 0,
    gitScope: "repository",
  });
  const tab = screen.getByRole("tab", { name: "文件" });
  tab.focus();
  fireEvent.keyDown(tab, { key: "Delete", ctrlKey: true });
  await waitFor(() => expect(screen.queryByRole("tab", { name: "文件" })).not.toBeInTheDocument());
  expect(f.bridge.cancelExecution).not.toHaveBeenCalled();
  expect(f.bridge.localOwnedServerCommand).not.toHaveBeenCalled();
  expect(f.bridge.changeDirectory).not.toHaveBeenCalled();
});
it("shows an empty workspace after the last close and reopens only the requested tab", async () => {
  const f = fixture();
  render(<WorkspaceDock {...f.props} />);
  await screen.findByText("原任务仍在执行");
  for (let remaining = 4; remaining > 0; remaining--) {
    const tab = screen.getAllByRole("tab")[0]!;
    tab.focus();
    fireEvent.keyDown(tab, { key: "Delete", ctrlKey: true });
    await waitFor(() => expect(screen.queryAllByRole("tab")).toHaveLength(remaining - 1));
  }
  expect(await screen.findByText("没有打开的工作区标签")).toBeInTheDocument();
  expect(sessionDockLayouts(f.bridge).read("one", workspaceTargetKey(stable))!.groups[0]!.panels).toEqual([]);
  fireEvent.keyDown(screen.getByRole("button", { name: "打开工作区标签" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "活动" }));
  expect(await screen.findByText("原任务仍在执行")).toBeInTheDocument();
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(f.bridge.cancelExecution).not.toHaveBeenCalled();
});
it("waits while disconnected and isolates a same-conversation target on a different bridge", async () => {
  const a = fixture(),
    b = fixture();
  const ui = render(<WorkspaceDock {...a.props} ready={false} />);
  expect(await screen.findByText("正在等待读取工作区目标，连接恢复后可继续查看。")).toBeInTheDocument();
  expect(a.bridge.workspaceScope).not.toHaveBeenCalled();
  sessionDockLayouts(a.bridge).save("one", workspaceTargetKey(stable), {
    version: 1,
    groups: [{ id: "left", weight: 100, selected: null, panels: [] }],
  });
  ui.rerender(<WorkspaceDock {...b.props} />);
  expect(await screen.findByText("原任务仍在执行")).toBeInTheDocument();
  expect(b.bridge.workspaceScope).toHaveBeenCalledWith({ conversationId: "a" });
  expect(screen.queryByText("没有打开的工作区标签")).not.toBeInTheDocument();
});

it("preserves library defaults for untranslated UI labels and literal panel names", () => {
  expect(workspaceDockTranslation("flexlayout.ui.close.tab")).toBe("关闭标签");
  expect(workspaceDockTranslation("flexlayout.ui.error.rendering.component.retry")).toBe("Retry");
  expect(workspaceDockTranslation("Fixture panel")).toBe("Fixture panel");
});
