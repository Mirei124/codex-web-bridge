import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { InputGroupAddon } from "./ui/input-group";
import { ComposerField, MessageComposer } from "./message-composer";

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
