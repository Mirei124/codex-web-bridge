import { afterEach, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DashboardApp } from "./app";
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
  const [, init] = fetcher.mock.calls.at(-1)!;
  expect(init?.body).toBeUndefined();
  expect(init?.headers).not.toHaveProperty("Content-Type");
});
