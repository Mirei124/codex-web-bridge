import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NavigationFilterDialog } from "./filter-dialog";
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
      id: "filter",
      preparePresentation: vi.fn<() => Promise<() => void>>(async () => release),
    },
  };
}
it("waits for confirmed native presentation cover before mounting any filter UI and releases after close", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  render(<NavigationFilterDialog {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  expect(screen.queryByText("会话 Agent")).not.toBeInTheDocument();
  await act(async () => covered.resolve(f.release));
  fireEvent.click(await screen.findByLabelText("会话 Agent"));
  // jsdom does not position portals; assert actual library portal lifetime here, browser QA checks visibility.
  await screen.findByText("Agent A");
  f.release.mockImplementation(() => {
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });
  fireEvent.click(screen.getByRole("button", { name: "完成" }));
  await waitFor(() => expect(f.release).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole("button", { name: "筛选列表" })).toHaveFocus());
});
it("keeps filters closed when native hide fails", async () => {
  const f = fixture();
  f.props.preparePresentation.mockRejectedValue(Error("网页隐藏尚未确认"));
  render(<NavigationFilterDialog {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("网页隐藏尚未确认");
  expect(screen.queryByText("会话 Agent")).not.toBeInTheDocument();
  expect(f.release).not.toHaveBeenCalled();
});
it("releases a late cover after unmount and never mounts its stale popup", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  const view = render(<NavigationFilterDialog {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  view.unmount();
  await act(async () => covered.resolve(f.release));
  await flush();
  expect(f.release).toHaveBeenCalledOnce();
  expect(screen.queryByText("会话 Agent")).not.toBeInTheDocument();
});
it("releases an already shown modal on unmount without a second native ownership path", async () => {
  const f = fixture(),
    view = render(<NavigationFilterDialog {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  await screen.findByText("会话 Agent");
  view.unmount();
  await flush();
  expect(f.release).toHaveBeenCalledOnce();
});

it("removes a resident workspace popup and releases cover when hidden", async () => {
  const f = fixture();
  const view = render(<NavigationFilterDialog {...f.props} active />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.click(await screen.findByLabelText("会话 Agent"));
  await screen.findByText("Agent A");
  view.rerender(<NavigationFilterDialog {...f.props} active={false} />);
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(screen.queryByText("会话 Agent")).not.toBeInTheDocument();
  expect(f.release).toHaveBeenCalledOnce();
  view.rerender(<NavigationFilterDialog {...f.props} active />);
  expect(screen.queryByText("会话 Agent")).not.toBeInTheDocument();
});
it("invalidates pending cover when a resident workspace becomes hidden", async () => {
  const f = fixture(),
    covered = deferred<() => void>();
  f.props.preparePresentation.mockReturnValue(covered.promise);
  const view = render(<NavigationFilterDialog {...f.props} active />);
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  view.rerender(<NavigationFilterDialog {...f.props} active={false} />);
  await act(async () => covered.resolve(f.release));
  expect(f.release).toHaveBeenCalledOnce();
  expect(screen.queryByText("会话 Agent")).not.toBeInTheDocument();
});
