import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  expect(screen.queryByLabelText("模型")).toBeNull();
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
  expect(form.closest("[data-composer-floating]")).not.toBeNull();
  fireEvent.compositionStart(form);
  fireEvent.submit(form);
  expect(f.props.onApply).not.toHaveBeenCalled();
  fireEvent.compositionEnd(form);
  fireEvent.submit(form);
  expect(f.props.onApply).toHaveBeenCalledWith(false);
  expect(outer).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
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
  const input = screen.getByLabelText("模型");
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(f.props.onApply).not.toHaveBeenCalled();
});
it("closes model options before closing the settings dialog on Escape", async () => {
  const f = fixture();
  render(<ExecutionOptionsPopover {...f.props} models={["preset"]} />);
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "选择预设模型" }), { key: "Enter" });
  const option = await screen.findByRole("menuitem", { name: "preset" });
  fireEvent.keyDown(option, { key: "Escape", keyCode: 27 });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByLabelText("模型")).toBeVisible();
  expect(f.release).not.toHaveBeenCalled();
});
it("supports slider keyboard selection, model preset and the distinct Agent action", async () => {
  const f = fixture();
  const onApplyAgent = vi.fn();
  render(<ExecutionOptionsPopover {...f.props} models={["preset"]} onApplyAgent={onApplyAgent} />);
  fireEvent.click(screen.getByRole("button", { name: "模型与推理设置" }));
  const slider = await screen.findByRole("slider", { name: "推理等级" });
  const group = within(screen.getByRole("group", { name: "应用设置" }));
  expect(group.getByRole("button", { name: "应用于会话" })).toHaveAttribute("type", "submit");
  expect(group.getByRole("button", { name: "更多应用方式" })).toHaveAttribute("type", "button");
  expect(slider).toHaveAttribute("aria-valuetext", "继承 Agent");
  fireEvent.keyDown(slider, { key: "End" });
  expect(f.props.onChange).toHaveBeenCalledWith({ reasoningEffort: "xhigh" });
  fireEvent.keyDown(screen.getByRole("button", { name: "选择预设模型" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "preset" }));
  expect(f.props.onChange).toHaveBeenCalledWith({ model: "preset" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.keyDown(screen.getByRole("button", { name: "更多应用方式" }), { key: "Enter" });
  const applyAgent = await screen.findByRole("menuitem", { name: "应用于 Agent" });
  fireEvent.keyDown(applyAgent, { key: "Enter" });
  expect(onApplyAgent).toHaveBeenCalledOnce();
  expect(f.props.onApply).not.toHaveBeenCalled();
});
