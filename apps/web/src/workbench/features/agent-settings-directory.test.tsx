import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PageSidebarContext } from "../components/ui/page-sidebar";
import { AgentSettingsDirectory } from "./agent-settings-directory";

afterEach(cleanup);

it.each([false, true])("keeps focus when mixing pointer and keyboard activation (collapsed: %s)", async (collapsed) => {
  const allowSectionChange = vi.fn(() => true);
  render(
    <PageSidebarContext.Provider value={{ "agent-settings": collapsed }}>
      <AgentSettingsDirectory
        ready
        agents={[]}
        details={<input aria-label="Agent 草稿" />}
        engines={(navigation) => <div>{navigation}</div>}
        allowSectionChange={allowSectionChange}
        onCreate={() => {}}
        onAgent={() => {}}
        onEngines={() => {}}
      />
    </PageSidebarContext.Provider>,
  );
  const engines = screen.getByRole("tab", { name: "引擎配置" });
  const draft = screen.getByRole("textbox", { name: "Agent 草稿" });
  fireEvent.change(draft, { target: { value: "未保存内容" } });
  act(() => draft.focus());
  fireEvent.mouseDown(engines, { button: 2 });
  fireEvent.mouseDown(engines, { button: 0, ctrlKey: true });
  expect(allowSectionChange).not.toHaveBeenCalled();
  expect(draft).toHaveFocus();
  allowSectionChange.mockReturnValueOnce(false);
  fireEvent.mouseDown(engines, { button: 0 });
  expect(allowSectionChange).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("tab", { name: "Agent 配置", selected: true })).toBeVisible();
  expect(draft).toHaveValue("未保存内容");

  act(() => draft.focus());
  expect(fireEvent.mouseDown(engines, { button: 0 })).toBe(false);
  const selected = screen.getByRole("tab", { name: "引擎配置", selected: true });
  expect(selected).toHaveFocus();
  fireEvent.keyDown(selected, { key: "ArrowLeft" });
  const agents = screen.getByRole("tab", { name: "Agent 配置" });
  await waitFor(() => expect(agents).toHaveFocus());
  fireEvent.keyDown(agents, { key: " " });
  expect(screen.getByRole("tab", { name: "Agent 配置", selected: true })).toHaveFocus();
  expect(allowSectionChange).toHaveBeenCalledTimes(3);
});
