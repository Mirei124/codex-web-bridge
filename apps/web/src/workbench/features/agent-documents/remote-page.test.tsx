import { it, afterEach, expect } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { RemoteAgentDocuments } from "./remote-page";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
it("shows device-owned Agent file paths and keeps distinct drafts when switching Agents or panels", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" };
  bridge.remoteAgentDocuments.mockImplementation(async ({ agentId }) => ({
    agentId,
    prompt: { field: "prompt", text: `prompt-${agentId}`, hash: "a".repeat(64) },
    memory: { field: "memory", text: `memory-${agentId}`, hash: "b".repeat(64) },
    paths: { prompt: `/remote/${agentId}/prompt.md`, memory: `/remote/${agentId}/memory.md` },
    writes: [],
  }));
  const props = {
      devices,
      workspace: { target, snapshot: emptySnapshot(), profiles: [], bindings: {} },
      connected: true,
      generation: 1,
      active: true,
      ready: true,
      deviceLabel: "执行设备",
    },
    agent = { id: "a", engine: "codex", name: "A" };
  const view = render(<RemoteAgentDocuments {...props} agent={agent} />);
  await screen.findByText("/remote/a/memory.md");
  fireEvent.change(screen.getByLabelText("Memory"), { target: { value: "A draft" } });
  view.rerender(<RemoteAgentDocuments {...props} agent={{ ...agent, id: "b", name: "B" }} />);
  await waitFor(() => expect(screen.getByLabelText("Memory")).toHaveValue("memory-b"));
  fireEvent.change(screen.getByLabelText("Memory"), { target: { value: "B draft" } });
  view.rerender(<RemoteAgentDocuments {...props} agent={agent} active={false} />);
  view.rerender(<RemoteAgentDocuments {...props} agent={agent} />);
  expect(screen.getByLabelText("Memory")).toHaveValue("A draft");
  expect(screen.getByRole("heading", { name: "A 的配置", level: 2 })).toBeInTheDocument();
  view.rerender(<RemoteAgentDocuments {...props} agent={{ ...agent, id: "b", name: "B" }} />);
  expect(screen.getByLabelText("Memory")).toHaveValue("B draft");
  expect(bridge.agentDocuments).not.toHaveBeenCalled();
});
