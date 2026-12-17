import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentProfileUpdate } from "@cwb/runtime-core";
import { AgentProfileForm } from "./agent-profile";

afterEach(cleanup);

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
  fireEvent.click(screen.getByRole("button", { name: "选择头像 🐱" }));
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
