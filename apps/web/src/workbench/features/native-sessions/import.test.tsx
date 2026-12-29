import { replaceComposerText } from "../../test-composer";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { deferred, emptySnapshot, makeBridge } from "../../test-bridge";
import { NativeImport, matchingNativeProject } from "./import";
import type { NativeSessionBridgeResult, NativeSessionOutputs } from "@cwb/runtime-core";
import { Workbench } from "../../Workbench";

afterEach(cleanup);

const identity = {
  version: 1,
  deviceId: "00000000-0000-4000-8000-000000000001",
  instanceId: "00000000-0000-4000-8000-000000000002",
} as const;
const source = { deviceId: identity.deviceId, engine: "codex", environmentId: "a".repeat(64) } as const;
const summary = { nativeId: "native", cwd: "/repo", title: "已有历史", firstPrompt: "第一轮", archived: false };
const discovery = { ...summary, discoveryId: "discovered" };
const project = { id: "project", cwd: summary.cwd, name: "实际项目", archived: false, revision: 0 };
const preview: NativeSessionOutputs["preview"] = {
  source,
  session: summary,
  turns: [{ items: [{ kind: "user", text: "第一轮" }] }],
};
const about = {
  associationId: "linked",
  state: "ready" as const,
  cache: { session: summary, turns: preview.turns, version: "a".repeat(64), confirmedAt: 1 },
};

it("uses exact unique active project directories, even with nested and archived projects", () => {
  expect(
    matchingNativeProject(
      [{ ...project, id: "prefix", cwd: "/rep" }, project, { ...project, id: "archived", archived: true }],
      "/repo",
    ),
  ).toBe("project");
  expect(matchingNativeProject([project, { ...project, id: "other" }], "/repo")).toBe("");
  expect(matchingNativeProject([project], "/repo/sub")).toBe("");
});

it("opens the native browser on the actual first screen without any Agent", async () => {
  const { bridge } = makeBridge(emptySnapshot());
  render(<Workbench bridge={bridge} />);
  await screen.findByRole("button", { name: "创建第一个 Agent" });
  fireEvent.keyDown(await screen.findByRole("tab", { name: "原生会话" }), { key: "Enter" });
  expect(await screen.findByRole("heading", { name: "导入原生会话" })).toBeVisible();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Agent 会话" }), { key: "Enter" });
  expect(await screen.findByRole("button", { name: "创建第一个 Agent" })).toBeVisible();
});

it("reads the original receipt after a lost result and opens the same association when selected again", async () => {
  const { bridge } = makeBridge();
  const operations: string[] = [];
  bridge.projects.mockResolvedValue([project]);
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    operations.push(request.operation);
    switch (request.operation) {
      case "discover":
        return { identity, operation: "discover", value: { source, entries: [discovery] } };
      case "preview":
        return { identity, operation: "preview", value: preview };
      case "associate":
        expect(request.input.projectId).toBe(project.id);
        return { state: "unknown", message: "未获得回执" };
      case "associationReceipt":
        return {
          identity,
          operation: "associationReceipt",
          value: {
            requestId: request.input.requestId,
            associationId: "linked",
            revision: 1,
            kind: "associate",
          },
        };
      case "open":
        return {
          identity,
          operation: "open",
          value: {
            watchId: "watch",
            leaseMs: 90000,
            state: { revision: 1, history: about, queue: [], pending: [] },
          },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  render(<NativeImport bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: /已有历史/ }));
  expect(await screen.findByText("第一轮")).toBeVisible();
  const confirm = screen.getByRole("button", { name: "导入并打开" });
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  fireEvent.click(await screen.findByRole("button", { name: "只读核对原导入" }));
  expect(
    await within(await screen.findByRole("region", { name: "已关联原生会话" })).findByRole("heading", {
      name: "已有历史",
    }),
  ).toBeVisible();
  expect(screen.getByText("第一轮")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "返回原生会话列表" }));
  const linked = await screen.findByRole("button", { name: /已导入/ });
  expect(linked).toHaveFocus();
  fireEvent.click(linked);
  expect(await screen.findByText("第一轮")).toBeVisible();
  expect(operations.filter((operation) => operation === "associate")).toHaveLength(1);
  expect(operations.filter((operation) => operation === "open")).toHaveLength(2);
});

it("ignores a delayed discovery from a previous engine and keeps empty pages with a cursor navigable", async () => {
  const { bridge } = makeBridge();
  const old = deferred<NativeSessionBridgeResult>();
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    if (request.operation !== "discover") throw Error("unexpected request");
    if (request.input.engine === "codex") return old.promise;
    return {
      identity,
      operation: "discover",
      value: {
        source: { ...source, engine: "claude" },
        entries: request.input.cursor ? [{ ...discovery, title: "Claude 历史" }] : [],
        ...(request.input.cursor ? {} : { nextCursor: "remaining" }),
      },
    };
  });
  render(<NativeImport bridge={bridge} />);
  await waitFor(() => expect(bridge.nativeSession).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByRole("combobox", { name: "引擎" }), { target: { value: "claude" } });
  expect(await screen.findByText("这批会话中没有匹配项，可继续加载。")).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "加载更多会话" }));
  await act(async () => old.resolve({ identity, operation: "discover", value: { source, entries: [discovery] } }));
  expect(await screen.findByRole("button", { name: /Claude 历史/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /已有历史/ })).not.toBeInTheDocument();
});

