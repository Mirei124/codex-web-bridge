import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

afterEach(cleanup);

it("moves focus and activates tabs within the detached document", async () => {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const owner = frame.contentDocument!;
  const container = owner.createElement("div");
  owner.body.appendChild(container);
  const mounted = render(
    <Tabs defaultValue="messages">
      <TabsList aria-label="会话视图">
        <TabsTrigger value="messages">对话</TabsTrigger>
        <TabsTrigger value="traces">轨迹</TabsTrigger>
      </TabsList>
      <TabsContent value="messages">聊天</TabsContent>
      <TabsContent value="traces">历史</TabsContent>
    </Tabs>,
    { container },
  );
  try {
    const messages = within(container).getByRole("tab", { name: "对话" });
    const traces = within(container).getByRole("tab", { name: "轨迹" });
    messages.focus();
    fireEvent.keyDown(messages, { key: "ArrowRight", ctrlKey: true });
    expect(messages).toHaveFocus();
    expect(messages).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(messages, { key: "ArrowRight" });
    await waitFor(() => expect(traces).toHaveFocus());
    expect(traces).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(traces, { key: "Home" });
    await waitFor(() => expect(messages).toHaveFocus());
    expect(messages).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(messages, { key: "End" });
    await waitFor(() => expect(traces).toHaveFocus());
    fireEvent.keyDown(traces, { key: "ArrowRight" });
    await waitFor(() => expect(messages).toHaveFocus());
    expect(messages).toHaveAttribute("aria-selected", "true");
  } finally {
    mounted.unmount();
    frame.remove();
  }
});
