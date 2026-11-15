import { afterEach, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PrimarySourceChooser, PrimarySourceDialog } from "./primary-sources";
import { makeBridge, deferred } from "../test-bridge";
import type { PrimarySourceListing } from "@cwb/desktop-contracts";
afterEach(cleanup);
it("keeps owned native selection and uses distinct fixed Server selections for every attached purpose", async () => {
  const { bridge } = makeBridge();
  const chooser = new PrimarySourceChooser(bridge);
  bridge.chooseDirectory.mockResolvedValue("/native");
  expect(await chooser.bridge.chooseDirectory()).toBe("/native");
  bridge.state.mockResolvedValue({ status: "ready", ownership: "attached", instanceId: "server-a" });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function () {
      this.open = true;
    },
  });
  render(<PrimarySourceDialog chooser={chooser} />);
  const cases = [
    ["cwd", () => chooser.bridge.chooseDirectory()],
    ["skill", () => chooser.bridge.chooseSkillDirectory()],
    ["codex-config", () => chooser.bridge.chooseNativeEngineFile("config")],
    ["claude-config", () => chooser.bridge.chooseNativeEngineFile("claude-config")],
    ["codex-auth", () => chooser.bridge.chooseNativeEngineFile("auth")],
    ["ssh-identity", () => chooser.bridge.chooseSshIdentityFile()],
  ] as const;
  for (const [purpose, choose] of cases) {
    bridge.primarySourceList.mockResolvedValue({
      instanceId: "server-a",
      purpose,
      path: "/server",
      parent: null,
      entries: [{ name: "key", path: "/server/key", kind: "file" }],
    });
    bridge.selectPrimarySource.mockResolvedValue({ instanceId: "server-a", purpose, path: "/server/selected" });
    let pending: Promise<string | undefined>;
    await act(async () => {
      pending = choose();
    });
    await waitFor(() => expect(screen.getByLabelText("主 Server 来源目录")).toBeEnabled());
    if (purpose !== "cwd" && purpose !== "skill") fireEvent.click(screen.getByRole("button", { name: "key · 文件" }));
    fireEvent.click(
      screen.getByRole("button", { name: purpose === "cwd" || purpose === "skill" ? "选择此目录" : "选择此文件" }),
    );
    await act(async () => {
      expect(await pending!).toBe("/server/selected");
    });
    expect(bridge.selectPrimarySource).toHaveBeenLastCalledWith({
      purpose,
      path: purpose === "cwd" || purpose === "skill" ? "/server" : "/server/key",
    });
  }
  expect(bridge.chooseDirectory).toHaveBeenCalledOnce();
  expect(bridge.chooseNativeEngineFile).not.toHaveBeenCalled();
  expect(bridge.chooseSshIdentityFile).not.toHaveBeenCalled();
});
it("locks initial navigation but permits cancellation and ignores late directory replies", async () => {
  const { bridge } = makeBridge();
  bridge.state.mockResolvedValue({ status: "ready", ownership: "attached" });
  const initial = deferred<PrimarySourceListing>();
  bridge.primarySourceList.mockReturnValue(initial.promise);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function () {
      this.open = true;
    },
  });
  const chooser = new PrimarySourceChooser(bridge),
    ui = render(<PrimarySourceDialog chooser={chooser} />);
  let pending: Promise<string | undefined>;
  await act(async () => {
    pending = chooser.bridge.chooseDirectory();
  });
  expect(screen.getByLabelText("主 Server 来源目录")).toBeDisabled();
  expect(screen.getByRole("button", { name: "取消" })).toBeEnabled();
  ui.unmount();
  expect(await pending!).toBeUndefined();
  await act(async () => initial.resolve({ instanceId: "a", purpose: "cwd", path: "/late", parent: null, entries: [] }));
  expect(bridge.selectPrimarySource).not.toHaveBeenCalled();
});

it("does not open an abandoned chooser after a delayed ownership read", async () => {
  const { bridge } = makeBridge(),
    state = deferred<Awaited<ReturnType<typeof bridge.state>>>();
  bridge.state.mockReturnValue(state.promise);
  const chooser = new PrimarySourceChooser(bridge),
    ui = render(<PrimarySourceDialog chooser={chooser} />);
  const pending = chooser.bridge.chooseSkillDirectory();
  ui.unmount();
  state.resolve({ status: "ready", ownership: "attached" });
  expect(await pending).toBeUndefined();
  expect(chooser.getState()).toBeUndefined();
  expect(bridge.chooseSkillDirectory).not.toHaveBeenCalled();
});
