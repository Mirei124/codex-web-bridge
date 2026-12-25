import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { agentAvatarAnimals, type AgentProfileUpdate } from "@cwb/runtime-core";
import { Workbench } from "../Workbench";
import { makeBridge, emptySnapshot, deferred } from "../test-bridge";
import { AgentProfileDrafts } from "./agent-profile-drafts";
import { AgentAvatar, AgentAvatarPicker, AgentProfileForm } from "./agent-profile";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("writes the real profile update with the observed revision, then restores initials", async () => {
  const agent = { id: "a", name: "旧名称", engine: "codex" };
  const save = vi.fn(async (profile: AgentProfileUpdate) => ({
    ...agent,
    name: profile.name,
    avatar: profile.avatar ?? undefined,
    profileRevision: profile.expectedRevision + 1,
  }));
  render(<AgentProfileForm agent={agent} save={save} ready onDirty={() => {}} />);
  fireEvent.change(screen.getByLabelText("Agent 名称"), { target: { value: "部署搭档" } });
  const initials = screen.getByRole("button", { name: "选择头像 名称首字" });
  expect(initials).toHaveTextContent("部");
  expect(initials).toHaveAttribute("aria-pressed", "true");
  const preview = screen.getByRole("img", { name: "当前头像" });
  expect(preview).toHaveTextContent("部");
  expect(screen.queryByText("恢复名称首字")).not.toBeInTheDocument();
  const catButton = screen.getByRole("button", { name: "选择头像 🐱" });
  const source = catButton.querySelector("img")?.getAttribute("src");
  expect(source).toBeTruthy();
  expect(screen.getByRole("link", { name: "OpenMoji" })).toHaveAttribute("href", "https://openmoji.org/");
  fireEvent.click(catButton);
  expect(preview.querySelector("img")).toHaveAttribute("src", source);
  expect(catButton).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ expectedRevision: 0, name: "部署搭档", avatar: "🐱" }));
  fireEvent.click(initials);
  expect(preview).toHaveTextContent("部");
  expect(initials).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
  await waitFor(() => expect(save).toHaveBeenLastCalledWith({ expectedRevision: 1, name: "部署搭档", avatar: null }));
});

it("keeps local edits and blocks writing over a newer observed profile", () => {
  const agent = { id: "a", name: "原名称", engine: "codex" };
  const save = vi.fn();
  const view = render(<AgentProfileForm agent={agent} save={save} ready onDirty={() => {}} />);
  fireEvent.change(screen.getByLabelText("Agent 名称"), { target: { value: "本地稿" } });
  view.rerender(
    <AgentProfileForm agent={{ ...agent, name: "新版本", profileRevision: 1 }} save={save} ready onDirty={() => {}} />,
  );
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("本地稿");
  expect(screen.getByRole("button", { name: "保存资料" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "采用最新资料" }));
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("新版本");
  expect(save).not.toHaveBeenCalled();
});

it("renders all stored animal values as distinct SVG images and keeps initials fallback", () => {
  const view = render(
    <div>
      {agentAvatarAnimals.map((avatar) => (
        <AgentAvatar key={avatar} agent={{ name: "助手", avatar }} />
      ))}
    </div>,
  );
  const images = Array.from(view.container.querySelectorAll("img"));
  expect(images).toHaveLength(8);
  expect(images.every((image) => image.classList.contains("object-contain"))).toBe(true);
  expect(new Set(images.map((image) => image.getAttribute("src"))).size).toBe(8);
  expect(
    images.every(
      (image) =>
        image.getAttribute("src")?.includes(".svg") || image.getAttribute("src")?.startsWith("data:image/svg+xml"),
    ),
  ).toBe(true);
  view.rerender(<AgentAvatar agent={{ name: "助手" }} />);
  expect(view.container).toHaveTextContent("助");
  expect(view.container.querySelector("img")).toBeNull();
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=";
  view.rerender(<AgentAvatar agent={{ name: "助手", avatar: png }} />);
  expect(view.container.querySelector("img")).toHaveAttribute("src", png);
  expect(view.container.querySelector("img")).toHaveClass("object-cover");
});

