import { afterEach, it, expect, vi } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import type { RemoteEngineSourceListing } from "@cwb/runtime-core";
import { EngineSourcePicker } from "./source-picker";
import { makeBridge, deferred, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
it("opens with navigation already locked and only enables it after the delayed initial directory is visible", async () => {
  const initialLocks: { input: boolean; open: boolean; select: boolean }[] = [];
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
      const buttons = [...this.querySelectorAll("button")];
      initialLocks.push({
        input: (this.querySelector('input[name="directory"]') as HTMLInputElement).disabled,
        open: buttons.find((button) => button.textContent === "打开目录")!.disabled,
        select: buttons.find((button) => button.textContent === "正在读取…")!.disabled,
      });
    },
  });
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" },
    initial = deferred<RemoteEngineSourceListing>();
  bridge.remoteEngineSources.mockReturnValue(initial.promise);
  render(
    <EngineSourcePicker devices={devices} target={target} kind="codex-auth" onSelect={vi.fn()} onClose={vi.fn()} />,
  );
  expect(initialLocks).toEqual([{ input: true, open: true, select: true }]);
  expect(screen.getByLabelText("远端来源目录")).toBeDisabled();
  expect(screen.getByRole("button", { name: "打开目录" })).toBeDisabled();
  expect(bridge.selectRemoteEngineSource).not.toHaveBeenCalled();
  initial.resolve({
    ...target,
    kind: "codex-auth",
    path: "/remote/home",
    parent: "/remote",
    entries: [{ name: "auth.json", path: "/remote/home/auth.json", kind: "file" }],
  });
  await waitFor(() => expect(screen.getByLabelText("远端来源目录")).toBeEnabled());
  expect(screen.getByLabelText("远端来源目录")).toHaveValue("/remote/home");
  expect(screen.getByRole("button", { name: "打开目录" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "选择此文件" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "auth.json · 文件" })).toBeVisible();
  expect(bridge.remoteEngineSources).toHaveBeenCalledOnce();
});
