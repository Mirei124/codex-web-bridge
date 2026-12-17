import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Workbench } from "../../Workbench";
import { LocalServerPage } from "./page";
import { OwnedServerClient } from "./client";
import { makeBridge } from "../../test-bridge";
afterEach(cleanup);
it("keeps the Electron management entry usable when the primary is offline and omits it in Dashboard", async () => {
  const { bridge } = makeBridge();
  bridge.state.mockResolvedValue({ status: "failed", ownership: "owned", message: "offline" });
  const first = render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "本机服务" }));
  await screen.findByRole("heading", { name: "Electron 自有 Server" });
  expect(await screen.findByRole("button", { name: "启动自有 Server" })).toBeEnabled();
  expect(bridge.localOwnedServerState).toHaveBeenCalled();
  first.unmount();
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  expect(screen.queryByRole("button", { name: "本机服务" })).not.toBeInTheDocument();
});
it("stops without quitting and allows start only after main confirms stopped", async () => {
  const { bridge } = makeBridge(),
    client = new OwnedServerClient(bridge);
  bridge.localOwnedServerState.mockResolvedValue({
    revision: 1,
    desktop: { status: "ready", ownership: "owned", instanceId: "one" },
  });
  bridge.localOwnedServerCommand.mockImplementation(async (input) => ({ ...input, state: "sending" }));
  render(<LocalServerPage client={client} active desktop={{ status: "ready", ownership: "owned" }} />);
  const stop = await screen.findByRole("button", { name: "停止自有 Server" });
  await waitFor(() => expect(stop).toBeEnabled());
  fireEvent.click(stop);
  await waitFor(() => expect(bridge.localOwnedServerCommand).toHaveBeenCalledTimes(1));
  const original = client.getState().pendingId!;
  expect(screen.getByRole("button", { name: "启动自有 Server" })).toBeDisabled();
  expect(bridge.requestQuit).not.toHaveBeenCalled();
  bridge.localOwnedServerState.mockResolvedValue({ revision: 2, desktop: { status: "stopped", ownership: "owned" } });
  bridge.localOwnedServerReceipt.mockResolvedValue({
    requestId: original,
    action: "stop",
    expectedRevision: 1,
    state: "confirmed",
    result: { revision: 2, desktop: { status: "stopped", ownership: "owned" } },
  });
  fireEvent.click(screen.getByRole("button", { name: "只读核对原本机操作" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "启动自有 Server" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "启动自有 Server" }));
  await waitFor(() => expect(bridge.localOwnedServerCommand).toHaveBeenCalledTimes(2));
  expect(bridge.localOwnedServerCommand.mock.calls[1][0]).toMatchObject({ action: "start", expectedRevision: 2 });
  expect(screen.getByRole("heading", { name: "本机 Server 管理" })).toBeInTheDocument();
  expect(bridge.requestQuit).not.toHaveBeenCalled();
});
