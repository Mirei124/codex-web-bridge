import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { restoreSourceFocus } from "./source-picker";
afterEach(cleanup);

it("restores a disabled source control after a late response and does not steal newer focus", async () => {
  const view = render(
    <>
      <button disabled>来源</button>
      <button>其他操作</button>
    </>,
  );
  const source = screen.getByRole("button", { name: "来源" });
  restoreSourceFocus(source);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 650)));
  expect(source).not.toHaveFocus();
  view.rerender(
    <>
      <button>来源</button>
      <button>其他操作</button>
    </>,
  );
  await waitFor(() => expect(source).toHaveFocus());
  source.blur();
  view.rerender(
    <>
      <button disabled>来源</button>
      <button>其他操作</button>
    </>,
  );
  restoreSourceFocus(source);
  screen.getByRole("button", { name: "其他操作" }).focus();
  view.rerender(
    <>
      <button>来源</button>
      <button>其他操作</button>
    </>,
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(screen.getByRole("button", { name: "其他操作" })).toHaveFocus();
});
