import { cleanup, fireEvent, render, screen, within, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComposerFloating, ComposerMentionFloating } from "./composer-floating";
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
