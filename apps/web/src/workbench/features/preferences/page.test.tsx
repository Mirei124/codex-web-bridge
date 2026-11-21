import { afterEach, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Workbench } from "../../Workbench";
import { emptySnapshot, makeBridge, deferred } from "../../test-bridge";
import { EngineConfigurationsClient } from "../engine-configurations/client";
import { EngineConfigurations } from "../engine-configurations";
afterEach(cleanup);
it("real workbench first-run prompt is nonblocking and opening import never marks it handled; defaults persist explicitly", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents = [
    { id: "a", engine: "codex", name: "助理甲" },
    { id: "b", engine: "codex", name: "助理乙" },
  ];
  const { bridge } = makeBridge(snapshot);
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 0, defaultAgentId: "b", defaultCwd: "/server/workspace", onboardingHandled: false },
    nativeDefaults: {
      codexConfig: "/server/.codex/config.toml",
      codexAuth: "/server/.codex/auth.json",
      claudeConfig: "/server/.claude/settings.json",
    },
  });
  render(<Workbench bridge={bridge} />);
  await screen.findByRole("complementary", { name: "首次配置提示" });
  fireEvent.click(screen.getByRole("button", { name: "去预览导入" }));
  expect(await screen.findByLabelText("Codex config.toml")).toHaveValue("/server/.codex/config.toml");
  expect(bridge.saveWorkbenchPreferences).not.toHaveBeenCalled();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  expect(await screen.findByLabelText("默认 Agent")).toHaveValue("b");
  expect(screen.getByLabelText("默认工作目录")).toHaveValue("/server/workspace");
  fireEvent.change(screen.getByLabelText("默认 Agent"), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "保存默认设置" }));
  await waitFor(() =>
    expect(bridge.saveWorkbenchPreferences).toHaveBeenCalledWith({
      expectedRevision: 0,
      defaultAgentId: "a",
      defaultCwd: "/server/workspace",
      onboardingHandled: false,
    }),
  );
});
it("default paths acquire purpose authorization only through an explicit preview and never import on mount", async () => {
  const { bridge } = makeBridge();
  bridge.selectPrimarySource.mockImplementation(async (input) => ({
    purpose: input.purpose,
    path: input.path,
    instanceId: "test-runtime",
  }));
  render(
    <EngineConfigurations
      bridge={bridge}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/execution/.codex/config.toml",
        codexAuth: "/execution/.codex/auth.json",
        claudeConfig: "/execution/.claude/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  expect(bridge.selectPrimarySource).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/execution/.codex/config.toml");
  expect(screen.getByLabelText("auth.json（可选）")).toHaveValue("/execution/.codex/auth.json");
  expect(screen.queryByRole("button", { name: /授权使用建议/ })).not.toBeInTheDocument();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() =>
    expect(bridge.previewCodexImport).toHaveBeenCalledWith({
      configPath: "/execution/.codex/config.toml",
      authPath: "/execution/.codex/auth.json",
    }),
  );
  expect(bridge.selectPrimarySource.mock.calls.map(([input]) => input)).toEqual([
    { purpose: "codex-config", path: "/execution/.codex/config.toml" },
    { purpose: "codex-auth", path: "/execution/.codex/auth.json" },
  ]);
  expect(bridge.selectPrimarySource.mock.invocationCallOrder.at(-1)).toBeLessThan(
    bridge.previewCodexImport.mock.invocationCallOrder[0]!,
  );
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});

it("uses the canonical selection path and never authorizes an explicitly cleared optional auth", async () => {
  const { bridge } = makeBridge();
  bridge.selectPrimarySource.mockImplementation(async (input) => ({
    ...input,
    path: "/canonical/config.toml",
    instanceId: "one",
  }));
  render(
    <EngineConfigurations
      bridge={bridge}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/suggested/config.toml",
        codexAuth: "/suggested/auth.json",
        claudeConfig: "/suggested/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  fireEvent.change(screen.getByLabelText("auth.json（可选）"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() => expect(bridge.previewCodexImport).toHaveBeenCalledWith({ configPath: "/canonical/config.toml" }));
  expect(bridge.selectPrimarySource).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/canonical/config.toml");
});
it("rejects a pending primary authorization after the execution instance changes", async () => {
  const { bridge } = makeBridge(),
    client = new EngineConfigurationsClient(bridge);
  client.connectSource({ status: "ready", instanceId: "old" });
  const late = deferred<Awaited<ReturnType<typeof bridge.selectPrimarySource>>>();
  bridge.selectPrimarySource.mockReturnValue(late.promise);
  render(
    <EngineConfigurations
      client={client}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/old/config.toml",
        codexAuth: "/old/auth.json",
        claudeConfig: "/old/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() => expect(bridge.selectPrimarySource).toHaveBeenCalledOnce());
  await act(async () => {
    client.connectSource({ status: "ready", instanceId: "new" });
    late.resolve({ purpose: "codex-config", path: "/old/config.toml", instanceId: "old" });
  });
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  expect(client.getState().importPaths).toEqual({});
  expect(client.getState().preview).toBeUndefined();
});
it("discards an in-flight primary preview when its instance changes after authorization", async () => {
  const { bridge } = makeBridge(),
    client = new EngineConfigurationsClient(bridge);
  client.connectSource({ status: "ready", instanceId: "old" });
  bridge.selectPrimarySource.mockImplementation(async (input) => ({ ...input, instanceId: "old" }));
  const late = deferred<Awaited<ReturnType<typeof bridge.previewCodexImport>>>();
  bridge.previewCodexImport.mockReturnValue(late.promise);
  render(
    <EngineConfigurations
      client={client}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/old/config.toml",
        codexAuth: "/old/auth.json",
        claudeConfig: "/old/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() => expect(bridge.previewCodexImport).toHaveBeenCalledOnce());
  await act(async () => {
    client.connectSource({ status: "ready", instanceId: "new" });
    late.resolve({ id: "old-preview", supported: true, authentication: "api-key", issues: [], exclusions: [] });
  });
  expect(client.getState().preview).toBeUndefined();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});
