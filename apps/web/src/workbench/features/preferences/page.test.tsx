import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Workbench } from "../../Workbench";
import { emptySnapshot, makeBridge } from "../../test-bridge";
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
  expect(await screen.findByLabelText("Codex config.toml")).toHaveValue("");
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
it("suggested native paths require explicit purpose authorization before preview and never import on mount", async () => {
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
  expect(screen.getByRole("button", { name: "预览导入" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "授权使用建议配置文件" }));
  await waitFor(() => expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/execution/.codex/config.toml"));
  expect(bridge.selectPrimarySource).toHaveBeenCalledWith({
    purpose: "codex-config",
    path: "/execution/.codex/config.toml",
  });
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "授权使用建议认证文件" }));
  await waitFor(() => expect(screen.getByLabelText("auth.json（可选）")).toHaveValue("/execution/.codex/auth.json"));
  expect(bridge.selectPrimarySource).toHaveBeenLastCalledWith({
    purpose: "codex-auth",
    path: "/execution/.codex/auth.json",
  });
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() =>
    expect(bridge.previewCodexImport).toHaveBeenCalledWith({
      configPath: "/execution/.codex/config.toml",
      authPath: "/execution/.codex/auth.json",
    }),
  );
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});
