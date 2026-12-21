import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import colors from "../../../../../docs/developer/archive/design/2026-12-21-claude-plus-colors.json";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ColorScope, colorScopeProps } from "./ui/color-scope";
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

it("maps all 33 light and dark Claude + colors on the trial root, with the old root unchanged", () => {
  render(<section data-testid="trial" {...colorScopeProps(true, "conversation-view")} />);
  const trial = screen.getByTestId("trial");
  expectPalette(trial, "light");
  expect(getComputedStyle(document.documentElement).getPropertyValue("--background").trim()).toBe("#fff");
  expect(document.documentElement).not.toHaveAttribute("data-claude-plus");
  act(() => applyWorkbenchTheme(true));
  expectPalette(trial, "dark");
  expect(getComputedStyle(document.documentElement).getPropertyValue("--background").trim()).toBe("#222225");
  expect(getComputedStyle(document.documentElement).getPropertyValue("--secondary").trim()).toBe("#343438");
});

it("keeps a nested Select in the conversation palette and leaves unrelated open content unmarked", async () => {
  const anchor = document.createElement("textarea");
  document.body.append(anchor);
  const content = (active: boolean) => (
    <>
      <ColorScope.Provider value={active}>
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
      </ColorScope.Provider>
      <Dialog open modal={false}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>其他页面</DialogTitle>
        </DialogContent>
      </Dialog>
    </>
  );
  const view = render(content(true));
  const popup = document.querySelector("[data-composer-floating]")!;
  const list = await screen.findByRole("listbox");
  expect(popup).toHaveAttribute("data-claude-plus");
  expect(list).toHaveAttribute("data-claude-plus");
  expectPalette(popup, "light");
  expectPalette(list, "light");
  expect(screen.getByText("其他页面").closest('[role="dialog"]')).not.toHaveAttribute("data-claude-plus");
  act(() => applyWorkbenchTheme(true));
  expectPalette(popup, "dark");
  expectPalette(list, "dark");
  view.rerender(content(false));
  expect(popup).not.toHaveAttribute("data-claude-plus");
  expect(list).not.toHaveAttribute("data-claude-plus");
  view.unmount();
  anchor.remove();
});

it("keeps portalled menus in the independently themed owner document, without marking its body", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const owner = frame.contentDocument!;
  const style = owner.createElement("style");
  style.textContent = tokenRules;
  owner.head.append(style);
  const content = (dark: boolean) => (
    <PopoutDesignProvider target={owner} dark={dark}>
      <ColorScope.Provider value={true}>
        <DropdownMenu open modal={false}>
          <DropdownMenuContent>
            <DropdownMenuItem>菜单操作</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ColorScope.Provider>
    </PopoutDesignProvider>
  );
  const view = render(content(false));
  const menu = within(owner.body).getByRole("menu");
  expect(menu).toHaveAttribute("data-claude-plus");
  expectPalette(menu, "light");
  view.rerender(content(true));
  expectPalette(menu, "dark");
  expect(owner.body).not.toHaveAttribute("data-claude-plus");
  expect(owner.documentElement).not.toHaveAttribute("data-claude-plus");
  expect(document.querySelector('[role="menu"]')).toBeNull();
  view.unmount();
  frame.remove();
});
