import { createRef } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { IconButton } from "./icon-button";
import { PortalContainer } from "./portal-container";

test("tooltip uses the real button, forwards its ref and closes with Escape without submitting", async () => {
  const ref = createRef<HTMLButtonElement>();
  const clicked = vi.fn();
  const submit = vi.fn((event) => event.preventDefault());
  const portal = document.createElement("div");
  document.body.append(portal);
  const view = render(
    <PortalContainer.Provider value={portal}>
      <form onSubmit={submit}>
        <IconButton ref={ref} label="工具" icon={<svg aria-hidden />} tooltip onClick={clicked} />
      </form>
    </PortalContainer.Provider>,
  );
  try {
    const button = screen.getByRole("button", { name: "工具" });
    expect(ref.current).toBe(button);
    expect(button).not.toHaveAttribute("title");
    fireEvent.focus(button);
    const tip = await screen.findByRole("tooltip");
    expect(portal).toContainElement(tip);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    fireEvent.click(button);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    portal.remove();
  }
});

test("defers focus tooltip past native scrolling but still dismisses on later scroll and quick blur", async () => {
  const view = render(
    <div data-testid="scroll">
      <IconButton label="第一项" icon={<svg aria-hidden />} tooltip />
      <IconButton label="第二项" icon={<svg aria-hidden />} tooltip />
    </div>,
  );
  try {
    const first = screen.getByRole("button", { name: "第一项" });
    const second = screen.getByRole("button", { name: "第二项" });
    const scroller = screen.getByTestId("scroll");
    act(() => first.focus());
    expect(first.matches(":focus-visible")).toBe(true);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.scroll(scroller);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("第一项");
    fireEvent.scroll(scroller);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    act(() => second.focus());
    act(() => first.focus());
    fireEvent.scroll(scroller);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("第一项");
    act(() => second.focus());
    fireEvent.keyDown(second, { key: "Escape" });
    await act(async () => {
      await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
      );
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(second).toHaveFocus();
  } finally {
    view.unmount();
  }
});
