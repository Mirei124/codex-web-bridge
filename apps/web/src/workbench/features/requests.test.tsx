import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { cronBashApprovalMethod, type StoredPendingRequest } from "@cwb/runtime-core";
import { PendingRequest } from "./requests";
import { makeBridge } from "../test-bridge";

afterEach(cleanup);

const request: StoredPendingRequest = {
  executionId: "e",
  conversationId: "c",
  requestId: "proposal",
  method: cronBashApprovalMethod,
  kind: "approval",
  state: "pending",
  attempt: 1,
  nativeTurnId: "turn",
  params: { command: "echo hello" },
};

it("requires explicit approval or rejection of Bash plans even when a rejection reason is entered", async () => {
  const { bridge } = makeBridge();
  render(<PendingRequest bridge={bridge} request={request} />);
  fireEvent.click(screen.getByText("待处理 · Bash 计划"));
  fireEvent.change(screen.getByLabelText("拒绝原因（可选）"), { target: { value: "needs review" } });
  fireEvent.submit(screen.getByRole("form", { name: "Bash 计划确认" }));
  expect(bridge.respond).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "拒绝 Bash 计划" }));
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: { choice: ["decline"], reason: ["needs review"] },
      }),
    ),
  );
  expect(bridge.respond).toHaveBeenCalledTimes(1);
});

it("only the explicit approval button approves a Bash plan", async () => {
  const { bridge } = makeBridge();
  render(<PendingRequest bridge={bridge} request={request} />);
  fireEvent.click(screen.getByText("待处理 · Bash 计划"));
  const approve = screen.getByRole("button", { name: "批准 Bash 计划" });
  expect(approve).toHaveAttribute("type", "button");
  fireEvent.click(approve);
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ answers: { choice: ["approve"] } }),
    ),
  );
});

it("focuses the missing multiple-choice question, selects by label, and retains confidential custom input", async () => {
  const { bridge } = makeBridge();
  render(
    <PendingRequest
      bridge={bridge}
      request={{
        ...request,
        kind: "input",
        method: "user.questions",
        engine: "claude",
        params: {
          questions: [
            {
              id: "q",
              question: "Choose",
              multiSelect: true,
              options: [{ label: "One", description: "First choice" }, { label: "Two" }],
            },
            { id: "secret", question: "Secret", isSecret: true, options: [{ label: "default" }] },
          ],
        },
      }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Secret"), { target: { value: "__custom__" } });
  const choices = screen.getByRole("group", { name: "Choose（可多选）" });
  expect(choices).toHaveClass("relative");
  expect(choices.querySelectorAll('input[type="checkbox"][aria-hidden="true"]')).toHaveLength(3);
  const secret = screen.getByLabelText("其他回答：Secret");
  expect(secret).toHaveAttribute("type", "password");
  expect(secret).toHaveAttribute("autocomplete", "off");
  fireEvent.change(secret, { target: { value: "fixture" } });
  expect(fireEvent.keyDown(secret, { key: "Enter", isComposing: true, keyCode: 229 })).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
  expect(screen.getByText("请至少选择一个回答。")).toBeVisible();
  expect(screen.getByRole("checkbox", { name: /One/ })).toHaveFocus();
  expect(bridge.respond).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("First choice"));
  expect(screen.getByRole("checkbox", { name: /One/ })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ answers: { q: ["One"], secret: ["fixture"] } }),
    ),
  );
});
