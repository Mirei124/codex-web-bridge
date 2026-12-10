import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReplyPreviewAddresses, replyPreviewAddresses } from "./preview-addresses";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps balanced URL delimiters, ignores dangerous schemes and deduplicates the original strings", () => {
  expect(
    replyPreviewAddresses(
      "See [app](http://[::1]:3000/demo(v2)?a=1#top), " +
        "（http://App.LocalHost.:3000/） and `http://0x7f000001:3000/`. " +
        "http://App.LocalHost.:3000/ file:///tmp/app.html https://fake:secret@example.test/",
    ),
  ).toEqual(["http://[::1]:3000/demo(v2)?a=1#top", "http://App.LocalHost.:3000/", "http://0x7f000001:3000/"]);
});

it("separates bare sentence punctuation and preserves it inside explicit delimiters", () => {
  expect(
    replyPreviewAddresses(
      "Open http://localhost:3000/test., then http://localhost:3000/a(b)! " +
        "[exact](http://localhost:3000/path.) `http://localhost:3000/path?` 'http://localhost:3000/quote;'",
    ),
  ).toEqual([
    "http://localhost:3000/test",
    "http://localhost:3000/a(b)",
    "http://localhost:3000/path.",
    "http://localhost:3000/path?",
    "http://localhost:3000/quote;",
  ]);
});

it("does not navigate a Worker loopback or a wildcard from another device", async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  const open = vi.fn(async () => {});
  const address = "http://2130706433:3000/test?value=(a)";
  render(
    <ReplyPreviewAddresses
      text={address + " http://0:3000/ http://[::]:3000/ http://[::ffff:127.0.0.1]:3000/ "}
      source={{ label: "Worker A", open }}
    />,
  );
  const items = screen.getAllByRole("listitem");
  expect(items).toHaveLength(4);
  expect(screen.queryByText("打开预览")).toBeNull();
  expect(screen.getAllByText("Worker A · 设备回环，仅可复制")).toHaveLength(2);
  expect(screen.getAllByText("Worker A · 监听地址，仅可复制")).toHaveLength(2);
  fireEvent.click(within(items[0]!).getByRole("button", { name: "复制地址" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(address));
  expect(open).not.toHaveBeenCalled();
});

it("opens trusted local Electron addresses and retains the exact address when the shell rejects", async () => {
  const open = vi.fn(async () => {
    throw Error("rejected");
  });
  const address = "http://app.localhost:3000/a(b)#time";
  render(<ReplyPreviewAddresses text={address} source={{ label: "主 Server", localPrimaryId: "primary", open }} />);
  fireEvent.click(screen.getByRole("button", { name: "打开预览" }));
  expect(await screen.findByText("无法打开预览，请复制原地址。")).toBeVisible();
  expect(screen.getByText(address)).toBeVisible();
  expect(open).toHaveBeenCalledExactlyOnceWith({ address, primaryInstanceId: "primary" });
});

it("uses a client-side hyperlink for a published Worker address and copies unproven primary loopback", () => {
  render(
    <ReplyPreviewAddresses
      text="http://localhost:3000/ https://worker.example.test:3000/"
      source={{ label: "主 Server" }}
    />,
  );
  const items = screen.getAllByRole("listitem");
  expect(within(items[0]!).getByText("主 Server · 设备回环，仅可复制")).toBeVisible();
  expect(within(items[0]!).queryByRole("link")).toBeNull();
  const link = within(items[1]!).getByRole("link", { name: "打开预览" });
  expect(link).toHaveAttribute("href", "https://worker.example.test:3000/");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});
