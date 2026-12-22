import { afterEach, it, expect, vi } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import type { RemoteEngineSourceListing } from "@cwb/runtime-core";
import { EngineSourcePicker } from "./source-picker";
import { makeBridge, deferred, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
it("opens with navigation already locked and only enables it after the delayed initial directory is visible", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" },
    initial = deferred<RemoteEngineSourceListing>();
  bridge.remoteEngineSources.mockReturnValue(initial.promise);
  render(
    <EngineSourcePicker devices={devices} target={target} kind="codex-auth" onSelect={vi.fn()} onClose={vi.fn()} />,
  );
  expect(screen.getByRole("dialog", { name: "选择远端auth.json" })).toBeVisible();
  expect(screen.getByRole("button", { name: "正在读取…" })).toBeDisabled();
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

it("requires opening edited paths, fences late replies and keeps pagination on the original target", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "host", instanceId: "instance" };
  const devices = makeDevicesClient(bridge, target);
  bridge.remoteEngineSources.mockResolvedValueOnce({
    ...target,
    kind: "codex-auth",
    path: "/home",
    parent: "/",
    cursor: "page-2",
    entries: [{ name: "auth.json", path: "/home/auth.json", kind: "file" }],
  });
  const late = deferred<RemoteEngineSourceListing>();
  bridge.remoteEngineSources.mockReturnValueOnce(late.promise);
  const onSelect = vi.fn(),
    onClose = vi.fn();
  render(
    <EngineSourcePicker devices={devices} target={target} kind="codex-auth" onSelect={onSelect} onClose={onClose} />,
  );
  const file = await screen.findByRole("button", { name: "auth.json · 文件" });
  fireEvent.click(file);
  expect(screen.getByRole("button", { name: "选择此文件" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("远端来源目录"), { target: { value: "/other" } });
  expect(screen.getByRole("button", { name: "选择此文件" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("远端来源目录"), { target: { value: "/home" } });
  fireEvent.click(screen.getByRole("button", { name: "下一页来源" }));
  await waitFor(() =>
    expect(bridge.remoteEngineSources).toHaveBeenLastCalledWith({
      ...target,
      kind: "codex-auth",
      path: "/home",
      cursor: "page-2",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(onClose).toHaveBeenCalledOnce();
  late.resolve({ ...target, kind: "codex-auth", path: "/home", parent: "/", entries: [] });
  expect(onSelect).not.toHaveBeenCalled();
});
