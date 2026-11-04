import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectLocationPicker } from "./ProjectLocationPicker";

function LocationForm() {
  const [device, setDevice] = useState("Dev Server");
  const [directory, setDirectory] = useState("");
  return (
    <ProjectLocationPicker
      device={device}
      directory={directory}
      onDeviceChange={setDevice}
      onDirectoryChange={setDirectory}
    />
  );
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("recovers from a failed directory lookup and clears remote selection when switching devices", () => {
  vi.useFakeTimers();
  render(<LocationForm />);
  fireEvent.click(screen.getByRole("button", { name: "模拟连接失败" }));
  act(() => vi.advanceTimersByTime(400));
  expect(screen.getByRole("alert")).toHaveTextContent("模拟连接失败");
  fireEvent.click(screen.getByRole("button", { name: "重试连接" }));
  act(() => vi.advanceTimersByTime(400));
  fireEvent.click(screen.getByRole("button", { name: "website" }));
  fireEvent.click(screen.getByRole("button", { name: "选择当前目录" }));
  expect(screen.getByRole("textbox", { name: "工作目录" })).toHaveValue("/home/dev/projects/website");
  fireEvent.click(screen.getByRole("button", { name: "连接并浏览" }));
  fireEvent.change(screen.getByRole("combobox", { name: "执行设备" }), { target: { value: "MacBook Pro" } });
  act(() => vi.advanceTimersByTime(400));
  expect(screen.getByRole("textbox", { name: "工作目录" })).toHaveValue("");
  expect(screen.queryByRole("button", { name: "website" })).not.toBeInTheDocument();
  expect(screen.queryByText("远端示例")).not.toBeInTheDocument();
});
