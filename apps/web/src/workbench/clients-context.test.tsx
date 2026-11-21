import { StrictMode, useEffect } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkbenchClients } from "./clients";
import { WorkbenchClientsProvider, useWorkbenchClients } from "./clients-context";
import { makeBridge } from "./test-bridge";

afterEach(cleanup);

describe("workbench client generations", () => {
  it("preserves all stores across page changes and replaces the complete set when the bridge changes", async () => {
    const firstBridge = makeBridge().bridge;
    const secondBridge = makeBridge().bridge;
    let current!: WorkbenchClients;
    function Page({ name }: { name: string }) {
      current = useWorkbenchClients();
      return <p>{name}</p>;
    }
    const tree = (bridge: typeof firstBridge, name: string) => (
      <StrictMode>
        <WorkbenchClientsProvider bridge={bridge}>
          <Page key={name} name={name} />
        </WorkbenchClientsProvider>
      </StrictMode>
    );
    const view = render(tree(firstBridge, "conversation"));
    const first = current;
    first.quickClient.setMessage("conversation", "unsent draft");
    view.rerender(tree(firstBridge, "resources"));
    expect(current).toBe(first);
    view.rerender(tree(firstBridge, "conversation"));
    expect(current.quickClient.getState().messages.get("conversation")).toBe("unsent draft");
    view.rerender(tree(secondBridge, "conversation"));
    expect(current).not.toBe(first);
    for (const key of Object.keys(first) as (keyof WorkbenchClients)[]) expect(current[key], key).not.toBe(first[key]);
    expect(current.quickClient.getState().messages.has("conversation")).toBe(false);
    const stop = current.projectClient.start(false);
    await current.projectClient.refresh();
    stop();
    expect(secondBridge.projects).toHaveBeenCalledOnce();
    expect(firstBridge.projects).not.toHaveBeenCalled();
  });

  it("lets the existing feature lifecycle clean up old subscriptions on bridge replacement and unmount", () => {
    const firstBridge = makeBridge().bridge;
    const secondBridge = makeBridge().bridge;
    const cleanups: (() => void)[] = [];
    for (const bridge of [firstBridge, secondBridge]) {
      bridge.onRuntimeEvent.mockImplementation(() => {
        const dispose = () => cleanups.push(dispose);
        return dispose;
      });
    }
    function Page() {
      const { projectClient } = useWorkbenchClients();
      useEffect(() => projectClient.start(false), [projectClient]);
      return null;
    }
    const tree = (bridge: typeof firstBridge) => (
      <WorkbenchClientsProvider bridge={bridge}>
        <Page />
      </WorkbenchClientsProvider>
    );
    const view = render(tree(firstBridge));
    expect(firstBridge.onRuntimeEvent).toHaveBeenCalledOnce();
    view.rerender(tree(secondBridge));
    expect(cleanups).toHaveLength(1);
    expect(secondBridge.onRuntimeEvent).toHaveBeenCalledOnce();
    view.unmount();
    expect(cleanups).toHaveLength(2);
  });
});
