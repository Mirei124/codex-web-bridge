import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../../Workbench";
import { ResourceClient } from "./client";
import { ResourcesPage } from "../resources-page";
import { AgentDocumentsClient } from "../agent-documents/client";
import { RemoteWorkspace } from "../devices/workspace";
import { emptySnapshot, makeBridge, makeDevicesClient } from "../../test-bridge";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const agent = { id: "a", name: "Prompt Agent", engine: "codex" };
function document(agentId: string, text = "Original", hash = "a".repeat(64)) {
  return {
    agentId,
    prompt: { field: "prompt" as const, text, hash },
    memory: { field: "memory" as const, text: "Unchanged memory", hash: "b".repeat(64) },
    paths: { prompt: `/server/${agentId}/prompt.md`, memory: `/server/${agentId}/memory.md` },
    writes: [],
  };
}
it("uses the same prompt draft from the real Workbench resource entry and Agent page, retaining CAS conflicts", async () => {
  const { bridge } = makeBridge({ ...emptySnapshot(), agents: [agent] });
  let current = document(agent.id);
  bridge.agentDocuments.mockImplementation(async () => current);
  bridge.saveAgentDocument.mockImplementation(async (input) => {
    if (input.expectedHash !== current.prompt.hash) throw Object.assign(Error("changed"), { statusCode: 409 });
    current = { ...current, prompt: { field: "prompt", text: input.text, hash: "c".repeat(64) } };
    return current.prompt;
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "资源库" }));
  fireEvent.click(await screen.findByText("管理 Agent 启动提示词"));
  fireEvent.change(await screen.findByLabelText("提示词"), { target: { value: "Shared draft" } });
  expect(screen.queryByLabelText("Memory")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /Prompt Agent/ }));
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "提示词与记忆" }), { button: 0 });
  await waitFor(() => expect(screen.getByLabelText("提示词")).toHaveValue("Shared draft"));
  fireEvent.click(screen.getByRole("button", { name: "保存提示词" }));
  await waitFor(() => expect(bridge.saveAgentDocument).toHaveBeenCalledTimes(1));
  expect(bridge.saveAgentDocument).toHaveBeenLastCalledWith({
    agentId: "a",
    field: "prompt",
    text: "Shared draft",
    expectedHash: "a".repeat(64),
  });
  fireEvent.click(screen.getByRole("button", { name: "资源库" }));
  fireEvent.click(await screen.findByText("管理 Agent 启动提示词"));
  await waitFor(() => expect(screen.getByLabelText("提示词")).toHaveValue("Shared draft"));
  fireEvent.change(screen.getByLabelText("提示词"), { target: { value: "Keep local" } });
  current = document("a", "External", "d".repeat(64));
  fireEvent.click(screen.getByRole("button", { name: "保存提示词" }));
  await screen.findByLabelText("文件中的最新提示词");
  expect(screen.getByLabelText("提示词")).toHaveValue("Keep local");
  expect(screen.getByRole("button", { name: "保存提示词" })).toBeDisabled();
});
it("shares unknown-save protection with the existing editor and keeps each Agent's draft", async () => {
  const { bridge } = makeBridge(),
    documents = new AgentDocumentsClient(bridge),
    resources = new ResourceClient(bridge),
    agents = [agent, { ...agent, id: "b", name: "Other Agent" }];
  bridge.agentDocuments.mockImplementation(async (id) => document(id));
  bridge.saveAgentDocument.mockRejectedValue(Error("lost ACK"));
  const view = render(<ResourcesPage client={resources} documents={documents} agents={agents} ready />);
  fireEvent.click(screen.getByText("管理 Agent 启动提示词"));
  fireEvent.change(await screen.findByLabelText("提示词"), { target: { value: "A draft" } });
  fireEvent.click(screen.getByRole("button", { name: "保存提示词" }));
  await screen.findByText(/原提交结果未确认/);
  fireEvent.change(screen.getByLabelText("提示词所属 Agent"), { target: { value: "b" } });
  await waitFor(() => expect(screen.getByLabelText("提示词")).toHaveValue("Original"));
  fireEvent.change(screen.getByLabelText("提示词"), { target: { value: "B draft" } });
  view.unmount();
  render(<ResourcesPage client={resources} documents={documents} agents={agents} ready />);
  fireEvent.click(screen.getByText("管理 Agent 启动提示词"));
  expect(screen.getByLabelText("提示词")).toHaveValue("A draft");
  expect(screen.getByRole("button", { name: "保存提示词" })).toBeDisabled();
  expect(documents.draft("b", "prompt")?.draft).toBe("B draft");
  expect(bridge.saveAgentDocument).toHaveBeenCalledTimes(1);
});
it("opens the worker resource prompt editor from its actual workspace and shares drafts with worker Agent configuration", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" },
    snapshot = { ...emptySnapshot(), agents: [agent] };
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  bridge.remoteSkills.mockResolvedValue([
    { id: "worker-skill", revision: 1, kind: "skill", name: "Worker Skill", sourceRoot: "/skills/worker" },
  ]);
  bridge.remoteMcp.mockResolvedValue([]);
  bridge.remoteAgentResources.mockResolvedValue({ agentId: agent.id, resourceIds: [], revision: 0 });
  bridge.remoteAgentDocuments.mockImplementation(async ({ agentId }) => document(agentId));
  const view = render(
    <RemoteWorkspace
      client={devices}
      workspace={{ target, snapshot, profiles: [], bindings: {} }}
      connected
      connectionGeneration={1}
      writable
      busy={false}
      pollPaused={() => {}}
    />,
  );
  const openAgentDirectory = (nonce: number) =>
    view.rerender(
      <RemoteWorkspace
        client={devices}
        workspace={{ target, snapshot, profiles: [], bindings: {} }}
        connected
        connectionGeneration={1}
        writable
        busy={false}
        pollPaused={() => {}}
        requestedGroup={{ view: "agent-settings", nonce }}
      />,
    );
  fireEvent.click(screen.getByRole("button", { name: "资源库" }));
  fireEvent.click(screen.getByText("管理 Agent 启动提示词"));
  fireEvent.change(await screen.findByLabelText("提示词"), { target: { value: "Worker draft" } });
  fireEvent.click(screen.getByRole("button", { name: "返回远端会话" }));
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "a" } });
  openAgentDirectory(1);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(agent.name ?? agent.id) }));
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "提示词与记忆" }), { button: 0 });
  await waitFor(() => expect(screen.getByLabelText("提示词")).toHaveValue("Worker draft"));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Skills 与 MCP" }), { button: 0 });
  const workerSkill = await screen.findByRole("switch", { name: /Worker Skill/ });
  await waitFor(() => expect(workerSkill).toBeEnabled());
  fireEvent.click(workerSkill);
  const back = screen.getByRole("button", { name: "返回远端会话" });
  fireEvent.click(back);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("离开并保留草稿"));
  expect(workerSkill).toBeChecked();
  confirm.mockReturnValue(true);
  fireEvent.click(back);
  fireEvent.click(await screen.findByRole("button", { name: "资源库" }));
  await screen.findByText("管理 Agent 启动提示词");
  fireEvent.click(screen.getByRole("button", { name: "返回远端会话" }));
  openAgentDirectory(2);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(agent.name ?? agent.id) }));
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "Skills 与 MCP" }), { button: 0 });
  expect(await screen.findByRole("switch", { name: /Worker Skill/ })).toBeChecked();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "提示词与记忆" }), { button: 0 });
  expect(await screen.findByLabelText("提示词")).toHaveValue("Worker draft");
  expect(bridge.selectRemoteAgentResources).not.toHaveBeenCalled();
  expect(bridge.agentDocuments).not.toHaveBeenCalled();
  expect(bridge.saveAgentDocument).not.toHaveBeenCalled();
});

