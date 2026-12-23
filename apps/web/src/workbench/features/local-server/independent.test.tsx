import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { makeBridge } from "../../test-bridge";
import { IndependentServerClient } from "./independent-client";
import { IndependentServerPanel } from "./independent-page";
import type { LocalInstallPreview, LocalServerOperation } from "@cwb/desktop-contracts";
afterEach(cleanup);
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  instanceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const source = { bundleHash: "a".repeat(64), buildId: "b".repeat(64), files: [] };
const original: LocalServerOperation = {
  requestId: id,
  installId: id,
  action: "install",
  state: "confirmed",
  directory: "/profile/server-installations/a",
  createdAt: "2026-11-17T01:00:00.000Z",
  source,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
it("distinguishes the initial installation read from a confirmed empty list", async () => {
  const { bridge } = makeBridge(),
    client = new IndependentServerClient(bridge);
  const detection = deferred<Awaited<ReturnType<typeof bridge.localServerDetect>>>();
  bridge.localServerDetect.mockReturnValue(detection.promise);
  render(<IndependentServerPanel client={client} active />);
  expect(screen.queryByText(/暂无记录/)).not.toBeInTheDocument();
  expect(screen.getByText("正在读取…")).toBeVisible();
  detection.resolve({ platform: "linux", architecture: "x64", supported: true, programs: {}, installations: [] });
  expect(await screen.findByText(/暂无记录/)).toBeVisible();
});

it("keeps selection/install metadata copy-only and requires explicit service status before an instance-fenced stop", async () => {
  const { bridge } = makeBridge();
  bridge.localServerDetect.mockResolvedValue({
    platform: "linux",
    architecture: "x64",
    supported: true,
    programs: {},
    installations: [original],
  });
  bridge.localServerStatus.mockResolvedValue({
    phase: "ready",
    role: "primary",
    instanceId,
    pid: 2,
    address: "http://127.0.0.1:12345",
    cron: "running",
    healthy: true,
  });
  bridge.localServerCommand.mockImplementation(async (input) => ({
    ...input,
    state: "sending",
    createdAt: original.createdAt,
  }));
  const client = new IndependentServerClient(bridge);
  render(<IndependentServerPanel client={client} active />);
  const installation = await screen.findByRole("button", { name: "选择此安装 aaaaaaaa" });
  expect(installation).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(installation);
  expect(installation).toHaveAttribute("aria-pressed", "true");
  expect(bridge.localServerStatus).not.toHaveBeenCalled();
  expect(bridge.localServerCommand).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "停止当前独立本机实例" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "读取独立服务状态（执行固定 CLI）" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "停止当前独立本机实例" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "停止当前独立本机实例" }));
  await waitFor(() => expect(bridge.localServerCommand).toHaveBeenCalledTimes(1));
  expect(bridge.localServerCommand.mock.calls[0][0]).toMatchObject({
    action: "stop",
    installId: id,
    expectedInstanceId: instanceId,
  });
  expect(bridge.requestQuit).not.toHaveBeenCalled();
});
it("does not downgrade a completed read with delayed install ACK and keeps unknown IDs without resubmission", async () => {
  const { bridge } = makeBridge(),
    client = new IndependentServerClient(bridge);
  bridge.localServerChoosePackage.mockResolvedValue({ selectionId: "selection", path: "/chosen", source });
  const preview: LocalInstallPreview = {
    previewId: "preview",
    requestId: id,
    directory: original.directory!,
    source,
    expiresAt: "2026-11-17T02:00:00.000Z",
  };
  bridge.localServerInstallPreview.mockResolvedValue(preview);
  const ack = deferred<LocalServerOperation>();
  bridge.localServerInstall.mockReturnValue(ack.promise);
  await client.choose();
  await client.preview();
  const posting = client.install();
  bridge.localServerReceipt.mockResolvedValue(original);
  await client.receipt(id);
  ack.resolve({ ...original, state: "sending" });
  await posting;
  expect(client.getState().records[0].state).toBe("confirmed");
  expect(bridge.localServerStatus).not.toHaveBeenCalled();
  client.finishEditing();
  const second = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  bridge.localServerInstallPreview.mockResolvedValue({ ...preview, requestId: second });
  await client.choose();
  await client.preview();
  bridge.localServerInstall.mockRejectedValue(Error("lost ACK"));
  await client.install();
  bridge.localServerReceipt.mockResolvedValue(null);
  await client.receipt(second);
  await client.install();
  expect(bridge.localServerInstall).toHaveBeenCalledTimes(2);
  expect(client.getState().pendingId).toBe(second);
  expect(client.getState().readError).toContain("不证明未执行");
});
it("merges refreshed original outcomes while protecting a newer direct receipt from a delayed index", async () => {
  const { bridge } = makeBridge(),
    client = new IndependentServerClient(bridge);
  bridge.localServerDetect.mockResolvedValue({
    platform: "linux",
    architecture: "x64",
    supported: true,
    programs: {},
    installations: [{ ...original, state: "sending" }],
  });
  await client.refresh();
  const index = deferred<Awaited<ReturnType<typeof bridge.localServerDetect>>>();
  bridge.localServerDetect.mockReturnValue(index.promise);
  const reading = client.refresh();
  bridge.localServerReceipt.mockResolvedValue(original);
  await client.receipt(id);
  index.resolve({
    platform: "linux",
    architecture: "x64",
    supported: true,
    programs: {},
    installations: [{ ...original, state: "sending" }],
  });
  await reading;
  expect(client.getState().records[0].state).toBe("confirmed");
  const next = new IndependentServerClient(bridge);
  bridge.localServerDetect.mockResolvedValue({
    platform: "linux",
    architecture: "x64",
    supported: true,
    programs: {},
    installations: [{ ...original, state: "sending" }],
  });
  await next.refresh();
  bridge.localServerDetect.mockResolvedValue({
    platform: "linux",
    architecture: "x64",
    supported: true,
    programs: {},
    installations: [original],
  });
  await next.refresh();
  expect(next.getState().records[0].state).toBe("confirmed");
});

