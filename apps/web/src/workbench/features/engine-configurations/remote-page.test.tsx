import { it, afterEach, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RemoteEngineConfigurations } from "./remote-page";
import { DevicesClient } from "../devices/client";
import { makeBridge, emptySnapshot } from "../../test-bridge";
afterEach(cleanup);
it("selects a remote native file through its purpose-specific picker and previews without reading local credentials", async () => {
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const { bridge } = makeBridge(),
    devices = new DevicesClient(bridge),
    target = { hostId: "host", instanceId: "instance" };
  bridge.remoteEngineConfigurations.mockResolvedValue([]);
  bridge.remoteEngineSources.mockResolvedValue({
    ...target,
    kind: "codex-config",
    path: "/remote/native",
    parent: "/remote",
    entries: [{ name: "config.toml", path: "/remote/native/config.toml", kind: "file" }],
  });
  bridge.selectRemoteEngineSource.mockResolvedValue({
    ...target,
    kind: "codex-config",
    path: "/remote/native/config.toml",
    selectionId: "source-grant",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  bridge.previewRemoteEngineImport.mockResolvedValue({
    id: "preview",
    supported: true,
    model: "model",
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  const props = {
    devices,
    workspace: { target, snapshot: emptySnapshot(), profiles: [], bindings: {} },
    connected: true,
    generation: 1,
    active: true,
    ready: true,
    deviceLabel: "执行设备",
    onClose: vi.fn(),
    onPicking: vi.fn(),
  };
  const view = render(<RemoteEngineConfigurations {...props} />);
  await screen.findByRole("heading", { name: "执行设备的引擎配置", level: 2 });
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  fireEvent.click(screen.getByRole("button", { name: "选择配置文件" }));
  await screen.findByRole("heading", { name: "选择远端Codex配置文件" });
  fireEvent.click(await screen.findByRole("button", { name: "config.toml · 文件" }));
  fireEvent.click(screen.getByRole("button", { name: "选择此文件" }));
  await waitFor(() => expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/remote/native/config.toml"));
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await screen.findByRole("heading", { name: "可以导入" });
  expect(bridge.selectRemoteEngineSource).toHaveBeenCalledWith({
    ...target,
    kind: "codex-config",
    path: "/remote/native/config.toml",
  });
  expect(bridge.previewRemoteEngineImport).toHaveBeenCalledWith({
    ...target,
    engine: "codex",
    configSelectionId: "source-grant",
  });
  expect(bridge.chooseNativeEngineFile).not.toHaveBeenCalled();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  view.rerender(<RemoteEngineConfigurations {...props} active={false} />);
  view.rerender(<RemoteEngineConfigurations {...props} />);
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/remote/native/config.toml");
});

it("recovers a previous runtime instance confirmation using only the currently connected service GET receipt", async () => {
  const { bridge } = makeBridge(),
    devices = new DevicesClient(bridge),
    target = { hostId: "host", instanceId: "current-instance" };
  bridge.remoteEngineConfigurations.mockResolvedValue([]);
  bridge.remoteHostState.mockResolvedValue({
    hostId: target.hostId,
    phase: "connected",
    runtime: {
      role: "worker" as const,
      instanceId: target.instanceId,
      phase: "ready",
      healthy: true,
      cron: "suspended",
    },
  });
  bridge.remoteHostOperations.mockResolvedValue([]);
  bridge.remoteRuntimeOperations.mockResolvedValue([
    {
      ...target,
      instanceId: "previous-instance",
      requestId: "original-request",
      action: "confirmEngineImport",
      target: "original-preview",
      requestHash: "a".repeat(64),
      state: "unknown",
      createdAt: "now",
      updatedAt: "now",
      engineImport: { engine: "codex", previewId: "original-preview" },
    },
  ]);
  bridge.remoteEngineImportReceipt.mockResolvedValue({
    engine: "codex",
    previewId: "original-preview",
    state: "not_found",
  });
  render(
    <RemoteEngineConfigurations
      devices={devices}
      workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
      connected
      generation={1}
      active
      ready
      deviceLabel="执行设备"
      onClose={() => {}}
      onPicking={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "读取原确认记录" }));
  fireEvent.click(await screen.findByRole("button", { name: /核对codex原确认/ }));
  expect(screen.getByText(/原实例：previous-instance；当前查询实例：current-instance/)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "原确认待核对" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "核对导入结果" }));
  await screen.findByText(/未查到原确认记录/);
  expect(bridge.remoteEngineImportReceipt).toHaveBeenCalledWith({
    ...target,
    engine: "codex",
    previewId: "original-preview",
  });
  expect(bridge.confirmRemoteEngineImport).not.toHaveBeenCalled();
  expect(bridge.confirmRemoteEngineAuthImport).not.toHaveBeenCalled();
  expect(bridge.selectRemoteEngineSource).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "选择配置文件" })).toBeDisabled();
});
