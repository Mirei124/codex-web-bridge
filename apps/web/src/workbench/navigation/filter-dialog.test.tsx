import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "../components/ui/dropdown-menu";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NavigationFilterBar } from "./filter-bar";
import { initialNavigationFilters } from "./filters";
import { deferred, flush } from "../test-bridge";
afterEach(cleanup);
function fixture() {
  const release = vi.fn();
  return {
    release,
    props: {
      filters: initialNavigationFilters(),
      updateFilters: vi.fn(),
      resetFilters: vi.fn(),
      agents: [{ id: "a", name: "Agent A", engine: "codex" }],
      projects: [],
      preparePresentation: vi.fn<() => Promise<() => void>>(async () => release),
    },
  };
}
it("waits for confirmed native presentation cover before mounting any filter UI and releases after close", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  render(<NavigationFilterBar {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  expect(screen.queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
  await act(async () => covered.resolve(f.release));
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话 Agent" }), { key: "Enter" });
  // jsdom does not position portals; assert actual library portal lifetime here, browser QA checks visibility.
  await screen.findByText("Agent A");
  f.release.mockImplementation(() => {
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  const toggle = screen.getByRole("button", { name: "筛选列表" });
  toggle.focus();
  fireEvent.click(toggle);
  await waitFor(() => expect(f.release).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole("button", { name: "筛选列表" })).toHaveFocus());
});
it("keeps filters closed when native hide fails", async () => {
  const f = fixture();
  f.props.preparePresentation.mockRejectedValue(Error("网页隐藏尚未确认"));
  render(<NavigationFilterBar {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("网页隐藏尚未确认");
  expect(screen.queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
  expect(f.release).not.toHaveBeenCalled();
});
it("releases a late cover after unmount and never mounts its stale popup", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  const view = render(<NavigationFilterBar {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  view.unmount();
  await act(async () => covered.resolve(f.release));
  await flush();
  expect(f.release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
});
it("releases an already expanded filter bar on unmount without a second native ownership path", async () => {
  const f = fixture(),
    view = render(<NavigationFilterBar {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  await screen.findByRole("button", { name: "会话 Agent" });
  view.unmount();
  await flush();
  expect(f.release).toHaveBeenCalledOnce();
});

it("removes a resident workspace popup and releases cover when hidden", async () => {
  const f = fixture();
  const view = render(<NavigationFilterBar {...f.props} active />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话 Agent" }), { key: "Enter" });
  await screen.findByText("Agent A");
  view.rerender(<NavigationFilterBar {...f.props} active={false} />);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(screen.queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
  expect(f.release).toHaveBeenCalledOnce();
  view.rerender(<NavigationFilterBar {...f.props} active />);
  expect(screen.queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
});
it("invalidates pending cover when a resident workspace becomes hidden", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  const view = render(<NavigationFilterBar {...f.props} active />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  view.rerender(<NavigationFilterBar {...f.props} active={false} />);
  await act(async () => covered.resolve(f.release));
  expect(f.release).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
});

it("uses the shared compact menu bounds for filters without changing ordinary dropdown menus", async () => {
  const f = fixture();
  const view = render(<NavigationFilterBar {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话 Agent" }), { key: "Enter" });
  const menu = await screen.findByRole("menu", { name: "会话 Agent" });
  expect(menu).toHaveClass(
    "max-h-[min(var(--menu-compact-height),var(--radix-dropdown-menu-content-available-height))]",
    "max-w-[min(var(--menu-compact-width),var(--radix-dropdown-menu-content-available-width))]",
    "wrap-anywhere",
    "overflow-y-auto",
  );
  expect(menu).not.toHaveClass("max-h-[var(--radix-dropdown-menu-content-available-height)]");
  view.unmount();
  render(
    <DropdownMenu open modal={false}>
      <DropdownMenuContent aria-label="普通菜单">
        <DropdownMenuItem>普通操作</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  const ordinary = await screen.findByRole("menu", { name: "普通菜单" });
  expect(ordinary).toHaveClass("max-h-[var(--radix-dropdown-menu-content-available-height)]", "overflow-y-auto");
  expect(ordinary).not.toHaveClass(
    "max-h-[min(var(--menu-compact-height),var(--radix-dropdown-menu-content-available-height))]",
  );
});
