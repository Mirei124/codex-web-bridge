import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  const trigger = screen.getByRole("button", { name: "测试模型" });
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "确认测试模型" });
  const cancel = within(dialog).getByRole("button", { name: "取消测试" });
  await waitFor(() => expect(cancel).toHaveFocus());
  const target = within(dialog).getByRole("region", { name: "测试目标" });
  expect(target).toHaveAttribute("tabindex", "0");
  expect(within(target).getByText("Fixture")).toBeVisible();
  expect(within(dialog).getByText("fixture-model")).toBeVisible();
  expect(within(dialog).getByText("修订 2")).toBeVisible();
  expect(within(dialog).getByText(/供应商可能计费/)).toBeVisible();
  fireEvent.click(cancel);
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(engineDiagnostics.mock.calls).toEqual([[{}]]);

  fireEvent.click(trigger);
  await screen.findByRole("dialog", { name: "确认测试模型" });
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(engineDiagnostics.mock.calls).toEqual([[{}]]);

  fireEvent.click(trigger);
  const confirm = within(screen.getByRole("dialog", { name: "确认测试模型" })).getByRole("button", {
    name: "确认发起真实测试",
  });
  act(() => {
    fireEvent.click(confirm);
    fireEvent.click(confirm);
  });
  expect(engineDiagnostics.mock.calls.filter(([request]) => request.command?.kind === "model")).toHaveLength(1);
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

it.each(["revision", "target"] as const)("closes an unsubmitted confirmation when its %s changes", async (change) => {
  const engineDiagnostics = vi.fn<DesktopBridge["engineDiagnostics"]>(async () => ({ programs: [], modelChecks: [] }));
  const nextDiagnostics = vi.fn<DesktopBridge["engineDiagnostics"]>(async () => ({ programs: [], modelChecks: [] }));
  const bridge = { engineDiagnostics };
  const view = render(<EngineModelVerification bridge={bridge} ready profile={profile} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "测试模型" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "测试模型" }));
  const dialog = screen.getByRole("dialog", { name: "确认测试模型" });
  const staleConfirm = within(dialog).getByRole("button", { name: "确认发起真实测试" });
  const nextProfile = { ...profile, revision: 3 };
  const nextBridge = change === "target" ? { engineDiagnostics: nextDiagnostics } : bridge;
  view.rerender(
    <EngineModelVerification bridge={nextBridge} ready profile={change === "revision" ? nextProfile : profile} />,
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  fireEvent.click(staleConfirm);
  expect(engineDiagnostics.mock.calls).toEqual([[{}]]);
  expect(nextDiagnostics.mock.calls).toEqual(change === "target" ? [[{}]] : []);

  const trigger = screen.getByRole("button", { name: "测试模型" });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  const reopened = screen.getByRole("dialog", { name: "确认测试模型" });
  expect(within(reopened).getByText(change === "revision" ? "修订 3" : "修订 2")).toBeVisible();
  fireEvent.click(within(reopened).getByRole("button", { name: "关闭测试确认" }));
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(engineDiagnostics.mock.calls).toEqual([[{}]]);
});

it("preserves the original request when the confirmation response is lost and displays the read-only failure", async () => {
  let requestId: string | undefined;
  const engineDiagnostics = vi.fn<DesktopBridge["engineDiagnostics"]>(async ({ command }) => {
    if (command?.kind === "model") {
      requestId = command.requestId;
      throw new Error("合成回执中断");
    }
    return {
      programs: [],
      modelChecks: requestId
        ? [
            {
              requestId,
              configurationId: profile.id,
              revision: profile.revision,
              status: "failed",
              startedAt: "2026-12-18T00:00:00.000Z",
            },
          ]
        : [],
    };
  });
  render(<EngineModelVerification bridge={{ engineDiagnostics }} ready profile={profile} deviceLabel="执行设备甲" />);
  const trigger = screen.getByRole("button", { name: "测试模型" });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "确认测试模型" });
  expect(within(dialog).getByText("执行设备甲")).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "确认发起真实测试" }));
  expect(await screen.findByText(/本次提交结果未确认/)).toBeVisible();
  expect(trigger).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "核对测试状态" }));
  await screen.findByText(/测试失败/);
  expect(engineDiagnostics.mock.calls.filter(([input]) => input.command)).toHaveLength(1);
  expect(engineDiagnostics).toHaveBeenLastCalledWith({});
  expect(trigger).toBeEnabled();
});