it("opens only the clicked attribution link via the existing desktop bridge", async () => {
  const openPreviewAddress = vi.fn(async () => ({ ok: true, value: undefined }));
  vi.stubGlobal("workbench", { openPreviewAddress });
  render(
    <AgentProfileForm agent={{ id: "a", name: "助手", engine: "codex" }} save={vi.fn()} ready onDirty={() => {}} />,
  );
  expect(openPreviewAddress).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("link", { name: "CC BY-SA 4.0" }));
  await waitFor(() =>
    expect(openPreviewAddress).toHaveBeenCalledExactlyOnceWith({
      address: "https://creativecommons.org/licenses/by-sa/4.0/",
    }),
  );
});

it("keeps first-character and preview in sync for whitespace, non-BMP names and uploaded PNG across remount", async () => {
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=";
  const bitmap = { width: 128, height: 96, close: vi.fn() };
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => bitmap),
  );
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(png);
  const onBusy = vi.fn(),
    onChange = vi.fn();
  const props = { name: "   ", onBusy, onChange };
  const view = render(<AgentAvatarPicker {...props} />);
  const preview = screen.getByRole("img", { name: "当前头像" });
  const choices = within(screen.getByRole("group", { name: "候选头像" }));
  expect(preview).toHaveTextContent("A");
  expect(choices.getAllByRole("button")).toHaveLength(10);
  expect(choices.getByRole("button", { name: "选择头像 名称首字" })).toHaveTextContent("A");
  view.rerender(<AgentAvatarPicker {...props} name="🐱 助手" />);
  expect(preview).toHaveTextContent("🐱");
  expect(choices.getByRole("button", { name: "选择头像 名称首字" })).toHaveTextContent("🐱");
  const upload = choices.getByRole("button", { name: "上传本地图片" });
  const input = screen.getByLabelText("选择头像图片") as HTMLInputElement;
  const click = vi.spyOn(input, "click");
  fireEvent.click(upload);
  expect(click).toHaveBeenCalledOnce();
  const file = new File(["sample"], "avatar.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [file] } });
  expect(upload).toBeDisabled();
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(png));
  await waitFor(() => expect(upload).toBeEnabled());
  expect(onBusy.mock.calls).toEqual([[true], [false]]);
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(drawImage).toHaveBeenCalledOnce();
  expect(input.value).toBe("");
  view.unmount();
  const restored = render(<AgentAvatarPicker {...props} name="🐱 助手" avatar={png} />);
  expect(screen.getByRole("img", { name: "当前头像" }).querySelector("img")).toHaveAttribute("src", png);
  expect(screen.getByRole("button", { name: "上传本地图片" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "选择头像 名称首字" }));
  expect(onChange).toHaveBeenLastCalledWith(null);
  restored.rerender(<AgentAvatarPicker {...props} name="🐱 助手" disabled />);
  expect(screen.getByRole("button", { name: "选择头像 名称首字" })).toBeDisabled();
  expect(screen.getByRole("img", { name: "当前头像" })).toHaveTextContent("🐱");
});

it("clears the associated upload error when an avatar is selected", async () => {
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => {
      throw new Error("invalid image");
    }),
  );
  const onChange = vi.fn();
  render(<AgentAvatarPicker name="Agent" onBusy={vi.fn()} onChange={onChange} />);
  const upload = screen.getByRole("button", { name: "上传本地图片" });
  fireEvent.change(screen.getByLabelText("选择头像图片"), {
    target: { files: [new File(["broken"], "bad.png", { type: "image/png" })] },
  });
  const error = await screen.findByRole("alert");
  expect(upload).toHaveAttribute("aria-describedby", error.id);
  expect(upload).toHaveAttribute("aria-invalid", "true");
  await waitFor(() => expect(upload).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "选择头像 🐱" }));
  expect(onChange).toHaveBeenCalledWith("🐱");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(upload).not.toHaveAttribute("aria-describedby");
});

