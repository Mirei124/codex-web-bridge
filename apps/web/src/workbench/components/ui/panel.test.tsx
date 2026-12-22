import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PanelHeader } from "./panel";
import { Button } from "./button";
import { ManagementLayout, ManagementNavigation, ManagementContent } from "./management";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./tabs";

it("keeps the back action, heading and independent actions together", () => {
  const back = vi.fn();
  const action = vi.fn();
  const { rerender } = render(
    <PanelHeader back={{ label: "返回项目", onBack: back }} actions={<Button onClick={action}>编辑</Button>}>
      <h2>项目设置</h2>
    </PanelHeader>,
  );
  const button = screen.getByRole("button", { name: "返回项目" });
  expect(button.closest("header")).toBe(screen.getByRole("heading", { level: 2 }).closest("header"));
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("button", { name: "编辑" }));
  expect(back).toHaveBeenCalledTimes(1);
  expect(action).toHaveBeenCalledTimes(1);
  rerender(
    <PanelHeader back={{ label: "返回项目", onBack: back, disabled: true }}>
      <h2>项目设置</h2>
    </PanelHeader>,
  );
  fireEvent.click(screen.getByRole("button", { name: "返回项目" }));
  expect(back).toHaveBeenCalledTimes(1);
});

it("shares management layout while preserving tab semantics", () => {
  render(
    <ManagementLayout asChild>
      <Tabs defaultValue="one" orientation="vertical">
        <ManagementNavigation asChild>
          <TabsList aria-label="设置">
            <TabsTrigger value="one">基本设置</TabsTrigger>
            <TabsTrigger value="two">其他设置</TabsTrigger>
          </TabsList>
        </ManagementNavigation>
        <ManagementContent>
          <TabsContent value="one">基本内容</TabsContent>
          <TabsContent value="two">其他内容</TabsContent>
        </ManagementContent>
      </Tabs>
    </ManagementLayout>,
  );
  expect(screen.getByRole("tablist", { name: "设置" }).getAttribute("aria-orientation")).toBe("vertical");
  expect(screen.getByRole("tabpanel").textContent).toBe("基本内容");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "其他设置" }), { button: 0, ctrlKey: false });
  expect(screen.getByRole("tabpanel").textContent).toBe("其他内容");
});
