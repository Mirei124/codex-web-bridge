import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DevicesPage } from "../devices-page";
import { makeBridge, makeDevicesClient } from "../../test-bridge";
import type { ServerInstallReceipt, ServerInstallFile } from "@cwb/runtime-core";
afterEach(cleanup);
it.each([
  ["cwb-server", "SHA256SUMS", "manifest.json"],
  ["cwb-server", "README.txt", "THIRD_PARTY_NOTICES.txt", "SHA256SUMS", "manifest.json"],
] as ServerInstallFile["name"][][])(
  "opens installation with %j and preserves draft/original ID across close",
  async (...names) => {
    const { bridge } = makeBridge();
    bridge.serverInstallReceipts.mockResolvedValue({ receipts: [] });
    bridge.chooseServerPackageDirectory.mockResolvedValue("/server/release");
    bridge.previewServerInstall.mockResolvedValue({
      previewId: "00000000-0000-4000-8000-000000000001",
      fingerprint: `SHA256:${"a".repeat(43)}`,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      destination: "/new",
      source: {
        buildId: "a".repeat(64),
        bundleHash: "b".repeat(64),
        files: names.map((name) => ({ name, bytes: 20, sha256: "a".repeat(64), mode: 0o644 })),
      },
    });
    bridge.previewRemoteBootstrap.mockResolvedValue({
      challengeId: "00000000-0000-4000-8000-000000000004",
      fingerprint: `SHA256:${"a".repeat(43)}`,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    bridge.probeRemoteBootstrap.mockResolvedValue({
      platform: "Linux",
      architecture: "x86_64",
      home: "/home/user",
      supported: true,
      programs: {},
    });
    let rejectConfirmation!: (error: Error) => void;
    const confirmation = {
      promise: new Promise<ServerInstallReceipt>((_resolve, reject) => {
        rejectConfirmation = reject;
      }),
    };
    bridge.confirmServerInstall.mockReturnValue(confirmation.promise);
    bridge.serverInstallReceipt.mockResolvedValue(null);
    const client = makeDevicesClient(bridge);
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
    const preview = screen.getByRole("button", { name: "预览安装与 SSH 指纹" });
    expect(preview).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "获取探测 SSH 指纹" }));
    fireEvent.click(await screen.findByLabelText("已核对该指纹，允许本次探测"));
    fireEvent.change(screen.getByLabelText("本次探测 SSH 密码"), { target: { value: "probe-memory-only" } });
    fireEvent.click(screen.getByRole("button", { name: "确认指纹并探测" }));
    await waitFor(() => expect(preview).toBeEnabled());
    fireEvent.click(preview);
    await screen.findByRole("heading", { name: "确认本次复制" });
    expect(screen.getByText("版本构建标识")).toBeVisible();
    const packageFiles = screen.getByText(`包完整性与原始文件（${names.length}）`);
    fireEvent.click(packageFiles);
    for (const name of names) expect(screen.getByText(`${name} · 20 bytes`)).toBeVisible();
    expect(screen.getByText("0.0.0.0:43123")).toBeVisible();
    fireEvent.click(screen.getByLabelText("已核对指纹、来源和新目录，允许本次上传"));
    fireEvent.change(screen.getByLabelText("本次安装 SSH 密码"), { target: { value: "private-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "确认上传安装包文件（不启动）" }));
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
  },
);
