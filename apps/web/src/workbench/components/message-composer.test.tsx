import { createRef, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { InputGroupAddon } from "./ui/input-group";
import { ComposerSendButton, MessageComposer } from "./message-composer";
import type { ComposerEditorHandle } from "./composer-editor";
import { TextComposerEditor } from "./text-composer-editor";
import { composerText } from "../test-composer";

afterEach(cleanup);

test("uses one native form and Input Group control while preserving keyboard submission", () => {
  const submitted = vi.fn((event) => event.preventDefault());
  const ref = createRef<ComposerEditorHandle>();
  function Fixture() {
    const [text, setText] = useState("");
    return (
      <MessageComposer onSubmit={submitted}>
        <TextComposerEditor editorRef={ref} label="消息" placeholder="请输入消息" text={text} onText={setText} />
        <InputGroupAddon align="block-end">
          <button type="submit">发送</button>
        </InputGroupAddon>
      </MessageComposer>
    );
  }
  const { container } = render(<Fixture />);
  const field = screen.getByRole("textbox", { name: "消息" });
  expect(field).toBe(ref.current?.element());
  expect(field.getAttribute("data-slot")).toBe("input-group-control");
  const group = field.closest('[data-slot="input-group"]');
  const forms = container.querySelectorAll("form");
  expect(forms).toHaveLength(1);
  expect(group?.closest("form")).toBe(forms[0]);
  const send = screen.getByRole("button", { name: "发送" });
  expect(group?.contains(send)).toBe(true);
  expect(send.closest("form")).toBe(forms[0]);
  expect(send.closest('[data-slot="input-group-addon"]')?.getAttribute("data-align")).toBe("block-end");
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  expect(submitted).not.toHaveBeenCalled();
  expect(composerText(field)).toBe("\n");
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