it("retains the primary Agent name and avatar after confirmed leave", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const agent = { id: "a", engine: "codex", name: "原名称", profileRevision: 3 };
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [agent],
    conversations: [{ id: "profile-chat", title: "资料测试对话", agentId: "a", cwd: "/work" }],
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "资料测试对话" }));
  await screen.findByRole("tab", { name: /资料测试对话/ });
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /原名称/ }));
  fireEvent.change(await screen.findByLabelText("Agent 名称"), { target: { value: "未保存资料" } });
  fireEvent.click(screen.getByRole("button", { name: "选择头像 🦊" }));
  fireEvent.click(screen.getByRole("tab", { name: /资料测试对话/ }));
  expect(confirm).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.getByRole("tab", { name: "Agent 设置" })).toHaveAttribute("aria-selected", "true"));
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("未保存资料");
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  await screen.findByRole("heading", { name: "工作台默认设置" });
  fireEvent.click(await screen.findByRole("tab", { name: "Agent 设置" }));
  expect(await screen.findByLabelText("Agent 名称")).toHaveValue("未保存资料");
  expect(screen.getByRole("button", { name: "选择头像 🦊" })).toHaveAttribute("aria-pressed", "true");
  expect(bridge.updateAgentProfile).not.toHaveBeenCalled();
  window.history.replaceState(null, "", "#/welcome");
});

it("retains an in-flight profile save by source and does not replace another device's draft", async () => {
  const agent = { id: "a", engine: "codex", name: "原名", profileRevision: 1 };
  const drafts = new AgentProfileDrafts();
  const pending = deferred<typeof agent>();
  const save = vi.fn(() => pending.promise);
  const view = render(
    <AgentProfileForm agent={agent} ready save={save} onDirty={() => {}} drafts={drafts} scope="device-one" />,
  );
  fireEvent.change(screen.getByLabelText("Agent 名称"), { target: { value: "原提交" } });
  fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
  view.unmount();
  const other = render(
    <AgentProfileForm agent={agent} ready save={save} onDirty={() => {}} drafts={drafts} scope="device-two" />,
  );
  fireEvent.change(screen.getByLabelText("Agent 名称"), { target: { value: "另一设备" } });
  await act(async () => pending.resolve({ ...agent, name: "原提交", profileRevision: 2 }));
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("另一设备");
  other.unmount();
  render(<AgentProfileForm agent={agent} ready save={save} onDirty={() => {}} drafts={drafts} scope="device-one" />);
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("原提交");
  expect(screen.getByRole("button", { name: "保存资料" })).toBeDisabled();
  expect(save).toHaveBeenCalledOnce();
});

it("keeps retained edits tied to their revision and clears them when adopting newer details", () => {
  const agent = { id: "a", engine: "codex", name: "原名", profileRevision: 1 };
  const drafts = new AgentProfileDrafts();
  const save = vi.fn();
  const view = render(<AgentProfileForm agent={agent} ready save={save} onDirty={() => {}} drafts={drafts} />);
  fireEvent.change(screen.getByLabelText("Agent 名称"), { target: { value: "未保存" } });
  view.unmount();
  render(
    <AgentProfileForm
      agent={{ ...agent, name: "最新", profileRevision: 2 }}
      ready
      save={save}
      onDirty={() => {}}
      drafts={drafts}
    />,
  );
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("未保存");
  expect(screen.getByRole("button", { name: "保存资料" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "采用最新资料" }));
  expect(screen.getByLabelText("Agent 名称")).toHaveValue("最新");
  expect(screen.getByRole("button", { name: "保存资料" })).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
});

it("does not save the old avatar while a replacement image is being decoded", async () => {
  const decode = deferred<ImageBitmap>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage() {},
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=",
  );
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(() => decode.promise),
  );
  const agent = { id: "a", engine: "codex", name: "原名", profileRevision: 1 };
  const save = vi.fn();
  render(<AgentProfileForm agent={agent} ready save={save} onDirty={() => {}} />);
  fireEvent.change(screen.getByLabelText("Agent 名称"), { target: { value: "未保存" } });
  const submit = screen.getByRole("button", { name: "保存资料" });
  expect(submit).toBeEnabled();
  fireEvent.change(screen.getByLabelText("选择头像图片"), {
    target: { files: [new File(["pending"], "file.png", { type: "image/png" })] },
  });
  expect(submit).toBeDisabled();
  fireEvent.submit(submit.closest("form")!);
  expect(save).not.toHaveBeenCalled();
  await act(async () => decode.resolve({ width: 10, height: 10, close() {} } as ImageBitmap));
  expect(submit).toBeEnabled();
});
