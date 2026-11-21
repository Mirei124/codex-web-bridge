import { StrictMode } from "react";
import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import Modal from "@douyinfe/semi-ui/lib/es/modal";
import Toast from "@douyinfe/semi-ui/lib/es/toast";
import { applyWorkbenchTheme, WorkbenchDesignProvider } from "./design-provider";
afterEach(() => {
  cleanup();
  Toast.destroyAll();
  Modal.destroyAll();
  localStorage.removeItem("cwb-workbench-theme");
  applyWorkbenchTheme(false);
});
it("themes portals and initial Dashboard surfaces under StrictMode", () => {
  localStorage.setItem("cwb-workbench-theme", "dark");
  render(
    <StrictMode>
      <WorkbenchDesignProvider>
        <Modal visible motion={false} title="主题检查" footer={null}>
          内容
        </Modal>
      </WorkbenchDesignProvider>
    </StrictMode>,
  );
  expect(document.body).toHaveAttribute("theme-mode", "dark");
  expect(document.documentElement).toHaveClass("dark");
  expect(screen.getByRole("dialog", { name: "主题检查" }).closest(".semi-portal")?.parentElement).toBe(document.body);
  act(() => applyWorkbenchTheme(false));
  expect(document.body).not.toHaveAttribute("theme-mode");
  expect(document.documentElement).not.toHaveClass("dark");
});
it("mounts and destroys React19 imperative modal and toast roots", async () => {
  let modal: ReturnType<typeof Modal.info>;
  act(() => {
    modal = Modal.info({ title: "命令弹层", content: "已适配", motion: false });
    Toast.info({ content: "命令提示", duration: 0 });
  });
  expect(await screen.findByText("已适配")).toBeInTheDocument();
  expect(await screen.findByText("命令提示")).toBeInTheDocument();
  act(() => {
    modal!.destroy();
    Toast.destroyAll();
  });
  await waitFor(() => expect(screen.queryByText("已适配")).not.toBeInTheDocument());
  await waitFor(() => expect(screen.queryByText("命令提示")).not.toBeInTheDocument());
});
