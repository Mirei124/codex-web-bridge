import { StrictMode } from "react";
import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { applyWorkbenchTheme, PopoutDesignProvider, WorkbenchDesignProvider } from "./design-provider";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

afterEach(() => {
  cleanup();
  localStorage.removeItem("cwb-workbench-theme");
  applyWorkbenchTheme(false);
});

it("themes the initial Dashboard and its portalled dialog under StrictMode", () => {
  localStorage.setItem("cwb-workbench-theme", "dark");
  render(
    <StrictMode>
      <WorkbenchDesignProvider>
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>主题检查</DialogTitle>
          </DialogContent>
        </Dialog>
      </WorkbenchDesignProvider>
    </StrictMode>,
  );
  expect(document.documentElement).toHaveClass("dark");
  expect(screen.getByRole("dialog", { name: "主题检查" }).parentElement).toBe(document.body);
  act(() => applyWorkbenchTheme(false));
  expect(document.documentElement).not.toHaveClass("dark");
});

it("renders dialogs in their independent workbench document", () => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const target = iframe.contentDocument!;
  const view = render(
    <PopoutDesignProvider target={target} dark>
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>独立窗口</DialogTitle>
        </DialogContent>
      </Dialog>
    </PopoutDesignProvider>,
  );
  expect(target.documentElement).toHaveClass("dark");
  expect(target.body.querySelector('[role="dialog"]')).toHaveTextContent("独立窗口");
  view.unmount();
  iframe.remove();
});