it("guards real Agent detail navigation and keeps each tab draft while comparing and saving memory", async () => {
  const { bridge } = makeBridge({ ...emptySnapshot(), agents: [agent] });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  let current = document(agent.id);
  bridge.skillResources.mockResolvedValue([
    { id: "doc", kind: "skill", revision: 1, name: "Docs", sourceRoot: "/skills/doc" },
    { id: "build", kind: "skill", revision: 1, name: "Build", sourceRoot: "/skills/build" },
  ]);
  bridge.mcpResources.mockResolvedValue([
    { id: "tools", name: "Tools", revision: 1, kind: "mcp", transport: "http", environmentKeys: [], headerNames: [] },
  ]);
  bridge.agentDocuments.mockImplementation(async () => current);
  bridge.saveAgentDocument.mockImplementation(async (input) => {
    if (input.expectedHash !== current.memory.hash) throw Object.assign(Error("changed"), { statusCode: 409 });
    current = { ...current, memory: { field: "memory", text: input.text, hash: "f".repeat(64) } };
    return current.memory;
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /Prompt Agent/ }));
  const tab = async (name: string) => fireEvent.mouseDown(await screen.findByRole("tab", { name }), { button: 0 });
  await tab("提示词与记忆");
  const memory = await screen.findByRole("textbox", { name: "Memory" });
  fireEvent.change(memory, { target: { value: "local memory" } });
  await tab("Skills 与 MCP");
  const docs = await screen.findByRole("switch", { name: /Docs/ });
  await waitFor(() => expect(docs).toBeEnabled());
  fireEvent.click(docs);
  const skills = screen.getByRole("region", { name: "Skills" });
  expect(within(skills).getAllByRole("switch")[0]).toBe(docs);
  const mcp = screen.getByRole("switch", { name: /Tools/ });
  fireEvent.click(screen.getByText("Tools"));
  expect(mcp).toBeChecked();
  const mcpSearch = screen.getByRole("searchbox", { name: "搜索 MCP" });
  fireEvent.change(mcpSearch, { target: { value: "missing" } });
  expect(screen.queryByRole("switch", { name: /Tools/ })).not.toBeInTheDocument();
  fireEvent.change(mcpSearch, { target: { value: "" } });
  expect(screen.getByRole("switch", { name: /Tools/ })).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: "仅看已启用" }));
  expect(screen.queryByRole("switch", { name: /Build/ })).not.toBeInTheDocument();
  await tab("基本设置");
  await tab("提示词与记忆");
  expect(memory).toHaveValue("local memory");
  current = { ...current, memory: { field: "memory", text: "outside memory", hash: "e".repeat(64) } };
  fireEvent.click(screen.getByRole("button", { name: "保存Memory" }));
  const latest = await screen.findByRole("textbox", { name: "文件中的最新Memory" });
  expect(latest).toHaveValue("outside memory");
  expect(latest.closest("[data-comparison=true]")).not.toBeNull();
  expect(latest.closest("[data-comparison=true]")).toBe(memory.closest("[data-comparison=true]"));
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("离开并保留草稿"));
  expect(memory).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "已比较，保留草稿" }));
  fireEvent.change(memory, { target: { value: "outside memory + local memory" } });
  fireEvent.click(screen.getByRole("button", { name: "保存Memory" }));
  await waitFor(() =>
    expect(bridge.saveAgentDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "outside memory + local memory",
        expectedHash: "e".repeat(64),
      }),
    ),
  );
  expect(bridge.selectAgentResources).not.toHaveBeenCalled();
  fireEvent.change(memory, { target: { value: "draft remains" } });
  await tab("Skills 与 MCP");
  expect(docs).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "资源库" }));
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("放弃未保存的工具选择"));
  expect(docs).toBeChecked();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "资源库" }));
  await screen.findByText("管理 Agent 启动提示词");
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /Prompt Agent/ }));
  await tab("Skills 与 MCP");
  expect(await screen.findByRole("switch", { name: /Docs/ })).not.toBeChecked();
  await tab("提示词与记忆");
  expect(await screen.findByRole("textbox", { name: "Memory" })).toHaveValue("draft remains");
});
