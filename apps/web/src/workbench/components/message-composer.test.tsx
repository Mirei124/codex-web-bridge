import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { InputGroupAddon } from "./ui/input-group";
import { ComposerField, ComposerSendButton, MessageComposer } from "./message-composer";

afterEach(cleanup);

test("uses one native form and Input Group control while preserving keyboard submission", () => {
  const submitted = vi.fn((event) => event.preventDefault());
  const ref = createRef<HTMLTextAreaElement>();
  render(
    <MessageComposer onSubmit={submitted}>
      <ComposerField
        id="test-message"
        ref={ref}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.ctrlKey) event.preventDefault();
        }}
      />
      <InputGroupAddon align="block-end">
        <button type="submit">发送</button>
      </InputGroupAddon>
    </MessageComposer>,
  );
  const field = screen.getByRole("textbox", { name: "消息" });
  expect(field).toBe(ref.current);
  expect(field.getAttribute("data-slot")).toBe("input-group-control");
  const group = field.closest('[data-slot="input-group"]');
  expect(group?.closest("form")).toBe(ref.current?.form);
  const send = screen.getByRole("button", { name: "发送" });
  expect(group?.contains(send)).toBe(true);
  expect(send.closest('[data-slot="input-group-addon"]')?.getAttribute("data-align")).toBe("block-end");
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  expect(submitted).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(submitted).toHaveBeenCalledTimes(1);
});

test("send control preserves the action name and status text with one submit button", () => {
  const submitted = vi.fn((event) => event.preventDefault());
  const content = (status?: string, disabled?: boolean) => (
    <MessageComposer onSubmit={submitted}>
      <InputGroupAddon align="block-end">
        <ComposerSendButton label="发送" status={status} disabled={disabled} />
      </InputGroupAddon>
    </MessageComposer>
  );
  const view = render(content());
  const send = screen.getByRole("button", { name: "发送" });
  expect(send).not.toHaveTextContent("发送");
  expect(send).toHaveAttribute("type", "submit");
  fireEvent.click(send);
  expect(submitted).toHaveBeenCalledTimes(1);
  view.rerender(content("正在提交…", true));
  expect(screen.getByRole("button", { name: "正在提交…" })).toBeDisabled();
  expect(screen.getAllByRole("button")).toHaveLength(1);
  view.rerender(content("重试图片并发送"));
  fireEvent.click(screen.getByRole("button", { name: "重试图片并发送" }));
  expect(submitted).toHaveBeenCalledTimes(2);
});
