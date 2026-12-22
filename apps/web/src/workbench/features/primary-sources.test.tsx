import { flushSync } from "react-dom";
import { useState } from "react";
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
  render(<PrimarySourceDialog chooser={chooser} />);
  const cases = [
    ["server-package", () => chooser.bridge.chooseServerPackageDirectory()],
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
    const directory = purpose === "server-package" || purpose === "cwd" || purpose === "skill";
    if (!directory) fireEvent.click(screen.getByRole("button", { name: "key · 文件" }));
    fireEvent.click(screen.getByRole("button", { name: directory ? "选择此目录" : "选择此文件" }));
    await act(async () => {
      expect(await pending!).toBe("/server/selected");
    });
    expect(bridge.selectPrimarySource).toHaveBeenLastCalledWith({
      purpose,
      path: directory ? "/server" : "/server/key",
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

it.each(["cancel", "select"])("restores the temporarily disabled async invoker after Semi %s", async (action) => {
  const { bridge } = makeBridge();
  bridge.state.mockResolvedValue({ status: "ready", ownership: "attached" });
  bridge.primarySourceList.mockResolvedValue({
    instanceId: "server",
    purpose: "skill",
    path: "/server",
    parent: null,
    entries: [],
  });
  bridge.selectPrimarySource.mockResolvedValue({ instanceId: "server", purpose: "skill", path: "/server" });
  const chooser = new PrimarySourceChooser(bridge);
  function Caller() {
    const [busy, setBusy] = useState(false);
    return (
      <>
        <fieldset disabled={busy}>
          <button
            onClick={async () => {
              flushSync(() => setBusy(true));
              // Chromium drops focus when an external store disables this fieldset.
              (document.activeElement as HTMLElement)?.blur();
              try {
                await chooser.bridge.chooseSkillDirectory();
              } finally {
                setBusy(false);
              }
            }}
          >
            选择 Skill
          </button>
        </fieldset>
        <PrimarySourceDialog chooser={chooser} />
      </>
    );
  }
  render(<Caller />);
  const invoker = screen.getByRole("button", { name: "选择 Skill" });
  invoker.focus();
  fireEvent.click(invoker);
  await waitFor(() => expect(screen.getByRole("button", { name: "选择此目录" })).toBeEnabled());
  expect(invoker).toBeDisabled();
  if (action === "cancel") fireEvent.click(screen.getByRole("button", { name: "取消" }));
  else fireEvent.click(screen.getByRole("button", { name: "选择此目录" }));
  await waitFor(() => expect(invoker).toBeEnabled());
  await waitFor(() => expect(invoker).toHaveFocus());
});

it("waits for native presentation confirmation and rejects a failed cover without showing the modal", async () => {
  const { bridge } = makeBridge();
  bridge.state.mockResolvedValue({ status: "ready", ownership: "attached" });
  const chooser = new PrimarySourceChooser(bridge),
    hidden = deferred<void>();
  chooser.presentationGuard(async () => {
    await hidden.promise;
    throw Error("native hide unconfirmed");
  });
  render(<PrimarySourceDialog chooser={chooser} />);
  let pending: Promise<string | undefined>;
  await act(async () => {
    pending = chooser.bridge.chooseDirectory();
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const rejected = expect(pending!).rejects.toThrow("native hide unconfirmed");
  await act(async () => hidden.resolve());
  await rejected;
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(bridge.primarySourceList).not.toHaveBeenCalled();
});

it("cancels the pending selection and releases presentation when the source window closes", async () => {
  const { bridge } = makeBridge();
  bridge.state.mockResolvedValue({ status: "ready", ownership: "attached" });
  const release = vi.fn();
  const initial = deferred<PrimarySourceListing>();
  bridge.primarySourceList.mockReturnValue(initial.promise);
  const chooser = new PrimarySourceChooser(bridge);
  chooser.presentationGuard(async () => release);
  render(
    <>
      <button>来源</button>
      <PrimarySourceDialog chooser={chooser} />
    </>,
  );
  let pending: Promise<string | undefined>;
  await act(async () => {
    pending = chooser.chooseDirectoryFrom(screen.getByRole("button", { name: "来源" }));
  });
  expect(screen.getByRole("dialog", { name: "选择工作目录" })).toBeVisible();
  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(await pending!).toBeUndefined();
  expect(release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await act(async () => initial.resolve({ instanceId: "a", purpose: "cwd", path: "/late", parent: null, entries: [] }));
  expect(bridge.selectPrimarySource).not.toHaveBeenCalled();
});
