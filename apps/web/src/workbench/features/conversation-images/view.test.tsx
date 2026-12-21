import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComposerImageButton, ComposerImages, HistoricalImages } from "./view";

afterEach(cleanup);

it("opens a hidden shared input and resets it for reselecting the same image", () => {
  const add = vi.fn();
  const view = render(<ComposerImageButton add={add} />);
  const field = view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(field).toHaveAttribute("hidden");
  const choose = vi.spyOn(field, "click");
  fireEvent.click(screen.getByRole("button", { name: "添加图片" }));
  expect(choose).toHaveBeenCalledOnce();
  const file = new File(["image"], "same.png", { type: "image/png" });
  fireEvent.change(field, { target: { files: [file] } });
  expect(field.value).toBe("");
  fireEvent.change(field, { target: { files: [file] } });
  expect(add).toHaveBeenCalledTimes(2);
  view.rerender(<ComposerImageButton add={add} disabled />);
  expect(field).toBeDisabled();
  expect(screen.getByRole("button", { name: "添加图片" })).toBeDisabled();
});

it("uses attachment primitives for a recoverable image error and keeps original actions", () => {
  const move = vi.fn(),
    remove = vi.fn();
  render(
    <ComposerImages
      controls={{
        values: [
          {
            kind: "upload",
            id: "first",
            file: new File(["test"], "first.png", { type: "image/png" }),
            uploaded: false,
            error: "retry me",
          },
          {
            kind: "upload",
            id: "second",
            file: new File(["test"], "second.png", { type: "image/png" }),
            uploaded: false,
          },
        ],
        add: vi.fn(),
        move,
        remove,
      }}
    />,
  );
  const error = screen.getByText("retry me");
  expect(error.closest('[data-slot="attachment"]')).toHaveAttribute("data-state", "error");
  expect(screen.getByRole("button", { name: "前移图片 1" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "前移图片 2" }));
  expect(move).toHaveBeenCalledWith(1, -1);
  fireEvent.click(screen.getByRole("button", { name: "移除图片 1" }));
  expect(remove).toHaveBeenCalledWith(0);
});

it("keeps the historical image read failure outside the clipped media", async () => {
  const read = vi.fn(async () => {
    throw Error("image missing");
  });
  render(
    <HistoricalImages
      execution={{
        id: "execution",
        conversationId: "conversation",
        agentId: "agent",
        input: "",
        status: "completed",
        attempts: 1,
        images: [
          { kind: "upload", id: "image" },
          { kind: "workspace", path: "/folder/long-path.png" },
        ],
      }}
      read={read}
    />,
  );
  const failure = await screen.findByText("暂时无法读取历史图片 1");
  expect(read).toHaveBeenCalledExactlyOnceWith("execution", "image");
  expect(failure.closest('[data-slot="attachment"]')).not.toBeNull();
  expect(failure.closest('[data-slot="attachment-media"]')).toBeNull();
  expect(screen.getByText("工作区图片 · /folder/long-path.png")).toBeVisible();
});
