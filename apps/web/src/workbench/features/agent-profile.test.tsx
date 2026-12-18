import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { agentAvatarAnimals, type AgentProfileUpdate } from "@cwb/runtime-core";
import { AgentAvatar, AgentProfileForm } from "./agent-profile";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
  const catButton = screen.getByRole("button", { name: "选择头像 🐱" });
  const source = catButton.querySelector("img")?.getAttribute("src");
  expect(source).toBeTruthy();
  expect(screen.getByRole("link", { name: "OpenMoji" })).toHaveAttribute("href", "https://openmoji.org/");
  fireEvent.click(catButton);
  expect(document.querySelector(".agent-avatar img")).toHaveAttribute("src", source);
  fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ expectedRevision: 0, name: "部署搭档", avatar: "🐱" }));
  fireEvent.click(screen.getByRole("button", { name: "恢复名称首字" }));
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
