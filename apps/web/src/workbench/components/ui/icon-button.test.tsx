import { createRef } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
