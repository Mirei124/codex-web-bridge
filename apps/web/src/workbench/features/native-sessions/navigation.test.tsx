import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { makeBridge } from "../../test-bridge";
import { projectFilterKey, initialNavigationFilters } from "../../navigation/filters";
import { routeFromHash, routeToHash } from "../../navigation/routes";
import { filterNativeEntries } from "./navigation";
import { NativeWorkspace } from "./workspace";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";

const target = {
  version: 1,
  deviceId: "00000000-0000-4000-8000-000000000001",
  instanceId: "00000000-0000-4000-8000-000000000002",
} as const;
const entry: NativeSessionDirectoryEntry = {
  engine: "claude",
  deviceId: target.deviceId,
  environmentId: "a".repeat(64),
  id: "native-association",
  nativeId: "native-session",
  cwd: "/workspace",
  revision: 2,
  projectId: null,
  title: "原生计划",
};

it("filters by the same project keys and carries separate native route identities", () => {
  const assigned = { ...entry, id: "other", projectId: "p" };
  const entries = [entry, assigned];
  expect(
    filterNativeEntries(entries, { ...initialNavigationFilters(), projectIds: [projectFilterKey(undefined)] }),
  ).toEqual([entry]);
  expect(
    filterNativeEntries(entries, {
      ...initialNavigationFilters(),
      projectIds: [projectFilterKey("p")],
      search: "CLAUDE",
    }),
  ).toEqual([assigned]);
  expect(filterNativeEntries(entries, { ...initialNavigationFilters(), agentIds: ["claude"] })).toEqual([]);
  const route = {
    kind: "native-conversation",
    associationId: entry.id,
    nativeDeviceId: target.deviceId,
    hostId: "worker",
    remoteInstanceId: target.instanceId,
  } as const;
  expect(routeFromHash(routeToHash(route))).toEqual(route);
  expect(routeFromHash("#/native-conversation?associationId=n&nativeDeviceId=d&hostId=worker")).toBeUndefined();
});

it("moves a Worker association with the same-instance project catalog and shows the authoritative result", async () => {
  const { bridge } = makeBridge();
  const assigned = { ...entry, projectId: "worker-project", revision: 3 };
  let current = entry;
  bridge.remoteProjects.mockRejectedValue(Error("设备操作冲突"));
  bridge.nativeSession.mockImplementation(async (input) => {
    expect(input.hostId).toBe("worker");
    if (!("request" in input)) return { ...target, connectionId: "00000000-0000-4000-8000-000000000003" };
    const { request } = input;
    const state = {
      revision: 2,
      history: { associationId: entry.id, state: "ready" as const },
      queue: [],
      pending: [],
    };
    switch (request.operation) {
      case "directory":
        return { identity: target, operation: "directory", value: { entries: [current] } };
      case "associations":
        return { identity: target, operation: "associations", value: { entries: [current] } };
      case "state":
        return { identity: target, operation: "state", value: state };
      case "open":
        return { identity: target, operation: "open", value: { state, watchId: "watch", leaseMs: 90000 } };
      case "close":
        return { identity: target, operation: "close", value: { accepted: true } };
      case "move":
        expect(request.input).toMatchObject({
          associationId: entry.id,
          expectedRevision: 2,
          projectId: "worker-project",
          source: { deviceId: target.deviceId, engine: "claude" },
        });
        current = assigned;
        return {
          identity: target,
          operation: "move",
          value: { associationId: entry.id, requestId: request.input.requestId, kind: "move", revision: 3 },
        };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  render(
    <NativeWorkspace
      hostId="worker"
      bridge={bridge}
      deviceId={target.deviceId}
      instanceId={target.instanceId}
      associationId={entry.id}
      onBack={() => {}}
      projectCatalog={[
        { id: "worker-project", cwd: "/not-the-native-cwd", name: "远端项目", archived: false, revision: 0 },
      ]}
    />,
  );
  const project = await screen.findByRole("combobox", { name: "项目归属" });
  fireEvent.change(project, { target: { value: "worker-project" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目归属" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存项目归属" })).toBeDisabled());
  expect(project).toHaveValue("worker-project");
  expect(bridge.remoteProjects).not.toHaveBeenCalled();
  expect(
    bridge.nativeSession.mock.calls.filter(([input]) => "request" in input && input.request.operation === "move"),
  ).toHaveLength(1);
});

it.each([true, false])(
  "only opens a restored Worker tab after checking the live device and association (%s)",
  async (sameDevice) => {
    const { bridge } = makeBridge();
    const hostId = "00000000-0000-4000-8000-000000000007";
    const restoredEntry = { ...entry, id: "00000000-0000-4000-8000-000000000008" };
    const connected = {
      ...target,
      deviceId: sameDevice ? target.deviceId : "00000000-0000-4000-8000-000000000009",
      connectionId: "00000000-0000-4000-8000-000000000010",
    };
    bridge.nativeSession.mockImplementation(async (input) => {
      if (!("request" in input)) {
        expect(input).toMatchObject({ hostId, instanceId: target.instanceId, capability: true });
        return connected;
      }
      expect(input.request.target).toMatchObject(target);
      switch (input.request.operation) {
        case "directory":
          return { identity: connected, operation: "directory", value: { entries: [restoredEntry] } };
        default:
          throw Error("unexpected " + input.request.operation);
      }
    });
    const props = {
      restored: true,
      hostId,
      deviceId: target.deviceId,
      associationId: restoredEntry.id,
      bridge,
      onTitle: vi.fn(),
      onBack: () => {},
      projectCatalog: [],
      active: false,
    };
    const view = render(<NativeWorkspace {...props} />);
    expect(screen.getByText(/原设备连接后会重新核对/)).toBeInTheDocument();
    expect(bridge.nativeSession).not.toHaveBeenCalled();
    view.rerender(<NativeWorkspace {...props} instanceId={target.instanceId} />);
    if (sameDevice) {
      expect(await screen.findByRole("heading", { name: "原生计划" })).toBeInTheDocument();
    } else {
      expect(await screen.findByText("执行设备身份已变化。")).toBeInTheDocument();
      expect(bridge.nativeSession).toHaveBeenCalledTimes(1);
    }
  },
);