it("opens Worker drafts against the originating device without querying the primary", async () => {
  const { bridge } = makeBridge();
  const hostId = "00000000-0000-4000-8000-000000000003";
  const instanceId = identity.instanceId;
  bridge.remoteHostState.mockResolvedValue({
    hostId,
    phase: "connected",
    runtime: { instanceId, role: "worker", phase: "ready", healthy: true },
  });
  bridge.nativeSession.mockImplementation(async (input) => {
    expect(input.hostId).toBe(hostId);
    if ("capability" in input) {
      expect(input.instanceId).toBe(instanceId);
      return { ...identity, connectionId: "00000000-0000-4000-8000-000000000004" };
    }
    return { identity, operation: "discover", value: { source, entries: [discovery] } };
  });
  render(<NativeImport bridge={bridge} initialHost={hostId} />);
  expect(await screen.findByRole("button", { name: /已有历史/ })).toBeVisible();
  expect(bridge.projects).not.toHaveBeenCalled();
  expect(bridge.remoteProjects).toHaveBeenCalledWith({ hostId, instanceId });
});

it("does not create a new native session by entering or typing in the native composer", async () => {
  const { bridge } = makeBridge();
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    if (input.request.operation === "discover")
      return { identity, operation: "discover", value: { source, entries: [] } };
    throw Error("unexpected action " + input.request.operation);
  });
  render(<NativeImport bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "新建原生会话" }));
  expect(await screen.findByLabelText("第一条原生消息")).toBeVisible();
  expect(bridge.startConversation).not.toHaveBeenCalled();
  expect(
    bridge.nativeSession.mock.calls.flatMap(([input]) => ("request" in input ? [input.request.operation] : [])),
  ).not.toContain("start");
});

it("preserves an unknown first send across dismissal, rejects slash controls, and opens its confirmed history", async () => {
  const { bridge } = makeBridge();
  let original = "";
  const entry = { ...source, id: "linked", nativeId: summary.nativeId, cwd: summary.cwd, revision: 0, projectId: null };
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    switch (request.operation) {
      case "discover":
        return { identity, operation: "discover", value: { source, entries: [] } };
      case "selectDirectory":
        return { identity, operation: "selectDirectory", value: { directoryId: "directory", cwd: summary.cwd } };
      case "start":
        original = request.input.requestId;
        expect(request.input.input).toBe(" /model plain");
        return { state: "unknown", message: "首发回执未确认" };
      case "executionReceipt":
        expect(request.input.requestId).toBe(original);
        return {
          identity,
          operation: "executionReceipt",
          value: { requestId: original, state: "completed", associationId: entry.id },
        };
      case "associations":
        return { identity, operation: "associations", value: { entries: [entry] } };
      case "open":
        return {
          identity,
          operation: "open",
          value: {
            watchId: "watch",
            leaseMs: 90000,
            state: {
              revision: 0,
              history: about,
              queue: [],
              pending: [],
            },
          },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  render(<NativeImport bridge={bridge} />);
  fireEvent.click(screen.getByRole("button", { name: "新建原生会话" }));
  const editor = await screen.findByLabelText("第一条原生消息");
  fireEvent.change(screen.getByLabelText("原生工作目录"), { target: { value: summary.cwd } });
  replaceComposerText(editor, "/model");
  const send = screen.getByRole("button", { name: "发送并开始原生会话" });
  expect(send).toBeDisabled();
  replaceComposerText(editor, " /model plain");
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  fireEvent.click(send);
  await screen.findByRole("button", { name: "只读核对首轮" });
  fireEvent.click(screen.getByRole("button", { name: "返回导入原生会话" }));
  fireEvent.click(screen.getByRole("button", { name: "新建原生会话" }));
  expect(screen.queryByRole("button", { name: "发送并开始原生会话" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "只读核对首轮" }));
  expect(await screen.findByText("第一轮")).toBeVisible();
  expect(
    bridge.nativeSession.mock.calls.filter(([input]) => "request" in input && input.request.operation === "start"),
  ).toHaveLength(1);
});

it("reaches native first-send from a real project with no configured Agent", async () => {
  const snapshot = emptySnapshot();
  snapshot.projects = [project, { ...project, id: "same-path", name: "同目录另一项目" }];
  const { bridge } = makeBridge(snapshot);
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    if (input.request.operation === "discover")
      return { identity, operation: "discover", value: { source, entries: [] } };
    throw Error("unexpected operation " + input.request.operation);
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: project.name }));
  const start = await screen.findByRole("button", { name: "项目中新建会话" });
  expect(start).toBeEnabled();
  fireEvent.click(start);
  fireEvent.keyDown(await screen.findByRole("tab", { name: "原生会话" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("button", { name: "新建原生会话" }));
  expect(await screen.findByLabelText("第一条原生消息")).toBeVisible();
  expect(screen.getByLabelText("原生工作目录")).toHaveValue(project.cwd);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "项目归属" })).toHaveValue(project.id));
  expect(bridge.startConversation).not.toHaveBeenCalled();
});
