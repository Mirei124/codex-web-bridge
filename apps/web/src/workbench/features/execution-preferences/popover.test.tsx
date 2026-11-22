import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ExecutionOptionsPopover } from "./popover";
import { deferred } from "../../test-bridge";
afterEach(cleanup);
function fixture() {
  const release = vi.fn();
  return {
    release,
    props: {
      engine: "codex",
      candidate: { model: null, reasoningEffort: null },
      status: "未应用",
      canApply: true,
      onApply: vi.fn(),
      onChange: vi.fn(),
      preparePresentation: vi.fn<() => Promise<() => void>>(async () => release),
    },
  };
}
it("awaits native cover and releases a late cover when hidden", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  const view = render(<ExecutionOptionsPopover {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  expect(screen.queryByText("模型来源")).toBeNull();
  view.rerender(<ExecutionOptionsPopover {...f.props} active={false} />);
  await act(async () => covered.resolve(f.release));
  expect(f.release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("releases cover when open callback fails", async () => {
  const f = fixture();
  render(
    <ExecutionOptionsPopover
      {...f.props}
      onOpen={() => {
        throw Error("读取失败");
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("读取失败");
  expect(f.release).toHaveBeenCalledOnce();
});
it("isolates Apply from composer submit and blocks composition", async () => {
  const f = fixture(),
    outer = vi.fn();
  render(
    <form onSubmit={outer}>
      <ExecutionOptionsPopover {...f.props} />
    </form>,
  );
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  const form = await screen.findByRole("form", { name: "模型与推理设置" });
  fireEvent.compositionStart(form);
  fireEvent.submit(form);
  expect(f.props.onApply).not.toHaveBeenCalled();
  fireEvent.compositionEnd(form);
  fireEvent.submit(form);
  expect(f.props.onApply).toHaveBeenCalledWith(false);
  expect(outer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(f.release).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole("button", { name: "模型与推理设置" })).toHaveFocus());
});
it("focuses and describes invalid model without applying", async () => {
  const f = fixture();
  render(
    <ExecutionOptionsPopover
      {...f.props}
      engine="claude"
      candidate={{ model: "invalid/model", reasoningEffort: null }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "应用于会话" }));
  const input = screen.getByLabelText("模型 ID");
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(f.props.onApply).not.toHaveBeenCalled();
});
it("closes Select options before closing the settings dialog on Escape", async () => {
  const f = fixture();
  render(<ExecutionOptionsPopover {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  const select = await screen.findByLabelText("推理等级");
  fireEvent.click(select);
  await screen.findByText("xhigh");
  fireEvent.keyDown(select, { key: "Escape", keyCode: 27 });
  await waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull());
  expect(screen.getByText("模型来源")).toBeInTheDocument();
  expect(f.release).not.toHaveBeenCalled();
});
it("removes only closed Select active-option metadata and keeps library metadata while options are open", async () => {
  const f = fixture();
  render(<ExecutionOptionsPopover {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  const select = await screen.findByLabelText("推理等级");
  await waitFor(() => expect(select).not.toHaveAttribute("aria-activedescendant"));
  fireEvent.click(select);
  await screen.findByText("xhigh");
  fireEvent.keyDown(select, { key: "ArrowDown", keyCode: 40 });
  const activeId = select.getAttribute("aria-activedescendant");
  expect(activeId).toBeTruthy();
  expect(document.getElementById(activeId!)).not.toBeNull();
  fireEvent.click(screen.getByText("xhigh"));
  await waitFor(() => expect(select).not.toHaveAttribute("aria-activedescendant"));
  expect(screen.queryByRole("img")).toBeNull();
});
