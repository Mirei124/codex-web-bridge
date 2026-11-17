import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RemoteBootstrapResult } from "@cwb/runtime-core";
import { HostForm } from "./host-form";
import { DevicesClient } from "./client";
import { makeBridge, deferred } from "../../test-bridge";
afterEach(cleanup);
const fingerprint = "SHA256:" + "a".repeat(43);
const discovered: RemoteBootstrapResult = {
  platform: "Linux",
  architecture: "x86_64",
  supported: true,
  home: "/remote/home with spaces",
  programs: { server: "/remote/bin/cwb-server", codex: "/remote/bin/codex", claude: "/remote/bin/claude" },
};
function fixture() {
  const { bridge } = makeBridge();
  bridge.previewRemoteBootstrap.mockResolvedValue({
    challengeId: "00000000-0000-4000-8000-000000000001",
    fingerprint,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const onCreated = vi.fn();
  render(
    <HostForm bridge={bridge} client={new DevicesClient(bridge)} ready onCreated={onCreated} onCancel={() => {}} />,
  );
  fireEvent.change(screen.getByLabelText("SSH 主机"), { target: { value: "ssh.example.test" } });
  fireEvent.change(screen.getByLabelText("SSH 用户名"), { target: { value: "user" } });
  return { bridge, onCreated };
}
async function confirmProbe() {
  fireEvent.click(screen.getByRole("button", { name: "获取探测 SSH 指纹" }));
  await screen.findByText(fingerprint);
  fireEvent.click(screen.getByLabelText("已核对该指纹，允许本次探测"));
  fireEvent.change(screen.getByLabelText("本次探测 SSH 密码"), { target: { value: "probe-only-password" } });
  fireEvent.click(screen.getByRole("button", { name: "确认指纹并探测" }));
}
it("probes with SSH-only fields, requires fingerprint confirmation and prefers a discovered standalone Server without Node", async () => {
  const { bridge, onCreated } = fixture();
  bridge.probeRemoteBootstrap.mockResolvedValue(discovered);
  await confirmProbe();
  await waitFor(() => expect(screen.getByLabelText("服务启动方式")).toHaveValue("single-executable"));
  expect(bridge.previewRemoteBootstrap).toHaveBeenCalledWith({
    hostname: "ssh.example.test",
    port: 22,
    username: "user",
    authentication: "password",
  });
  expect(bridge.probeRemoteBootstrap).toHaveBeenCalledWith({
    challengeId: "00000000-0000-4000-8000-000000000001",
    fingerprint,
    password: "probe-only-password",
  });
  expect(screen.queryByLabelText("远端 Node 路径")).not.toBeInTheDocument();
  expect(screen.getByLabelText("远端单文件程序路径")).toHaveValue(discovered.programs.server);
  expect(screen.getByLabelText("远端应用数据目录")).toHaveValue(
    discovered.home + "/.local/share/cwb_workbench/remote-runtime",
  );
  fireEvent.click(screen.getByText("远端引擎（可选）"));
  expect(screen.getByLabelText("Codex 绝对路径")).toHaveValue(discovered.programs.codex);
  expect(screen.getByLabelText("Claude 绝对路径")).toHaveValue(discovered.programs.claude);
  expect(screen.getByLabelText("API 地址（HTTP/HTTPS origin）")).toHaveValue("");
  expect(screen.queryByLabelText("本次探测 SSH 密码")).not.toBeInTheDocument();
  expect(bridge.previewRemoteHost).not.toHaveBeenCalled();
  expect(onCreated).not.toHaveBeenCalled();
});
it("preserves later manual values and intentionally cleared engine paths while a probe is pending", async () => {
  const { bridge } = fixture(),
    pending = deferred<RemoteBootstrapResult>();
  bridge.probeRemoteBootstrap.mockReturnValue(pending.promise);
  fireEvent.change(screen.getByLabelText("服务启动方式"), { target: { value: "single-executable" } });
  await confirmProbe();
  expect(screen.getByLabelText("远端单文件程序路径")).toBeEnabled();
  fireEvent.change(screen.getByLabelText("远端单文件程序路径"), { target: { value: "/manual/server" } });
  fireEvent.change(screen.getByLabelText("远端应用数据目录"), { target: { value: "/manual/data" } });
  fireEvent.click(screen.getByText("远端引擎（可选）"));
  fireEvent.change(screen.getByLabelText("Codex 绝对路径"), { target: { value: "/manual/codex" } });
  fireEvent.change(screen.getByLabelText("Codex 绝对路径"), { target: { value: "" } });
  pending.resolve(discovered);
  await screen.findByText(/已读取 Linux/);
  expect(screen.getByLabelText("远端单文件程序路径")).toHaveValue("/manual/server");
  expect(screen.getByLabelText("远端应用数据目录")).toHaveValue("/manual/data");
  expect(screen.getByLabelText("Codex 绝对路径")).toHaveValue("");
  expect(screen.getByLabelText("Claude 绝对路径")).toHaveValue(discovered.programs.claude);
});
it("fences late probe results after changing the SSH target and removes stale auto-filled values on target changes", async () => {
  const { bridge } = fixture(),
    pending = deferred<RemoteBootstrapResult>();
  bridge.probeRemoteBootstrap.mockReturnValueOnce(pending.promise).mockResolvedValue(discovered);
  await confirmProbe();
  fireEvent.change(screen.getByLabelText("SSH 主机"), { target: { value: "other.example.test" } });
  pending.resolve(discovered);
  await waitFor(() => expect(screen.getByRole("button", { name: "获取探测 SSH 指纹" })).toBeEnabled());
  expect(screen.getByLabelText("远端应用数据目录")).toHaveValue("");
  expect(screen.queryByText(/已读取 Linux/)).not.toBeInTheDocument();
  await confirmProbe();
  await screen.findByText(/已读取 Linux/);
  fireEvent.change(screen.getByLabelText("远端应用数据目录"), { target: { value: "/keep/manual" } });
  fireEvent.change(screen.getByLabelText("SSH 用户名"), { target: { value: "second-user" } });
  expect(screen.getByLabelText("远端应用数据目录")).toHaveValue("/keep/manual");
  expect(screen.getByLabelText("服务启动方式")).toHaveValue("node-script");
  expect(screen.getByLabelText("远端 Node 路径")).toHaveValue("");
});
it("shows unsupported targets and missing programs without pretending to install or requiring optional engines", async () => {
  const { bridge } = fixture();
  bridge.probeRemoteBootstrap.mockResolvedValue({
    platform: "Darwin",
    architecture: "arm64",
    supported: false,
    home: "/remote/home",
    programs: {},
  });
  await confirmProbe();
  await screen.findByText(/不在支持范围/);
  expect(screen.getByLabelText("远端 Node 路径")).toBeEnabled();
  expect(screen.getByLabelText("远端 Node 路径")).toHaveValue("");
  expect(screen.getAllByText("未发现，可手动填写")).toHaveLength(4);
  fireEvent.click(screen.getByText("远端引擎（可选）"));
  expect(screen.getByLabelText("Codex 绝对路径")).not.toBeRequired();
  expect(bridge.previewRemoteHost).not.toHaveBeenCalled();
});
