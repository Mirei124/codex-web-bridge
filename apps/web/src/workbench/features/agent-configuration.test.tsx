import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AgentConfiguration, type AgentDrafts } from "./agent-configuration";
import { makeBridge } from "../test-bridge";
afterEach(cleanup);
const agent = { id: "a", engine: "codex", name: "研究助理" };
describe("authoritative Agent document editors", () => {
  it("preserves a draft on external conflict and requires comparison before saving with a new hash", async () => {
    const { bridge } = makeBridge();
    const drafts: AgentDrafts = new Map();
    render(<AgentConfiguration bridge={bridge} agent={agent} drafts={drafts} />);
    const input = await screen.findByLabelText("提示词");
    fireEvent.change(input, { target: { value: "local draft" } });
    bridge.saveAgentDocument.mockRejectedValueOnce(Object.assign(new Error("文件已变化"), { statusCode: 409 }));
    bridge.agentDocuments.mockResolvedValue({
      agentId: "a",
      prompt: { field: "prompt", text: "external", hash: "d".repeat(64) },
      memory: { field: "memory", text: "", hash: "b".repeat(64) },
      paths: { prompt: "/data/a/prompt.md", memory: "/data/a/memory.md" },
      writes: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "保存提示词" }));
    await screen.findByLabelText("文件中的最新提示词");
    expect(input).toHaveValue("local draft");
    expect(screen.getByLabelText("文件中的最新提示词")).toHaveValue("external");
    expect(screen.getByRole("button", { name: "保存提示词" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "已比较，保留草稿" }));
    fireEvent.click(screen.getByRole("button", { name: "保存提示词" }));
    await waitFor(() => expect(bridge.saveAgentDocument).toHaveBeenCalledTimes(2));
    expect(bridge.saveAgentDocument.mock.calls[1][0]).toMatchObject({
      field: "prompt",
      expectedHash: "d".repeat(64),
      text: "local draft",
    });
  });
  it("keeps unsaved Agent drafts across unmount/selection changes and shows the fixed file path", async () => {
    const { bridge } = makeBridge();
    const drafts: AgentDrafts = new Map();
    const first = render(<AgentConfiguration bridge={bridge} agent={agent} drafts={drafts} />);
    fireEvent.change(await screen.findByLabelText("Memory"), { target: { value: "unsaved memory" } });
    await waitFor(() => expect(drafts.get("a:memory")?.draft).toBe("unsaved memory"));
    first.unmount();
    render(<AgentConfiguration bridge={bridge} agent={agent} drafts={drafts} />);
    expect(await screen.findByLabelText("Memory")).toHaveValue("unsaved memory");
    expect(screen.getByText("/data/agents/a/memory.md")).toBeVisible();
    expect(screen.getByText("仅编辑保存，不会自动加入模型上下文。")).toBeVisible();
  });
});
