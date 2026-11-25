import { it, afterEach, expect, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { RemoteEngineConfigurations } from "./remote-page";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../../test-bridge";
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
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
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
  const preview = screen.getByRole("region", { name: "导入预览" });
  expect(preview).toHaveTextContent("执行设备");
  expect(preview).toHaveTextContent("/remote/native/config.toml");
  fireEvent.click(within(preview).getByRole("button", { name: "取消导入" }));
  expect(preview).not.toBeInTheDocument();
  expect(bridge.confirmRemoteEngineImport).not.toHaveBeenCalled();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});

it("recovers a previous runtime instance confirmation using only the currently connected service GET receipt", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "current-instance" }),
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

it("loads defaults from the remote device without replacing typing and authorizes its canonical path on preview", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "remote", instanceId: "remote-generation" }),
    target = { hostId: "remote", instanceId: "remote-generation" };
  bridge.remoteEngineConfigurations.mockResolvedValue([]);
  const late = deferred<Awaited<ReturnType<typeof bridge.remoteWorkbenchPreferences>>>();
  bridge.remoteWorkbenchPreferences.mockReturnValue(late.promise);
  bridge.selectRemoteEngineSource.mockResolvedValue({
    ...target,
    kind: "codex-config",
    path: "/remote/canonical/config.toml",
    selectionId: "canonical-grant",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  bridge.previewRemoteEngineImport.mockResolvedValue({
    id: "preview",
    supported: true,
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  render(
    <RemoteEngineConfigurations
      devices={devices}
      workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
      connected
      generation={1}
      active
      ready
      deviceLabel="远端"
      onClose={() => {}}
      onPicking={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  fireEvent.change(screen.getByLabelText("Codex config.toml"), { target: { value: "/remote/typed/config.toml" } });
  fireEvent.change(screen.getByLabelText("auth.json（可选）"), { target: { value: "/remote/typed/auth.json" } });
  fireEvent.change(screen.getByLabelText("auth.json（可选）"), { target: { value: "" } });
  await act(async () =>
    late.resolve({
      preferences: { revision: 0, defaultAgentId: null, defaultCwd: "/remote/work", onboardingHandled: false },
      nativeDefaults: {
        codexConfig: "/remote/.codex/config.toml",
        codexAuth: "/remote/.codex/auth.json",
        claudeConfig: "/remote/.claude/settings.json",
      },
    }),
  );
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/remote/typed/config.toml");
  expect(screen.getByLabelText("auth.json（可选）")).toHaveValue("");
  expect(bridge.selectRemoteEngineSource).not.toHaveBeenCalled();
  expect(bridge.previewRemoteEngineImport).not.toHaveBeenCalled();
  expect(bridge.remoteWorkbenchPreferences).toHaveBeenCalledWith(target);
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await screen.findByRole("heading", { name: "可以导入" });
  expect(bridge.selectRemoteEngineSource).toHaveBeenCalledWith({
    ...target,
    kind: "codex-config",
    path: "/remote/typed/config.toml",
  });
  expect(bridge.previewRemoteEngineImport).toHaveBeenCalledWith({
    ...target,
    engine: "codex",
    configSelectionId: "canonical-grant",
  });
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/remote/canonical/config.toml");
  expect(bridge.selectPrimarySource).not.toHaveBeenCalled();
  expect(bridge.workbenchPreferences).not.toHaveBeenCalled();
  expect(bridge.confirmRemoteEngineImport).not.toHaveBeenCalled();
});
