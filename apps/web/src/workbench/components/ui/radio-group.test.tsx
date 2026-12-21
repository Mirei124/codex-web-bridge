import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { RadioGroup, RadioGroupItem } from "./radio-group";
import { ItemButton } from "./item";

afterEach(cleanup);
it.each([false, true])("selects exactly one radio on a quick arrow press (detached=%s)", (detached) => {
  const frame = detached ? document.createElement("iframe") : undefined;
  if (frame) document.body.appendChild(frame);
  const owner = frame?.contentDocument ?? document;
  const container = owner.createElement("div");
  owner.body.appendChild(container);
  const mounted = render(
    <RadioGroup defaultValue="first" aria-label="Agent">
      <RadioGroupItem value="first" asChild>
        <ItemButton size="compact">First</ItemButton>
      </RadioGroupItem>
      <RadioGroupItem value="disabled" disabled asChild>
        <ItemButton size="compact">Disabled</ItemButton>
      </RadioGroupItem>
      <RadioGroupItem value="last" asChild>
        <ItemButton size="compact">Last</ItemButton>
      </RadioGroupItem>
    </RadioGroup>,
    { container },
  );
  try {
    const first = within(container).getByRole("radio", { name: "First" });
    const last = within(container).getByRole("radio", { name: "Last" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight", ctrlKey: true });
    expect(first).toHaveFocus();
    fireEvent.keyUp(first, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(first, { key: "ArrowRight" });
    fireEvent.keyUp(last, { key: "ArrowRight" });
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute("aria-checked", "true");
    expect(first).toHaveAttribute("aria-checked", "false");
    fireEvent.keyDown(last, { key: "ArrowRight" });
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute("aria-checked", "true");
  } finally {
    mounted.unmount();
    container.remove();
    frame?.remove();
  }
});
