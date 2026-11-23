import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Workbench } from "../../Workbench";
import { ResourceClient } from "./client";
import { ResourcesPage } from "../resources-page";
import { AgentDocumentsClient } from "../agent-documents/client";
import { RemoteWorkspace } from "../devices/workspace";
import { emptySnapshot, makeBridge, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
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
  fireEvent.click(screen.getByRole("button", { name: "Agent 配置" }));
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
  bridge.remoteSkills.mockResolvedValue([]);
  bridge.remoteMcp.mockResolvedValue([]);
  bridge.remoteAgentDocuments.mockImplementation(async ({ agentId }) => document(agentId));
  render(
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
  fireEvent.click(screen.getByRole("button", { name: "资源库" }));
  fireEvent.click(screen.getByText("管理 Agent 启动提示词"));
  fireEvent.change(await screen.findByLabelText("提示词"), { target: { value: "Worker draft" } });
  fireEvent.click(screen.getByRole("button", { name: "返回远端会话" }));
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "配置 Agent" }));
  await waitFor(() => expect(screen.getByLabelText("提示词")).toHaveValue("Worker draft"));
  expect(bridge.agentDocuments).not.toHaveBeenCalled();
  expect(bridge.saveAgentDocument).not.toHaveBeenCalled();
});
