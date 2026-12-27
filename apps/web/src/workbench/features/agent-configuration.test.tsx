import { ResourceClient } from "./resources/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AgentDocumentsClient } from "./agent-documents/client";
import { AgentConfiguration } from "./agent-configuration";
import { makeBridge } from "../test-bridge";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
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
  const proactive = screen.getByRole("checkbox", { name: "主动整理长期偏好与结论" });
  expect(proactive).not.toBeChecked();
  expect(proactive).toBeDisabled();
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
  await waitFor(() => expect(screen.getByText("已保存。")).toBeVisible());
  fireEvent.click(durable);
  expect(proactive).toBeEnabled();
  fireEvent.click(proactive);
  fireEvent.click(screen.getByRole("button", { name: "保存记忆设置" }));
  await waitFor(() =>
    expect(bridge.saveAgentDocument).toHaveBeenLastCalledWith({
      agentId: "a",
      field: "memory-settings",
      expectedHash: "d".repeat(64),
      text: '{"memory":true,"recent":true,"proactive":true}',
    }),
  );
});

it("keeps a Memory draft and checks a lost undo result without sending it again", async () => {
  const { bridge } = makeBridge();
  const initial = await bridge.agentDocuments("a");
  const record = { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", key: "style", previous: "上一版测试结论" };
  bridge.agentDocuments.mockResolvedValue({ ...initial, memoryUndo: [record] });
  bridge.undoAgentMemory.mockRejectedValueOnce(Error("lost"));
  render(<AgentConfiguration client={new AgentDocumentsClient(bridge)} agent={agent} />);
  const memory = await screen.findByLabelText("Memory");
  const history = screen.getByText("记忆撤销记录");
  fireEvent.click(history);
  fireEvent.click(screen.getByText("style"));
  const undo = screen.getByRole("button", { name: "撤销记忆 style" });
  expect(screen.getByText(record.previous)).toBeVisible();
  fireEvent.change(memory, { target: { value: "未保存草稿" } });
  expect(undo).toBeDisabled();
  fireEvent.change(memory, { target: { value: initial.memory.text } });
  fireEvent.click(undo);
  expect(await screen.findByText(/撤销结果未确认/)).toBeVisible();
  const check = screen.getByRole("button", { name: "只读核对记忆撤销" });
  await waitFor(() => expect(check).toBeEnabled());
  expect(undo).toBeDisabled();
  fireEvent.click(check);
  await waitFor(() => expect(undo).toBeEnabled());
  expect(bridge.undoAgentMemory).toHaveBeenCalledExactlyOnceWith({ agentId: "a", id: record.id, key: record.key });
});

it("reveals the still-focused Memory draft when management tabs resize, even in the same orientation", async () => {
  const observers = new Map<Element, () => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: () => void) {}
      observe(target: Element) {
        observers.set(target, this.callback);
      }
      unobserve(target: Element) {
        observers.delete(target);
      }
      disconnect() {}
    },
  );
  const { bridge } = makeBridge();
  const { container } = render(
    <AgentConfiguration
      client={new AgentDocumentsClient(bridge)}
      agent={agent}
      resources={new ResourceClient(bridge)}
      onManageResources={() => {}}
    />,
  );
  const tabs = screen.getByRole("tablist", { name: "Agent 设置" });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "提示词与记忆" }), { button: 0 });
  const memory = await screen.findByLabelText("Memory");
  fireEvent.change(memory, { target: { value: "未提交记忆" } });
  memory.focus();
  const reveal = vi.fn();
  memory.scrollIntoView = reveal;
  const layout = container.querySelector<HTMLElement>(".management-layout")!;
  const host = layout.parentElement!;
  const resize = observers.get(host)!;
  const dimensions = { width: 620, height: 560 };
  Object.defineProperties(host, {
    clientWidth: { get: () => dimensions.width },
    clientHeight: { get: () => dimensions.height },
  });
  layout.style.setProperty("--management-tabs-flow", "horizontal");
  act(resize);
  expect(tabs).toHaveAttribute("aria-orientation", "horizontal");
  expect(memory).toHaveFocus();
  expect(memory).toHaveValue("未提交记忆");
  expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  dimensions.width = 540;
  dimensions.height = 355;
  act(resize);
  expect(tabs).toHaveAttribute("aria-orientation", "horizontal");
  expect(memory).toHaveFocus();
  expect(memory).toHaveValue("未提交记忆");
  expect(reveal).toHaveBeenCalledTimes(2);
  act(resize);
  expect(reveal).toHaveBeenCalledTimes(2);

  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    outside.focus();
    dimensions.width = 800;
    layout.style.setProperty("--management-tabs-flow", "vertical");
    act(resize);
    expect(outside).toHaveFocus();
    expect(reveal).toHaveBeenCalledTimes(2);
  } finally {
    outside.remove();
  }
});

it("fits embedded Agent tabs to their contents and shows a warning only while archived", async () => {
  const { bridge } = makeBridge();
  const client = new AgentDocumentsClient(bridge);
  const resources = new ResourceClient(bridge);
  const page = (archived: boolean) => (
    <AgentConfiguration
      client={client}
      agent={{ ...agent, archived }}
      embedded
      resources={resources}
      onManageResources={() => {}}
    />
  );
  const view = render(page(false));
  const tabs = screen.getByRole("tablist", { name: "Agent 设置" });
  expect(tabs).toHaveAttribute("aria-orientation", "horizontal");
  const viewport = tabs.parentElement!;
  expect(viewport).toHaveClass("w-fit", "max-w-full", "overflow-x-auto");
  Object.defineProperties(viewport, { clientWidth: { value: 160 }, scrollWidth: { value: 310 } });
  const lastTab = screen.getByRole("tab", { name: "Skills 与 MCP" });
  lastTab.scrollIntoView = vi.fn();
  act(() => lastTab.focus({ preventScroll: true }));
  expect(lastTab).toHaveFocus();
  expect(lastTab.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  expect(screen.queryByText("此 Agent 已归档。")).not.toBeInTheDocument();
  view.rerender(page(true));
  const warning = screen.getByText("此 Agent 已归档。");
  expect(warning).toHaveAttribute("role", "status");
  expect(warning.querySelector("svg.lucide-triangle-alert")).toHaveAttribute("aria-hidden", "true");
  view.rerender(page(false));
  expect(screen.queryByText("此 Agent 已归档。")).not.toBeInTheDocument();
  await waitFor(() => expect(bridge.agentDocuments).toHaveBeenCalled());
});