it("shows a confirmed start beside the controls and retires the earlier stopped status without executing another CLI", async () => {
  const { bridge } = makeBridge();
  bridge.localServerDetect.mockResolvedValue({
    platform: "linux",
    architecture: "x64",
    supported: true,
    programs: {},
    installations: [original],
  });
  bridge.localServerStatus.mockResolvedValue({ phase: "stopped", cron: "suspended" });
  bridge.localServerCommand.mockImplementation(async (input) => ({
    ...input,
    state: "confirmed",
    createdAt: new Date().toISOString(),
    status: {
      phase: "ready",
      role: "primary",
      instanceId,
      pid: 1,
      address: "http://127.0.0.1:12345",
      cron: "running",
      healthy: true,
    },
  }));
  const client = new IndependentServerClient(bridge);
  render(<IndependentServerPanel client={client} active />);
  fireEvent.click(await screen.findByRole("button", { name: "选择此安装 aaaaaaaa" }));
  fireEvent.click(screen.getByRole("button", { name: "读取独立服务状态（执行固定 CLI）" }));
  const start = screen.getByRole("button", { name: "启动独立本机 Server" });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await screen.findByText(/原启动操作已确认/);
  expect(screen.queryByText(/最近显式读取：stopped/)).not.toBeInTheDocument();
  expect(start).toBeDisabled();
  expect(screen.getByRole("button", { name: "停止当前独立本机实例" })).toBeDisabled();
  expect(bridge.localServerStatus).toHaveBeenCalledTimes(1);
  expect(bridge.localServerCommand).toHaveBeenCalledTimes(1);
});

async function prepareCopy() {
  const { bridge } = makeBridge(),
    client = new IndependentServerClient(bridge);
  bridge.localServerChoosePackage.mockResolvedValue({ selectionId: "selection", path: "/chosen", source });
  bridge.localServerInstallPreview.mockResolvedValue({
    previewId: "preview",
    requestId: id,
    directory: original.directory!,
    source,
    expiresAt: "2026-11-17T02:00:00.000Z",
  });
  await client.choose();
  await client.preview();
  return { bridge, client };
}

it("clears an interrupted copy only when its own receipt is confirmed, preserving other operation errors", async () => {
  const { bridge, client } = await prepareCopy();
  bridge.localServerInstall.mockRejectedValue(Error("lost ACK"));
  await client.install();
  const error = client.getState().error;
  expect(error).toBeTruthy();
  bridge.localServerReceipt.mockResolvedValue({ ...original, state: "unknown" });
  await client.receipt(id);
  expect(client.getState().error).toBe(error);
  const unrelated = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  bridge.localServerReceipt.mockResolvedValue({ ...original, requestId: unrelated });
  await client.receipt(unrelated);
  expect(client.getState().error).toBe(error);
  bridge.localServerReceipt.mockResolvedValue(original);
  await client.receipt(id);
  expect(client.getState().error).toBeUndefined();
  expect(client.getState().records.find((record) => record.requestId === id)?.state).toBe("confirmed");
  bridge.localServerChoosePackage.mockRejectedValue(Error("new selection failed"));
  await client.choose();
  const selectionError = client.getState().error;
  expect(selectionError).toBeTruthy();
  await client.receipt(id);
  expect(client.getState().error).toBe(selectionError);
  expect(bridge.localServerInstall).toHaveBeenCalledTimes(1);
});

it("does not reintroduce a copy error after its confirmed receipt arrives before the original command failure", async () => {
  const { bridge, client } = await prepareCopy();
  let reject!: (reason: Error) => void;
  bridge.localServerInstall.mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  const posting = client.install();
  bridge.localServerReceipt.mockResolvedValue(original);
  await client.receipt(id);
  reject(Error("late command failure"));
  await posting;
  expect(client.getState().error).toBeUndefined();
  expect(client.getState().records[0].state).toBe("confirmed");
});

it("clears an interrupted service command from the matching refreshed record while retaining an unrelated error", async () => {
  const { bridge } = makeBridge(),
    client = new IndependentServerClient(bridge);
  client.selectInstall(id);
  bridge.localServerStatus.mockResolvedValue({ phase: "stopped", cron: "suspended" });
  await client.status();
  bridge.localServerCommand.mockRejectedValue(Error("lost service ACK"));
  await client.command("start");
  const command = client.getState().records[0];
  const error = client.getState().error;
  expect(error).toBeTruthy();
  expect(command.state).toBe("unknown");
  bridge.localServerReceipt.mockResolvedValue(original);
  await client.receipt(id);
  expect(client.getState().error).toBe(error);
  bridge.localServerOperations.mockResolvedValue({ operations: [{ ...command, state: "confirmed" }] });
  await client.refresh();
  expect(client.getState().error).toBeUndefined();
  expect(client.getState().records.find((record) => record.requestId === command.requestId)?.state).toBe("confirmed");
  expect(bridge.localServerCommand).toHaveBeenCalledTimes(1);
});
