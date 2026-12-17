import { StrictMode } from "react";
import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { applyWorkbenchTheme, PopoutDesignProvider, WorkbenchDesignProvider } from "./design-provider";
import { WorkbenchAppearance } from "./appearance";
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

it("applies current appearance only to the detached root on live settings changes", () => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const target = iframe.contentDocument!;
  const content = (scale: 90 | 125) => (
    <WorkbenchAppearance.Provider value={{ scale, font: 19 }}>
      <PopoutDesignProvider target={target} dark={false}>
        <span>工作台标签</span>
      </PopoutDesignProvider>
    </WorkbenchAppearance.Provider>
  );
  const view = render(content(125));
  expect(target.documentElement).toHaveClass("workbench-popout");
  expect(document.documentElement).not.toHaveClass("workbench-popout");
  expect(target.documentElement.style.getPropertyValue("--workbench-scale")).toBe("1.25");
  expect(target.documentElement.style.getPropertyValue("--conversation-font-size")).toBe("19px");
  view.rerender(content(90));
  expect(target.documentElement.style.getPropertyValue("--workbench-scale")).toBe("0.9");
  view.unmount();
  expect(target.documentElement).not.toHaveClass("workbench-popout");
  iframe.remove();
});
