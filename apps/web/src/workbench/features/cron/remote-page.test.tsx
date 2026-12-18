import { afterEach, it, expect } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../../test-bridge";
import { RemoteCron } from "./remote-page";
import type { RemoteMutationResult, CronPlan } from "@cwb/runtime-core";
afterEach(cleanup);
it("preserves a device draft across panels and typing during its own save, with unknown read-only controls", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" },
    late = deferred<RemoteMutationResult<CronPlan>>();
  bridge.remoteCronSnapshot.mockResolvedValue({ timezone: "UTC", ready: true, plans: [], runs: [] });
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  bridge.createRemoteCronPlan.mockReturnValue(late.promise);
  const props = {
    devices,
    workspace: { target, snapshot: emptySnapshot(), profiles: [], bindings: {} },
    connected: true,
    generation: 1,
    active: true,
    ready: true,
    deviceLabel: "设备A",
    onClose: () => {},
    onConversation: () => {},
  };
  const view = render(<RemoteCron {...props} />);
  await screen.findByText("UTC");
  expect(screen.getByRole("button", { name: "返回远端会话" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
  expect(screen.queryByRole("button", { name: "返回远端会话" })).toBeNull();
  expect(screen.getByRole("button", { name: "返回计划列表" }).closest(".panel-header")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回计划列表" }));
  expect(screen.getByRole("button", { name: "返回远端会话" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "新建计划" }));
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "submitted" } });
  fireEvent.submit(screen.getByRole("form", { name: "新建计划" }));
  await waitFor(() => expect(bridge.createRemoteCronPlan).toHaveBeenCalledOnce());
  view.rerender(<RemoteCron {...props} ready={false} />);
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "later typing" } });
  expect(screen.getByLabelText("名称")).toHaveValue("later typing");
  view.rerender(<RemoteCron {...props} active={false} />);
  late.resolve({
    state: { hostId: target.hostId, phase: "connected" },
    operation: {
      ...target,
      requestId: "outer",
      action: "createCronPlan",
      target: "plan",
      requestHash: "a".repeat(64),
      state: "unknown",
      createdAt: "now",
      updatedAt: "now",
    },
  });
  await late.promise.catch(() => {});
  view.rerender(<RemoteCron {...props} />);
  expect(screen.getByLabelText("名称")).toHaveValue("later typing");
  await screen.findByRole("heading", { name: "原操作待核对" });
  expect(screen.getByRole("button", { name: "创建并启用" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "返回计划列表" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "只读核对原操作" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "结束核对（不撤销原提交）" })).toBeEnabled());
  expect(bridge.createRemoteCronPlan).toHaveBeenCalledOnce();
  expect(bridge.cronSnapshot).not.toHaveBeenCalled();
  view.rerender(<RemoteCron {...props} connected={false} generation={2} ready={false} />);
  expect(screen.getByText(/连接已断开，远端可能继续调度，重连核对/)).toBeVisible();
  expect(screen.queryByText("调度已就绪")).not.toBeInTheDocument();
});
