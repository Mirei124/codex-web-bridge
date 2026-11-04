import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AgentSettings } from "./AgentSettings";
import { initialState } from "./model";

afterEach(cleanup);
describe("Agent configuration page", () => {
  it("saves skills and MCP for the selected Agent without changing its engine or another Agent", () => {
    const onSave = vi.fn();
    const props = {
      agents: initialState.agents,
      projects: initialState.projects,
      selectedId: "lin",
      onSelect: vi.fn(),
      onSave,
      onCreate: vi.fn(),
      onManageProviders: vi.fn(),
    };
    const { rerender } = render(<AgentSettings {...props} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skills" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "为小林启用 code-review" }));
    fireEvent.click(screen.getByRole("button", { name: "MCP" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "为小林启用 Git" }));
    fireEvent.click(screen.getByRole("button", { name: "保存 Agent 配置" }));
    expect(onSave).toHaveBeenCalledWith(
      "lin",
      expect.objectContaining({ skills: ["agent-browser", "code-review"], mcpServers: ["filesystem", "git"] }),
    );
    expect(onSave.mock.calls[0][1]).not.toHaveProperty("engine");
    rerender(<AgentSettings {...props} selectedId="chen" />);
    fireEvent.click(screen.getByRole("button", { name: "Skills" }));
    expect(screen.getByRole("checkbox", { name: "为阿辰启用 code-review" })).not.toBeChecked();
    expect(initialState.agents.find((agent) => agent.id === "lin")?.engine).toBe("Codex");
  });
});
