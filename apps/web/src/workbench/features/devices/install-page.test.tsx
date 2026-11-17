import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DevicesPage } from "../devices-page";
import { DevicesClient } from "./client";
import { makeBridge } from "../../test-bridge";
import type { ServerInstallReceipt } from "@cwb/runtime-core";
afterEach(cleanup);
it("opens installation from real devices navigation and preserves draft/original ID across close", async () => {
  const { bridge } = makeBridge();
  bridge.serverInstallReceipts.mockResolvedValue({ receipts: [] });
  bridge.chooseServerPackageDirectory.mockResolvedValue("/server/release");
  bridge.previewServerInstall.mockResolvedValue({
    previewId: "00000000-0000-4000-8000-000000000001",
    fingerprint: `SHA256:${"a".repeat(43)}`,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    destination: "/new",
    source: { buildId: "a".repeat(64), bundleHash: "b".repeat(64), files: [] },
  });
  let rejectConfirmation!: (error: Error) => void;
  const confirmation = {
    promise: new Promise<ServerInstallReceipt>((_resolve, reject) => {
      rejectConfirmation = reject;
    }),
  };
  bridge.confirmServerInstall.mockReturnValue(confirmation.promise);
  bridge.serverInstallReceipt.mockResolvedValue(null);
  const client = new DevicesClient(bridge);
  render(
    <DevicesPage
      client={client}
      active
      desktop={{ status: "ready", ownership: "attached", instanceId: "00000000-0000-4000-8000-000000000003" }}
      onLocal={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "上传安装 Server" }));
  fireEvent.click(screen.getByRole("button", { name: "选择主 Server 包目录" }));
  await waitFor(() => expect(screen.getByLabelText("主 Server 包目录")).toHaveValue("/server/release"));
  fireEvent.change(screen.getByLabelText("目标 SSH 主机"), { target: { value: "host.test" } });
  fireEvent.change(screen.getByLabelText("目标 SSH 用户"), { target: { value: "user" } });
  fireEvent.change(screen.getByLabelText("目标新安装目录（绝对路径）"), { target: { value: "/new" } });
  fireEvent.click(screen.getByRole("button", { name: "预览安装与 SSH 指纹" }));
  await screen.findByRole("heading", { name: "确认本次复制" });
  fireEvent.click(screen.getByLabelText("已核对指纹、来源和新目录，允许本次上传"));
  fireEvent.change(screen.getByLabelText("本次安装 SSH 密码"), { target: { value: "private-secret" } });
  fireEvent.click(screen.getByRole("button", { name: "确认上传五文件（不启动）" }));
  await waitFor(() => expect(bridge.confirmServerInstall).toHaveBeenCalledTimes(1));
  const id = client.installations.getSnapshot().pendingId!;
  fireEvent.click(screen.getByRole("button", { name: "返回设备管理" }));
  fireEvent.click(screen.getByRole("button", { name: "上传安装 Server" }));
  expect(client.installations.getSnapshot().pendingId).toBe(id);
  expect(screen.getByLabelText("目标 SSH 主机")).toHaveValue("host.test");
  expect(screen.queryByDisplayValue("private-secret")).not.toBeInTheDocument();
  rejectConfirmation(Error("lost ACK"));
  await screen.findByText("lost ACK");
  expect(screen.getByRole("button", { name: "预览安装与 SSH 指纹" })).toBeDisabled();
  expect(bridge.confirmServerInstall).toHaveBeenCalledTimes(1);
});
