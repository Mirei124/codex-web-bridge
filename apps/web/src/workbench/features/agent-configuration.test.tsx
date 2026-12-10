import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AgentDocumentsClient } from "./agent-documents/client";
import { AgentConfiguration } from "./agent-configuration";
import { makeBridge } from "../test-bridge";
afterEach(cleanup);
const agent = { id: "a", engine: "codex", name: "研究助理" };
describe("authoritative Agent document editors", () => {
  it("preserves a draft on external conflict and requires comparison before saving with a new hash", async () => {
    const { bridge } = makeBridge();
    const client = new AgentDocumentsClient(bridge);
    render(<AgentConfiguration client={client} agent={agent} />);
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
    const client = new AgentDocumentsClient(bridge);
    const first = render(<AgentConfiguration client={client} agent={agent} />);
    fireEvent.change(await screen.findByLabelText("Memory"), { target: { value: "unsaved memory" } });
    await waitFor(() => expect(client.draft("a", "memory")?.draft).toBe("unsaved memory"));
    first.unmount();
    render(<AgentConfiguration client={client} agent={agent} />);
    expect(await screen.findByLabelText("Memory")).toHaveValue("unsaved memory");
    expect(screen.getByText("/data/agents/a/memory.md")).toBeVisible();
    expect(screen.getByText("开启长期记忆后，普通私聊的下一轮会读取已保存内容。")).toBeVisible();
  });
});

it("keeps an unknown save locked after the editor unmounts and only confirms the original submitted content", async () => {
  const { bridge } = makeBridge(),
    client = new AgentDocumentsClient(bridge);
  let reject!: (error: unknown) => void;
  const pending = {
    promise: new Promise<import("@cwb/runtime-core").AgentDocument>((_, no) => {
      reject = no;
    }),
    reject: (error: unknown) => reject(error),
  };
  const first = render(<AgentConfiguration client={client} agent={agent} />);
  fireEvent.change(await screen.findByLabelText("Memory"), { target: { value: "original submission" } });
  bridge.saveAgentDocument.mockReturnValue(pending.promise);
  bridge.agentDocuments.mockRejectedValue(Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "保存Memory" }));
  fireEvent.change(screen.getByLabelText("Memory"), { target: { value: "later unsaved" } });
  first.unmount();
  pending.reject(Error("lost acknowledgement"));
  await waitFor(() => expect(client.draft("a", "memory")?.submitted?.text).toBe("original submission"));
  render(<AgentConfiguration client={client} agent={agent} />);
  expect(screen.getByLabelText("Memory")).toHaveValue("later unsaved");
  expect(screen.getByRole("button", { name: "保存Memory" })).toBeDisabled();
  await screen.findByText("offline");
  fireEvent.click(screen.getByRole("button", { name: "只读核对Memory" }));
  await waitFor(() => expect(bridge.agentDocuments.mock.calls.length).toBeGreaterThanOrEqual(3));
  expect(screen.getByRole("button", { name: "保存Memory" })).toBeDisabled();
  expect(bridge.saveAgentDocument).toHaveBeenCalledOnce();
  bridge.agentDocuments.mockResolvedValue({
    agentId: "a",
    prompt: { field: "prompt", text: "", hash: "a".repeat(64) },
    memory: { field: "memory", text: "original submission", hash: "c".repeat(64) },
    paths: { prompt: "/data/a/prompt.md", memory: "/data/a/memory.md" },
    writes: [],
  });
  fireEvent.click(screen.getByRole("button", { name: "读取最新文件" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存Memory" })).toBeEnabled());
  expect(screen.getByLabelText("Memory")).toHaveValue("later unsaved");
});

it("saves independent memory settings through the shared Agent detail", async () => {
  const { bridge } = makeBridge();
  const initial = { memory: false, recent: false };
  bridge.agentDocuments.mockResolvedValue({
    agentId: "a",
    prompt: { field: "prompt", text: "", hash: "a".repeat(64) },
    memory: { field: "memory", text: "existing memory", hash: "b".repeat(64) },
    "memory-settings": { field: "memory-settings", text: JSON.stringify(initial), hash: "c".repeat(64) },
    paths: { prompt: "/data/agents/a/prompt.md", memory: "/data/agents/a/memory.md" },
    writes: [],
  });
  bridge.saveAgentDocument.mockImplementation(async ({ field, text }) => ({ field, text, hash: "d".repeat(64) }));
  const client = new AgentDocumentsClient(bridge);
  render(<AgentConfiguration client={client} agent={agent} />);
  const durable = await screen.findByRole("checkbox", { name: /启用长期记忆/ });
  const recent = screen.getByRole("checkbox", { name: /近期私聊摘录/ });
  expect(durable).not.toBeChecked();
  expect(recent).not.toBeChecked();
  fireEvent.click(recent);
  expect(recent).toBeChecked();
  expect(durable).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "保存记忆设置" }));
  await waitFor(() =>
    expect(bridge.saveAgentDocument).toHaveBeenCalledWith({
      agentId: "a",
      field: "memory-settings",
      expectedHash: "c".repeat(64),
      text: '{"memory":false,"recent":true}',
    }),
  );
});
