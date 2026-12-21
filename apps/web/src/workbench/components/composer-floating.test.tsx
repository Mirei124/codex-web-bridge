import { cleanup, fireEvent, render, screen, within, act, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComposerFloating, ComposerMentionFloating } from "./composer-floating";
import { TruncatedButton } from "./ui/truncated-button";
import { deferred } from "../test-bridge";

afterEach(cleanup);

it("portals to the anchor's actual document and dismisses there", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const owner = frame.contentDocument!;
  const anchor = owner.createElement("button");
  owner.body.append(anchor);
  const close = vi.fn();
  const view = render(
    <ComposerFloating anchor={anchor} close={close}>
      <button>候选项</button>
    </ComposerFloating>,
  );
  const option = within(owner.body).getByRole("button", { name: "候选项" });
  expect(option.ownerDocument).toBe(owner);
  expect(option.closest('[data-slot="floating-panel"]')).toHaveAttribute("data-composer-floating", "");
  expect(screen.queryByText("候选项")).toBeNull();
  fireEvent.pointerDown(option);
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(option, { key: "Escape" });
  expect(close).toHaveBeenCalledWith(true);
  view.unmount();
  frame.remove();
});

it("keeps the input focused and releases late native cover on unmount", async () => {
  const anchor = document.createElement("textarea");
  document.body.append(anchor);
  anchor.focus();
  const cover = deferred<() => void>();
  const release = vi.fn();
  const view = render(
    <ComposerMentionFloating anchor={anchor} preparePresentation={() => cover.promise} close={vi.fn()}>
      <button>候选项</button>
    </ComposerMentionFloating>,
  );
  expect(screen.queryByText("候选项")).toBeNull();
  expect(anchor).toHaveFocus();
  view.unmount();
  await act(async () => cover.resolve(release));
  expect(release).toHaveBeenCalledOnce();
  anchor.remove();
});

it("shows the complete candidate label above its own floating panel in the trigger document", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const owner = frame.contentDocument!;
  const anchor = owner.createElement("textarea");
  owner.body.append(anchor);
  const close = vi.fn(),
    select = vi.fn();
  const full = "/long/path/with/the/actual/file.md";
  const view = render(
    <ComposerFloating anchor={anchor} close={close}>
      <TruncatedButton aria-label={full} description={full} onClick={select}>
        file.md
      </TruncatedButton>
    </ComposerFloating>,
  );
  try {
    const candidate = within(owner.body).getByRole("button", { name: full });
    const scroller = candidate.closest('[data-slot="floating-panel"]')!;
    act(() => candidate.focus());
    fireEvent.scroll(scroller);
    const tooltip = await within(owner.body).findByRole("tooltip");
    expect(tooltip).toHaveTextContent(full);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.scroll(anchor);
    expect(within(owner.body).getByRole("tooltip")).toBeVisible();
    fireEvent.scroll(scroller);
    await waitFor(() => expect(within(owner.body).queryByRole("tooltip")).toBeNull());
    expect(owner.activeElement).toBe(candidate);
    fireEvent.click(candidate);
    expect(select).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    frame.remove();
  }
});
