import { afterEach, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DashboardApp } from "./app";
import { WorkbenchDesignProvider } from "../workbench/components/design-provider";
vi.mock("../workbench/Workbench", () => ({
  Workbench: ({ bridge, clientKind }: { bridge: { requestQuit(): Promise<void> }; clientKind: string }) => (
    <main>
      <h1>{clientKind}工作台</h1>
      <button onClick={() => void bridge.requestQuit()}>退出登录</button>
    </main>
  ),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("cwb-workbench-theme");
  document.documentElement.classList.remove("dark");
});
it("uses a labelled pasteable password form, shows login errors, and only clears login after confirmed logout", async () => {
  const csrf = "ephemeral_csrf_12345678901234567890123",
    fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "login" }), { status: 401 }));
  render(<DashboardApp />);
  const input = await waitFor(() => {
    const field = screen.getByLabelText("临时口令");
    expect(field).toBeEnabled();
    return field;
  });
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "current-password");
  expect(input).toBeRequired();
  fireEvent.click(screen.getByRole("button", { name: "显示临时口令" }));
  expect(input).toHaveAttribute("type", "text");
  expect(screen.getByRole("button", { name: "隐藏临时口令" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "隐藏临时口令" }));
  expect(input).toHaveAttribute("type", "password");
  fireEvent.change(input, { target: { value: "pasted temporary password" } });
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ message: "bad" }), { status: 401 }));
  fireEvent.submit(screen.getByRole("form", { name: "Dashboard 登录" }));
  input.blur();
  await screen.findByRole("alert");
  await waitFor(() => expect(input).toHaveFocus());
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription("临时口令不正确或服务不可用。");
  expect(input).toHaveValue("pasted temporary password");
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: csrf, expiresAt: Date.now() + 60000 })));
  fireEvent.submit(screen.getByRole("form", { name: "Dashboard 登录" }));
  await screen.findByRole("heading", { name: "dashboard工作台" });
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ loggedOut: true })));
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByRole("heading", { name: "登录工作台" });
  expect(screen.getByLabelText("临时口令")).toHaveValue("");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  const [, init] = fetcher.mock.calls.at(-1)!;
  expect(init?.body).toBeUndefined();
  expect(init?.headers).not.toHaveProperty("Content-Type");
});

it("keeps system theme reactive on login and after logout", async () => {
  localStorage.setItem("cwb-workbench-theme", "system");
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => media),
  );
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 401 }));
  render(
    <WorkbenchDesignProvider>
      <DashboardApp />
    </WorkbenchDesignProvider>,
  );
  await waitFor(() => expect(screen.getByLabelText("临时口令")).toBeEnabled());
  expect(document.documentElement).not.toHaveClass("dark");
  act(() => {
    media.matches = true;
    media.dispatchEvent(new Event("change"));
  });
  expect(document.documentElement).toHaveClass("dark");
  fireEvent.change(screen.getByLabelText("临时口令"), { target: { value: "temporary" } });
  fetcher.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ csrfToken: "ephemeral_csrf_12345678901234567890123", expiresAt: Date.now() + 60000 }),
    ),
  );
  fireEvent.submit(screen.getByRole("form", { name: "Dashboard 登录" }));
  await screen.findByRole("heading", { name: "dashboard工作台" });
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ loggedOut: true })));
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByRole("heading", { name: "登录工作台" });
  act(() => {
    media.matches = false;
    media.dispatchEvent(new Event("change"));
  });
  expect(document.documentElement).not.toHaveClass("dark");
});

it("does not show raw transport errors or submit login twice while a request is pending", async () => {
  let reject!: (reason: Error) => void;
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 401 }));
  render(<DashboardApp />);
  const input = await waitFor(() => {
    const field = screen.getByLabelText("临时口令");
    expect(field).toBeEnabled();
    return field;
  });
  fireEvent.change(input, { target: { value: "secret" } });
  fetcher.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  act(() => {
    fireEvent.submit(screen.getByRole("form", { name: "Dashboard 登录" }));
    fireEvent.submit(screen.getByRole("form", { name: "Dashboard 登录" }));
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "显示临时口令" })).toBeDisabled();
  await act(async () => reject(Error("raw private error")));
  expect(await screen.findByRole("alert")).toHaveTextContent("登录未完成，请重试。");
  expect(screen.queryByText("raw private error")).not.toBeInTheDocument();
  expect(input).toHaveFocus();
});

it("reopens login after an HTML 401 and clears the revealed password", async () => {
  const csrf = "ephemeral_csrf_12345678901234567890123";
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 401 }));
  render(<DashboardApp />);
  const input = await waitFor(() => {
    const field = screen.getByLabelText("临时口令");
    expect(field).toBeEnabled();
    return field;
  });
  fireEvent.change(input, { target: { value: "temporary" } });
  fireEvent.click(screen.getByRole("button", { name: "显示临时口令" }));
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: csrf, expiresAt: Date.now() + 60000 })));
  fireEvent.submit(screen.getByRole("form", { name: "Dashboard 登录" }));
  await screen.findByRole("heading", { name: "dashboard工作台" });
  fetcher.mockResolvedValueOnce(new Response("<html>expired</html>", { status: 401 }));
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByRole("heading", { name: "登录工作台" });
  expect(screen.getByRole("alert")).toHaveTextContent("当前会话已过期");
  expect(screen.getByLabelText("临时口令")).toHaveValue("");
  expect(screen.getByLabelText("临时口令")).toHaveAttribute("type", "password");
});
