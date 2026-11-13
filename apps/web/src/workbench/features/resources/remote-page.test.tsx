import { afterEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RemoteResources } from "./remote-page";
import { DevicesClient } from "../devices/client";
import { makeBridge, emptySnapshot } from "../../test-bridge";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("selects a remote Skill source through its dedicated chooser and keeps its draft when leaving", async () => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const { bridge } = makeBridge(),
    devices = new DevicesClient(bridge),
    target = { hostId: "host", instanceId: "instance" };
  bridge.remoteSkills.mockResolvedValue([]);
  bridge.remoteMcp.mockResolvedValue([]);
  bridge.remoteDirectoryList.mockResolvedValue({ ...target, path: "/remote/skills", parent: "/remote", entries: [] });
  bridge.selectRemoteSkillDirectory.mockResolvedValue({
    ...target,
    path: "/remote/skills",
    selectionId: "skill-only",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const props = {
    devices,
    workspace: { target, snapshot: emptySnapshot(), profiles: [], bindings: {} },
    connected: true,
    generation: 1,
    ready: true,
    deviceLabel: "测试设备",
    onClose: vi.fn(),
    onManage: vi.fn(),
    onPicking: vi.fn(),
  };
  const view = render(<RemoteResources {...props} mode="library" />);
  await screen.findByRole("heading", { name: "测试设备的资源库", level: 2 });
  fireEvent.click(screen.getByRole("button", { name: "登记 Skill" }));
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "设备技能" } });
  fireEvent.click(screen.getByRole("button", { name: "选择 Skill 目录" }));
  await screen.findByRole("heading", { name: "选择远端Skill来源目录" });
  await waitFor(() => expect(screen.getByRole("button", { name: "选择此目录" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "选择此目录" }));
  await waitFor(() => expect(screen.getByLabelText("来源目录")).toHaveValue("/remote/skills"));
  expect(bridge.selectRemoteSkillDirectory).toHaveBeenCalledWith({ ...target, path: "/remote/skills" });
  expect(bridge.selectRemoteDirectory).not.toHaveBeenCalled();
  expect(bridge.chooseSkillDirectory).not.toHaveBeenCalled();
  view.rerender(<RemoteResources {...props} />);
  view.rerender(<RemoteResources {...props} mode="library" />);
  expect(screen.getByLabelText("名称")).toHaveValue("设备技能");
});
