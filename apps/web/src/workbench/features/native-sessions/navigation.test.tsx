import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { deferred, makeBridge } from "../../test-bridge";
import { projectFilterKey, initialNavigationFilters } from "../../navigation/filters";
import { routeFromHash, routeToHash } from "../../navigation/routes";
import { filterNativeEntries } from "./navigation";
import { NativeWorkspace } from "./workspace";
import { useNativeDirectory } from "./directory";
import { NativeSessionsClient } from "../../native-sessions-client";
import { notifyNativeDirectory } from "../../native-directory-events";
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
  const view = render(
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
  fireEvent.keyDown(await screen.findByRole("button", { name: "原生会话更多操作" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "项目归属" }));
  const project = await screen.findByRole("combobox", { name: "项目归属" });
  fireEvent.change(project, { target: { value: "worker-project" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目归属" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "项目归属" })).not.toBeInTheDocument());
  fireEvent.keyDown(screen.getByRole("button", { name: "原生会话更多操作" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "项目归属" }));
  expect(await screen.findByRole("combobox", { name: "项目归属" })).toHaveValue("worker-project");
  await act(async () => view.unmount());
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

it("refreshes the subscribed directory only when the verified native title changes", async () => {
  const { bridge } = makeBridge();
  const associationId = "00000000-0000-4000-8000-000000000071";
  const nativeId = "00000000-0000-4000-8000-000000000072";
  const source = { engine: "claude", deviceId: target.deviceId, environmentId: "a".repeat(64) } as const;
  let directoryTitle = "原名称";
  let title = directoryTitle;
  let version = "b".repeat(64);
  const reads = vi.fn();
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return target;
    if (input.request.operation === "directory") {
      reads();
      return {
        identity: target,
        operation: "directory",
        value: { entries: [{ ...entry, id: associationId, nativeId, title: directoryTitle }] },
      };
    }
    if (input.request.operation === "history" || input.request.operation === "refreshHistory") {
      return {
        identity: target,
        operation: input.request.operation,
        value: {
          associationId,
          state: "ready",
          cache: {
            version,
            confirmedAt: 1,
            turns: [],
            session: { cwd: entry.cwd, nativeId, title, firstPrompt: "", archived: false },
          },
        },
      };
    }
    throw Error("unexpected " + input.request.operation);
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  const history = () => client.perform({ target, operation: "history", input: { source, associationId } });
  function Directory() {
    const [row] = useNativeDirectory(bridge, true, target.instanceId);
    return <p>{row?.title}</p>;
  }
  const view = render(<Directory />);
  await screen.findByText("原名称");
  await act(history);
  expect(reads).toHaveBeenCalledTimes(1);
  version = "c".repeat(64);
  await act(history);
  expect(reads).toHaveBeenCalledTimes(1);
  title = "外部新名称";
  version = "d".repeat(64);
  await act(history);
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
  expect(screen.getByText("原名称")).toBeVisible();
  directoryTitle = title;
  const refresh = () => client.perform({ target, operation: "refreshHistory", input: { source, associationId } });
  await act(refresh);
  await screen.findByText("外部新名称");
  expect(reads).toHaveBeenCalledTimes(3);
  await act(refresh);
  expect(reads).toHaveBeenCalledTimes(3);
  view.unmount();
  directoryTitle = title = "关闭之后";
  await act(history);
  expect(reads).toHaveBeenCalledTimes(3);
  client.dispose();
});

it("coalesces same-source directory refreshes while retaining title changes made during a stale response", async () => {
  const { bridge } = makeBridge();
  const source = { engine: entry.engine, deviceId: entry.deviceId, environmentId: entry.environmentId };
  const first = deferred<void>();
  const second = deferred<void>();
  const reads = vi.fn();
  let databaseTitle = "甲";
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return target;
    if (input.request.operation !== "directory") throw Error("unexpected " + input.request.operation);
    const title = databaseTitle;
    reads(input.hostId);
    const count = reads.mock.calls.filter(([host]) => !host).length;
    if (!input.hostId && count === 1) await first.promise;
    if (!input.hostId && count === 2) await second.promise;
    return { identity: target, operation: "directory", value: { entries: [{ ...entry, title }] } };
  });
  function Directory({ name, hostId }: { name: string; hostId?: string }) {
    const [row] = useNativeDirectory(bridge, true, target.instanceId, hostId);
    return (
      <p>
        {name}: {row?.title}
      </p>
    );
  }
  const notifyTitle = (title: string, fromPrompt = false) =>
    act(() =>
      notifyNativeDirectory(bridge, {
        source,
        associationId: entry.id,
        instanceId: target.instanceId,
        title,
        fromPrompt,
      }),
    );
  render(
    <>
      <Directory name="左栏" />
      <Directory name="项目" />
      <Directory name="远端" hostId="other-host" />
    </>,
  );
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
  await screen.findByText("远端: 甲");
  databaseTitle = "乙";
  notifyTitle(databaseTitle);
  await act(async () => first.resolve());
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(3));
  databaseTitle = "甲";
  notifyTitle(databaseTitle);
  await act(async () => second.resolve());
  await screen.findByText("左栏: 甲");
  expect(screen.getByText("项目: 甲")).toBeVisible();
  expect(reads).toHaveBeenCalledTimes(4);
  expect(reads.mock.calls.filter(([host]) => host === "other-host")).toHaveLength(1);
  notifyTitle("甲", true);
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(5));
});

it("recovers an unread directory on manual history refresh after its capability check fails", async () => {
  const { bridge } = makeBridge();
  const associationId = "00000000-0000-4000-8000-000000000091";
  const nativeId = "00000000-0000-4000-8000-000000000092";
  const recoveredTitle = "重读后补齐原生目录";
  const source = { engine: entry.engine, deviceId: entry.deviceId, environmentId: entry.environmentId };
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return target;
    if (input.request.operation === "directory")
      return {
        identity: target,
        operation: "directory",
        value: { entries: [{ ...entry, id: associationId, nativeId, title: recoveredTitle }] },
      };
    if (input.request.operation === "refreshHistory") {
      return {
        identity: target,
        operation: "refreshHistory",
        value: {
          associationId,
          state: "ready",
          cache: {
            version: "a".repeat(64),
            confirmedAt: 1,
            turns: [],
            session: { nativeId, cwd: entry.cwd, title: recoveredTitle, firstPrompt: "", archived: false },
          },
        },
      };
    }
    throw Error("unexpected " + input.request.operation);
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  bridge.nativeSession.mockResolvedValueOnce({ state: "offline", message: "暂时不可用" });
  function Directory() {
    const [row] = useNativeDirectory(bridge, true, target.instanceId);
    return <p>{row?.title ?? "目录未列出"}</p>;
  }
  render(<Directory />);
  await waitFor(() => expect(bridge.nativeSession).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(screen.getByText("目录未列出")).toBeVisible();
  await act(() => client.perform({ target, operation: "refreshHistory", input: { source, associationId } }));
  expect(await screen.findByText(recoveredTitle)).toBeVisible();
  client.dispose();
});
