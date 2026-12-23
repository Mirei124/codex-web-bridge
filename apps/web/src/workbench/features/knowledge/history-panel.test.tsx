import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { makeBridge } from "../../test-bridge";
import { KnowledgeClient } from "./client";
import { KnowledgeHistoryPanel } from "./history-panel";

afterEach(cleanup);

it("keeps an unknown deletion visible and disabled across an ordinary history reread", async () => {
  const { bridge } = makeBridge(),
    client = new KnowledgeClient(bridge);
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const current = { key, id: key, version: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  bridge.knowledgeHistory.mockImplementation(async (input) => {
    if (input.action === "delete") throw Error("原操作结果未知，请只读核对；不会自动重发。");
    return input.action === "trash" ? { trash: [] } : { history: [] };
  });
  const view = render(<KnowledgeHistoryPanel client={client} ready current={current} close={() => {}} />);
  const remove = screen.getByRole("button", { name: "移入回收站" });
  await waitFor(() => expect(remove).toBeEnabled());
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "确认移入回收站" }));
  expect(await screen.findByText(/原操作结果未知，请先读取回收站核对/)).toBeVisible();
  expect(remove).toBeDisabled();
  expect(screen.queryByText("原操作结果未知，请只读核对；不会自动重发。")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "确认移入回收站" })).not.toBeInTheDocument();
  view.rerender(<KnowledgeHistoryPanel client={client} ready={false} current={current} close={() => {}} />);
  view.rerender(<KnowledgeHistoryPanel client={client} ready current={current} close={() => {}} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "重新读取版本" })).toBeEnabled());
  expect(screen.getByText(/原操作结果未知，请先读取回收站核对/)).toBeVisible();
  expect(remove).toBeDisabled();
  expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === "delete")).toHaveLength(1);
  view.rerender(<KnowledgeHistoryPanel client={client} ready close={() => {}} />);
  expect(await screen.findByText("回收站为空。")).toBeVisible();
  expect(screen.queryByText(/原操作结果未知，请先读取回收站核对/)).not.toBeInTheDocument();
});
