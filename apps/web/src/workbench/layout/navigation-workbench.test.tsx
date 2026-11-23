import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Workbench } from "../Workbench";
import { emptySnapshot, makeBridge } from "../test-bridge";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("800px navigation-only mode still opens a conversation and collapses the list", async () => {
  vi.stubGlobal("innerWidth", 800);
  window.history.replaceState(null, "", "#/welcome");
  const f = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "Agent", engine: "codex" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/fixture", title: "Visible conversation" }],
  });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "Visible conversation" });
  fireEvent.keyDown(screen.getByRole("separator", { name: "功能栏宽度" }), { key: "End" });
  fireEvent.keyDown(screen.getByRole("separator", { name: "会话列表宽度" }), { key: "End" });
  expect(document.querySelector(".workbench")).toHaveAttribute("data-navigation-only", "true");
  expect(screen.queryByRole("separator", { name: "会话列表宽度" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Visible conversation" }));
  await screen.findByRole("textbox", { name: "消息" });
  await waitFor(() => expect(document.querySelector(".workbench")).toHaveAttribute("data-navigation-only", "false"));
  expect(screen.getByRole("button", { name: "展开导航" })).toBeInTheDocument();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  expect(f.bridge.cancelExecution).not.toHaveBeenCalled();
});
