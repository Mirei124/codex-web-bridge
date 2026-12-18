import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { EngineModelVerification, EnginePrograms } from "./diagnostics";

afterEach(cleanup);
const profile: EngineConfigurationSummary = {
  id: "00000000-0000-4000-8000-000000000001",
  engine: "codex",
  revision: 2,
  model: "fixture-model",
  endpointOrigin: "https://provider.example",
  name: "Fixture",
  authentication: "api-key",
};

it("only reads on mount and runs explicit version and manual path requests on the selected device", async () => {
  const engineDiagnostics = vi.fn<DesktopBridge["engineDiagnostics"]>(async () => ({
    programs: [{ engine: "codex", available: true, path: "/device/bin/codex", version: "1.2.3" }],
    modelChecks: [],
  }));
  const target = { hostId: "worker", instanceId: "instance" };
  render(
    <EnginePrograms
      bridge={{
        engineDiagnostics,
        engineConfigurations: async () => [],
        remoteEngineConfigurations: async () => [],
      }}
      target={target}
      ready
    />,
  );
  expect(await screen.findByText("1.2.3")).toBeVisible();
  expect(engineDiagnostics.mock.calls).toEqual([[{ target }]]);
  const form = screen.getByRole("form", { name: "Codex 程序设置" });
  fireEvent.click(within(form).getByRole("button", { name: "重新检测" }));
  await waitFor(() =>
    expect(engineDiagnostics).toHaveBeenLastCalledWith({ target, command: { kind: "program", engine: "codex" } }),
  );
  await waitFor(() => expect(within(form).getByLabelText("指定绝对可执行路径")).toBeEnabled());
  fireEvent.change(within(form).getByLabelText("指定绝对可执行路径"), { target: { value: "/custom/codex" } });
  fireEvent.click(within(form).getByRole("button", { name: "检测并使用此路径" }));
  await waitFor(() =>
    expect(engineDiagnostics).toHaveBeenLastCalledWith({
      target,
      command: { kind: "program", engine: "codex", path: "/custom/codex" },
    }),
  );
});

it("distinguishes saved and old verified revisions, then requires explicit confirmation before any paid check", async () => {
  const engineDiagnostics = vi.fn<DesktopBridge["engineDiagnostics"]>(async ({ command }) => ({
    programs: [],
    modelChecks: [
      {
        configurationId: profile.id,
        status: "passed",
        requestId: command?.kind === "model" ? command.requestId : "old",
        revision: command?.kind === "model" ? command.expectedRevision : 1,
        startedAt: "2026-11-25T00:00:00.000Z",
        finishedAt: "2026-11-25T00:00:01.000Z",
      },
    ],
  }));
  render(<EngineModelVerification bridge={{ engineDiagnostics }} ready profile={profile} />);
  expect(await screen.findByText(/旧修订 1，当前修订尚未验证/)).toBeVisible();
  expect(screen.getByText(/配置已保存 · fixture-model · 修订 2/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "测试模型" }));
  expect(screen.getByText(/供应商可能计费/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "取消测试" }));
  expect(engineDiagnostics.mock.calls).toEqual([[{}]]);
  fireEvent.click(screen.getByRole("button", { name: "测试模型" }));
  fireEvent.click(screen.getByRole("button", { name: "确认发起真实测试" }));
  await waitFor(() =>
    expect(engineDiagnostics).toHaveBeenLastCalledWith({
      command: {
        kind: "model",
        configurationId: profile.id,
        expectedRevision: 2,
        requestId: expect.any(String),
        confirmPaid: true,
      },
    }),
  );
  await waitFor(() => expect(screen.queryByText(/旧修订/)).not.toBeInTheDocument());
});

it("shows the fixed isolation refusal on a stored Worker model check", async () => {
  const engineDiagnostics = vi.fn<DesktopBridge["engineDiagnostics"]>(async () => ({
    programs: [],
    modelChecks: [
      {
        configurationId: profile.id,
        status: "failed",
        requestId: "refused",
        revision: profile.revision,
        startedAt: "2026-12-18T00:00:00.000Z",
        reason: "auxiliary-isolation-refused",
      },
    ],
  }));
  render(
    <EnginePrograms
      bridge={{
        engineDiagnostics,
        engineConfigurations: async () => [],
        remoteEngineConfigurations: async () => [profile],
      }}
      ready
      target={{ hostId: "worker", instanceId: "instance" }}
    />,
  );
  expect(await screen.findByText(/无法确认无工具隔离配置，未发起模型请求/)).toBeVisible();
});
