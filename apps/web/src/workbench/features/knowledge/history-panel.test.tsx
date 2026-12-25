import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { makeBridge } from "../../test-bridge";
import { KnowledgeClient } from "./client";
import { KnowledgeHistoryPanel } from "./history-panel";

afterEach(cleanup);

it.each([
  ["Electron", "fetch failed", true],
  ["Electron", "fetch failed", false],
  ["Dashboard", "原操作结果未知，请只读核对；不会自动重发。", true],
  ["Dashboard", "原操作结果未知，请只读核对；不会自动重发。", false],
])("%s de-duplicates a deletion error %s (applied: %s)", async (_clientLabel, transportError, applied) => {
  const { bridge } = makeBridge(),
    client = new KnowledgeClient(bridge);
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const current = { key, id: "合成笔记", version: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  const trash = applied
    ? [
        {
          key,
          last: {
            id: current.id,
            version: current.version,
            hash: "f".repeat(64),
            pins: { revision: 0, global: false, projectIds: [], agentIds: [] },
            actor: "user" as const,
            at: 1,
          },
          deletedAt: 2,
          deletedBy: "user" as const,
        },
      ]
    : [];
  const readError = "原操作结果未知，请只读核对；不会自动重发。";
  let failRead = false;
  bridge.knowledgeHistory.mockImplementation(async (input) => {
    if (input.action === "delete") throw Error(transportError);
    if (failRead && input.action === "history") throw Error(readError);
    return input.action === "trash" ? { trash } : { history: [] };
  });
  const view = render(<KnowledgeHistoryPanel client={client} ready current={current} close={() => {}} />);
  const remove = screen.getByRole("button", { name: "移入回收站" });
  await waitFor(() => expect(remove).toBeEnabled());
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "确认移入回收站" }));
  expect(await screen.findByText(/原操作结果未知，请先读取回收站核对/)).toBeVisible();
  expect(remove).toBeDisabled();
  expect(screen.queryByText(transportError)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "确认移入回收站" })).not.toBeInTheDocument();
  view.rerender(<KnowledgeHistoryPanel client={client} ready={false} current={current} close={() => {}} />);
  view.rerender(<KnowledgeHistoryPanel client={client} ready current={current} close={() => {}} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "重新读取版本" })).toBeEnabled());
  expect(screen.getByText(/原操作结果未知，请先读取回收站核对/)).toBeVisible();
  expect(remove).toBeDisabled();
  failRead = true;
  fireEvent.click(screen.getByRole("button", { name: "重新读取版本" }));
  expect(await screen.findByText(readError)).toBeVisible();
  expect(screen.getByText(/原操作结果未知，请先读取回收站核对/)).toBeVisible();
  expect(remove).toBeDisabled();
  expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === "delete")).toHaveLength(1);
  view.rerender(<KnowledgeHistoryPanel client={client} ready close={() => {}} />);
  if (applied) expect(await screen.findByRole("button", { name: "合成笔记.md" })).toBeVisible();
  else expect(await screen.findByText("回收站为空。")).toBeVisible();
  expect(screen.queryByText(/原操作结果未知，请先读取回收站核对/)).not.toBeInTheDocument();
});

it.each([403, 409])("shows an explicit %s without starting an unknown deletion check", async (statusCode) => {
  const { bridge } = makeBridge();
  const client = new KnowledgeClient(bridge);
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const version = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const message = "远端拒绝原始请求";
  bridge.knowledgeHistory.mockImplementation(async (input) => {
    if (input.action === "delete") throw Object.assign(Error(message), { statusCode });
    return { history: [] };
  });
  render(<KnowledgeHistoryPanel client={client} ready current={{ key, id: "fixture", version }} close={() => {}} />);
  const remove = screen.getByRole("button", { name: "移入回收站" });
  await waitFor(() => expect(remove).toBeEnabled());
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "确认移入回收站" }));
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.queryByText(/原操作结果未知/)).not.toBeInTheDocument();
  expect(client.getState().unknownHistory.size).toBe(0);
});
