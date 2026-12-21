import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import colors from "../../../../../docs/developer/archive/design/2026-12-21-claude-plus-colors.json";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyWorkbenchTheme, PopoutDesignProvider } from "./design-provider";
import { ComposerFloating } from "./composer-floating";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "./ui/dropdown-menu";

const tokenSource = readFileSync(join(process.cwd(), "src/workbench/tokens.css"), "utf8");
const tokenRules = tokenSource.replace(/^@theme inline\s*\{[^}]*\}/, "");
let stylesheet: HTMLStyleElement;
beforeEach(() => {
  stylesheet = document.createElement("style");
  stylesheet.textContent = tokenRules;
  document.head.append(stylesheet);
});
afterEach(() => {
  cleanup();
  stylesheet.remove();
  applyWorkbenchTheme(false);
});

function expectPalette(element: Element, mode: keyof typeof colors.colors) {
  const expected = colors.colors[mode];
  expect(Object.keys(expected)).toHaveLength(33);
  const computed = element.ownerDocument.defaultView!.getComputedStyle(element);
  for (const [name, value] of Object.entries(expected))
    expect(computed.getPropertyValue(`--${name}`).trim(), `${mode} ${name}`).toBe(value);
}

it("uses every source color on the global theme root in light and dark modes", () => {
  expectPalette(document.documentElement, "light");
  act(() => applyWorkbenchTheme(true));
  expectPalette(document.documentElement, "dark");
});

it("keeps nested Select and unrelated dialog in the same document theme across a live switch", async () => {
  const anchor = document.createElement("textarea");
  document.body.append(anchor);
  const view = render(
    <>
      <ComposerFloating anchor={anchor} close={vi.fn()}>
        <Select open value="a">
          <SelectTrigger aria-label="模型">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">模型一</SelectItem>
          </SelectContent>
        </Select>
      </ComposerFloating>
      <Dialog open modal={false}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>其他页面</DialogTitle>
        </DialogContent>
      </Dialog>
    </>,
  );
  const popup = document.querySelector("[data-composer-floating]")!;
  const list = await screen.findByRole("listbox");
  const dialog = screen.getByText("其他页面").closest('[role="dialog"]')!;
  for (const element of [popup, list, dialog]) expect(element.ownerDocument).toBe(document);
  expect(popup).toHaveClass("bg-popover", "text-popover-foreground");
  expect(list).toHaveClass("bg-popover", "text-popover-foreground");
  expectPalette(document.documentElement, "light");
  act(() => applyWorkbenchTheme(true));
  expectPalette(document.documentElement, "dark");
  expect(list).toBeInTheDocument();
  view.unmount();
  anchor.remove();
});

it("applies the global palette independently in each detached window and its portalled menus", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const owner = frame.contentDocument!;
  const style = owner.createElement("style");
  style.textContent = tokenRules;
  owner.head.append(style);
  const content = (dark: boolean) => (
    <PopoutDesignProvider target={owner} dark={dark}>
      <DropdownMenu open modal={false}>
        <DropdownMenuContent>
          <DropdownMenuItem>菜单操作</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </PopoutDesignProvider>
  );
  const view = render(content(false));
  const menu = within(owner.body).getByRole("menu");
  expect(menu).toHaveClass("bg-popover", "text-popover-foreground");
  expectPalette(owner.documentElement, "light");
  view.rerender(content(true));
  expectPalette(owner.documentElement, "dark");
  expectPalette(document.documentElement, "light");
  expect(document.querySelector('[role="menu"]')).toBeNull();
  view.unmount();
  frame.remove();
});
