import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { RemoteActionStatus } from "./remote-action-status";
import { RemoteConversationPanes } from "./remote-panes";
import { makeBridge, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
it("an archive without any pane updates its read-only recovery button after disconnect and reconnect", async () => {
  const f = makeBridge(),
    target = { hostId: "h", instanceId: "worker" },
    devices = makeDevicesClient(f.bridge, target),
    registry = new RemoteConversationPanes(devices);
  f.bridge.cancelRemoteExecution.mockRejectedValue(Error("ACK lost"));
  await registry.actions
    .run(
      { ...target, primaryInstanceId: "test-runtime" },
      "Device A",
      { id: "e", agentId: "a", conversationId: "c", input: "original", status: "unknown", attempts: 1 },
      "cancelExecution",
    )
    .catch(() => {});
  render(<RemoteActionStatus registry={registry} />);
  expect(screen.getByRole("button", { name: "只读核对原执行操作" })).toBeEnabled();
  act(() => devices.setState({ hostId: "h", phase: "disconnected" }));
  expect(screen.getByRole("button", { name: "只读核对原执行操作" })).toBeDisabled();
  act(() =>
    devices.setState({
      hostId: "h",
      phase: "connected",
      runtime: { role: "worker", instanceId: "worker", phase: "ready", healthy: true, cron: "suspended" },
    }),
  );
  expect(screen.getByRole("button", { name: "只读核对原执行操作" })).toBeEnabled();
  expect(f.bridge.cancelRemoteExecution).toHaveBeenCalledOnce();
});
