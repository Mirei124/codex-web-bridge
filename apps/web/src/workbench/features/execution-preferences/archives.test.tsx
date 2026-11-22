import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { WorkbenchClientsProvider, useWorkbenchClients } from "../../clients-context";
import type { WorkbenchClients } from "../../clients";
import { makeBridge } from "../../test-bridge";
import { ExecutionOptionsArchives } from "./archives";
afterEach(cleanup);
function setup() {
  const f = makeBridge();
  let clients!: WorkbenchClients;
  function Capture() {
    clients = useWorkbenchClients();
    return <ExecutionOptionsArchives />;
  }
  render(
    <WorkbenchClientsProvider bridge={f.bridge}>
      <Capture />
    </WorkbenchClientsProvider>,
  );
  return { ...f, clients };
}
it("keeps the original unknown settings proof visible after changing the primary instance", async () => {
  const { bridge, clients } = setup();
  bridge.saveConversationExecutionPreferences.mockRejectedValue(Error("ACK lost"));
  await act(async () => {
    clients.executionPreferencesSources.connectPrimary({ status: "ready", instanceId: "origin-a" });
    const client = clients.executionPreferencesSources.get({
      kind: "primary",
      instanceId: "origin-a",
      label: "Original primary",
    });
    client.begin("c", "codex", { revision: 0, model: null, reasoningEffort: null });
    client.change("c", { model: "custom/original" });
    await client.apply("c");
    clients.executionPreferencesSources.connectPrimary({ status: "ready", instanceId: "origin-b" });
  });
  expect(screen.getByText(/Original primary.*origin-a/)).toBeInTheDocument();
  expect(screen.getByText(/custom\/original/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "只读核对原设置回执" })).toBeDisabled();
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce();
});
it("does not offer an active old remote Quick check when its cached adapter is disconnected", async () => {
  const { bridge, clients } = setup();
  const target = { hostId: "worker", instanceId: "old-instance" };
  vi.spyOn(clients.devicesClient, "mutation").mockRejectedValue(Error("ACK lost"));
  await act(async () => {
    clients.devicesClient.connectPrimary({ status: "ready", instanceId: "fixture-primary" });
    clients.devicesClient.setState({
      hostId: "worker",
      phase: "connected",
      runtime: { role: "worker", instanceId: "old-instance", phase: "ready", healthy: true, cron: "suspended" },
    });
    const adapter = clients.devicesClient.quickAdapter(target);
    adapter.connection(true, 1);
    adapter.quick.begin("q", "a", { revision: 0, defaultAgentId: "a", defaultCwd: "/tmp", onboardingHandled: true });
    adapter.quick.change("q", { text: "original first" });
    await adapter.quick.submit("q", "codex");
    clients.devicesClient.setState({ hostId: "worker", phase: "disconnected" });
  });
  expect(screen.getByText(/来源.*worker.*old-instance/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "只读核对原首消息" })).toBeDisabled();
  expect(bridge.startRemoteConversation).not.toHaveBeenCalled();
});
