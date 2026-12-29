import { parseNativeCommand, type NativeSessionBridgeResult } from "@cwb/runtime-core";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { deferred, makeBridge } from "../../test-bridge";
import { composerText, replaceComposerText } from "../../test-composer";
import { NativeSessionsClient } from "../../native-sessions-client";
import { OpenNativeHistory } from "./history";
import { NativeStart } from "./start";
import { useState } from "react";

afterEach(cleanup);
const identity = {
  version: 1,
  deviceId: "00000000-0000-4000-8000-000000000001",
  instanceId: "00000000-0000-4000-8000-000000000002",
} as const;
const target = {
  source: { engine: "claude", deviceId: identity.deviceId, environmentId: "a".repeat(64) },
  associationId: "assoc-a",
} as const;
const history = { associationId: target.associationId, state: "ready" as const };

it("sends continuation to the original association and keeps control-looking messages out of the queue", async () => {
  const { bridge } = makeBridge();
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    switch (input.request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: { watchId: "viewer", leaseMs: 90_000, state: { revision: 0, history, queue: [], pending: [] } },
        };
      case "resolveInput":
        return { identity, operation: "resolveInput", value: parseNativeCommand(input.request.input.text) };
      case "command":
        if (input.request.input.command.type === "permission") {
          return {
            identity,
            operation: "command",
            value: {
              state: "permission",
              settings: { revision: 0, defaultsStatus: "confirmed", session: { model: "claude-test" } },
            },
          };
        }
        return {
          identity,
          operation: "command",
          value: {
            state: "status",
            execution: {
              queued: 0,
              active: 0,
              pending: 0,
              unknown: 0,
              historyState: "ready",
            },
          },
        };
      case "enqueue":
        return {
          identity,
          operation: "enqueue",
          value: { requestId: input.request.input.requestId, state: "queued", associationId: target.associationId },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected operation " + input.request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  const entry = await screen.findByLabelText("原生消息");
  const submit = () => fireEvent.submit(screen.getByRole("form", { name: "继续原生会话" }));
  const queued = () =>
    bridge.nativeSession.mock.calls.flatMap(([value]) =>
      "request" in value && value.request.operation === "enqueue" ? [value.request] : [],
    );
  const settings = screen.getByRole("button", { name: "原生会话设置" });
  fireEvent.click(settings);
  await screen.findByText(/当前模型 · claude-test/);
  expect(screen.getAllByRole("textbox", { name: "原生模型 ID" })).toHaveLength(1);
  expect(
    bridge.nativeSession.mock.calls.filter(([input]) => "request" in input && input.request.operation === "command"),
  ).toHaveLength(1);
  fireEvent.click(settings);
  replaceComposerText(entry, "/status");
  submit();
  expect(await screen.findByText(/等待 0.*执行 0/)).toBeVisible();
  expect(queued()).toHaveLength(0);
  for (const [index, text] of ["/mod", "/model/notes", " /workspace/路径"].entries()) {
    replaceComposerText(entry, text);
    submit();
    await waitFor(() => expect(queued()).toHaveLength(index + 1));
    expect(queued()[index]).toMatchObject({
      target: identity,
      operation: "enqueue",
      input: { ...target, input: text },
    });
    await waitFor(() => expect(composerText(entry)).toBe(""));
  }
});

it("keeps a newer draft after a timed-out send while the tab is hidden and only reads the original receipt", async () => {
  const { bridge } = makeBridge();
  const pending = deferred<NativeSessionBridgeResult>();
  let original = "";
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    switch (input.request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: { watchId: "viewer", leaseMs: 90_000, state: { revision: 0, history, queue: [], pending: [] } },
        };
      case "state":
        return { identity, operation: "state", value: { revision: 0, history, queue: [], pending: [] } };
      case "enqueue": {
        original = input.request.input.requestId;
        return pending.promise;
      }
      case "executionReceipt":
        expect(input.request.input.requestId).toBe(original);
        return {
          identity,
          operation: "executionReceipt",
          value: { requestId: original, associationId: target.associationId, state: "completed" },
        };
      case "watch":
        return {
          identity,
          operation: "watch",
          value: { sequence: 0, gap: false, events: [], activity: { revision: 0, queue: [], pending: [] } },
        };
      case "describe":
        return { identity, operation: "describe", value: { revision: 0, commands: [], skills: [] } };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + input.request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  const view = (active: boolean) => (
    <OpenNativeHistory client={client} target={target} onBack={() => {}} active={active} />
  );
  const rendered = render(view(true));
  const entry = await screen.findByLabelText("原生消息");
  await waitFor(() =>
    expect(bridge.nativeSession).toHaveBeenCalledWith(
      expect.objectContaining({ request: expect.objectContaining({ operation: "open" }) }),
    ),
  );
  replaceComposerText(entry, "原消息");
  fireEvent.submit(screen.getByRole("form", { name: "继续原生会话" }));
  await waitFor(() => expect(original).not.toBe(""));
  replaceComposerText(entry, "后来输入");
  rendered.rerender(view(false));
  await act(async () => pending.resolve({ state: "unknown", message: "回执未到" }));
  rendered.rerender(view(true));
  const check = await screen.findByRole("button", { name: "只读核对原请求" });
  await waitFor(() => expect(check).toBeEnabled());
  fireEvent.click(check);
  await waitFor(() => expect(screen.queryByRole("button", { name: "只读核对原请求" })).not.toBeInTheDocument());
  expect(composerText(screen.getByLabelText("原生消息"))).toBe("后来输入");
  expect(
    bridge.nativeSession.mock.calls.filter(([input]) => "request" in input && input.request.operation === "enqueue"),
  ).toHaveLength(1);
});

it("requires explicit disambiguation and consumes Claude permissions only on the next manual send", async () => {
  const { bridge } = makeBridge();
  const skillId = "b".repeat(64);
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    switch (request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: { watchId: "viewer", leaseMs: 90_000, state: { revision: 0, history, queue: [], pending: [] } },
        };
      case "describe":
        return {
          identity,
          operation: "describe",
          value: {
            revision: 0,
            commands: [
              { name: "compact", via: "cli" },
              { name: "permission", via: "native" },
            ],
            skills: [{ id: skillId, name: "compact", scope: "项目", via: "native" }],
          },
        };
      case "resolveInput":
        return {
          identity,
          operation: "resolveInput",
          value:
            request.input.text === "/compact"
              ? {
                  kind: "choice",
                  name: "compact",
                  args: "",
                  entries: [
                    { type: "control", name: "compact" },
                    { type: "skill", name: "compact", skillId },
                  ],
                }
              : parseNativeCommand(request.input.text),
        };
      case "command":
        return {
          identity,
          operation: "command",
          value:
            request.input.command.type === "permission"
              ? { state: "prepare-next", target, revision: 0, permissionMode: "plan" }
              : { state: "cli", reason: "请在原设备 Claude CLI 中执行 /compact。" },
        };
      case "enqueue":
        return {
          identity,
          operation: "enqueue",
          value: { requestId: request.input.requestId, associationId: target.associationId, state: "queued" },
        };
      case "watch":
        return {
          identity,
          operation: "watch",
          value: { sequence: 0, gap: false, events: [], activity: { revision: 0, queue: [], pending: [] } },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  const editor = await screen.findByLabelText("原生消息");
  const submit = () => fireEvent.submit(screen.getByRole("form", { name: "继续原生会话" }));
  const calls = (operation: string) =>
    bridge.nativeSession.mock.calls.flatMap(([value]) =>
      "request" in value && value.request.operation === operation ? [value.request] : [],
    );
  await waitFor(() => expect(calls("describe")).toHaveLength(1));
  replaceComposerText(editor, "/compact");
  await screen.findByRole("button", { name: /compact.*原生 Skill/ });
  expect(calls("resolveInput")).toHaveLength(0);
  expect(calls("command")).toHaveLength(0);
  fireEvent.keyDown(editor, { key: "Enter", isComposing: true, keyCode: 229 });
  expect(calls("resolveInput")).toHaveLength(0);
  fireEvent.keyDown(editor, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "原生命令候选" })).not.toBeInTheDocument();
  expect(calls("command")).toHaveLength(0);
  submit();
  await waitFor(() => expect(calls("resolveInput")).toHaveLength(1));
  expect(calls("command")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: /compact.*控制命令/ }));
  expect(await screen.findByText(/请在原设备 Claude CLI/)).toBeVisible();
  replaceComposerText(editor, "/permission plan");
  submit();
  expect(await screen.findByText(/下条手动消息.*plan/)).toBeVisible();
  replaceComposerText(editor, "第一条");
  submit();
  await waitFor(() => expect(calls("enqueue")).toHaveLength(1));
  expect(calls("enqueue")[0]).toMatchObject({ input: { input: "第一条", permissionMode: "plan" } });
  await waitFor(() => expect(composerText(editor)).toBe(""));
  replaceComposerText(editor, "第二条");
  submit();
  await waitFor(() => expect(calls("enqueue")).toHaveLength(2));
  expect(calls("enqueue")[1]?.input).not.toHaveProperty("permissionMode");
});

it.each(["configuration", "permission"] as const)("requires an independent risk confirmation on %s", async (pause) => {
  const { bridge } = makeBridge();
  const activity = {
    revision: 0,
    pause,
    queue: [{ requestId: "pending", associationId: target.associationId, state: "queued" as const, input: "queued" }],
    pending: [],
  };
  const invocations: string[] = [];
  const token = "00000000-0000-4000-8000-000000000009";
  const reviewed =
    pause === "configuration"
      ? {
          ...history,
          cache: {
            version: "a".repeat(64),
            confirmedAt: 0,
            session: { nativeId: "native", cwd: "/fixture", title: "可读历史", firstPrompt: "原问题", archived: false },
            turns: [],
            hasOtherBranches: true as const,
          },
        }
      : history;
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    switch (request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: { watchId: "viewer", leaseMs: 90_000, state: { ...activity, history } },
        };
      case "watch":
        return { identity, operation: "watch", value: { sequence: 0, gap: false, events: [], activity } };
      case "state":
        return { identity, operation: "state", value: { ...activity, history: reviewed, historyVersion: token } };
      case "describe":
        return { identity, operation: "describe", value: { revision: 0, commands: [], skills: [] } };
      case "command":
        expect(request.input.command.type).toBe("refresh");
        if (request.input.command.type !== "refresh") throw Error("unexpected command");
        invocations.push(request.input.command.confirmation ?? "inspect");
        return {
          identity,
          operation: "command",
          value: request.input.command.confirmation
            ? { state: "refreshed" }
            : { state: "confirm-source", confirmation: token },
        };
      case "confirm":
        expect(request.input.acknowledgeRisk).toBe(true);
        if (pause === "permission")
          expect(request.input).toMatchObject({ permissionMode: "bypassPermissions", confirmDangerous: true });
        else expect(request.input).not.toHaveProperty("permissionMode");
        invocations.push("confirm history");
        return { identity, operation: "confirm", value: { accepted: true } };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  if (pause === "configuration") {
    fireEvent.click(await screen.findByRole("button", { name: "重新读取原生配置" }));
    fireEvent.click(await screen.findByRole("button", { name: "取消来源变更" }));
    expect(invocations).toEqual(["inspect"]);
    fireEvent.click(screen.getByRole("button", { name: "重新读取原生配置" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认新的原生来源" }));
    await waitFor(() => expect(invocations).toEqual(["inspect", "inspect", token]));
    expect(screen.queryByRole("button", { name: "确认历史并继续队列" })).not.toBeInTheDocument();
  }
  await waitFor(() => expect(screen.getByRole("button", { name: "读取最新原生历史" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "读取最新原生历史" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /了解可能有其他进程写入/ }));
  if (pause === "configuration") expect(screen.getByText(/Claude 记录中有其他对话分支/)).toBeVisible();
  else expect(screen.queryByText(/Claude 记录中有其他对话分支/)).not.toBeInTheDocument();
  if (pause === "permission") {
    fireEvent.change(screen.getByRole("combobox", { name: "该条消息的临时权限" }), {
      target: { value: "bypassPermissions" },
    });
    expect(screen.getByRole("button", { name: "确认历史并继续队列" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "确认仅为该条消息跳过权限检查" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "确认历史并继续队列" }));
  await waitFor(() => expect(invocations.at(-1)).toBe("confirm history"));
});

it.each([true, false])(
  "identifies cold same-name Skills by verified source (enriched catalogue %s)",
  async (enriched) => {
    const { bridge } = makeBridge();
    const codex = { ...target, source: { ...target.source, engine: "codex" as const } };
    const projectId = "b".repeat(64);
    const userId = "c".repeat(64);
    let resolved = false;
    let sentSkill: string | undefined;
    bridge.nativeSession.mockImplementation(async (input) => {
      if (!("request" in input)) return identity;
      const { request } = input;
      switch (request.operation) {
        case "open":
          return {
            operation: "open",
            identity,
            value: { watchId: "viewer", leaseMs: 90000, state: { revision: 0, history, queue: [], pending: [] } },
          };
        case "describe":
          return {
            operation: "describe",
            identity,
            value: {
              revision: 0,
              commands: [{ name: "compact", via: "native" }],
              skills:
                resolved && enriched
                  ? [
                      { id: projectId, name: "compact", scope: "repo" },
                      { id: userId, name: "compact", scope: "user" },
                    ]
                  : [],
            },
          };
        case "resolveInput":
          resolved = true;
          return {
            operation: "resolveInput",
            identity,
            value: {
              kind: "choice",
              name: "compact",
              args: "some args",
              entries: [
                { type: "skill", name: "compact", skillId: userId },
                { type: "control", name: "compact" },
                { type: "skill", name: "compact", skillId: projectId },
              ],
            },
          };
        case "command":
          if (request.input.command.type !== "skill") throw Error("wrong operation");
          sentSkill = request.input.command.skillId;
          expect(request.input.command.args).toBe("some args");
          return { operation: "command", identity, value: { state: "queued" } };
        case "watch":
          return {
            operation: "watch",
            identity,
            value: { sequence: 0, gap: false, events: [], activity: { revision: 0, queue: [], pending: [] } },
          };
        case "close":
          return { operation: "close", identity, value: { accepted: true } };
        default:
          throw Error("unexpected operation " + request.operation);
      }
    });
    const client = new NativeSessionsClient(bridge);
    await client.connect();
    render(<OpenNativeHistory client={client} target={codex} onBack={() => {}} />);
    replaceComposerText(await screen.findByLabelText("原生消息"), "/compact some args");
    const form = screen.getByRole("form", { name: "继续原生会话" });
    await waitFor(() => expect(screen.getByRole("button", { name: "发送原生消息" })).toBeEnabled());
    fireEvent.submit(form);
    if (enriched) {
      expect(await screen.findByRole("button", { name: /compact.*原生 Skill.*用户级/ })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: /compact.*原生 Skill.*项目级/ }));
      await waitFor(() => expect(sentSkill).toBe(projectId));
    } else {
      await screen.findByText(/无法区分同名 Skill/);
      const entries = screen.getAllByRole("button", { name: /compact.*原生 Skill/ });
      expect(entries).toHaveLength(2);
      entries.forEach((entry) => {
        expect(entry).toBeDisabled();
        fireEvent.click(entry);
      });
      expect(screen.getByRole("button", { name: /compact.*控制命令/ })).toBeEnabled();
      expect(sentSkill).toBeUndefined();
    }
  },
);

it("stages only-image continuation and removes only the accepted picture after an unknown reply", async () => {
  const { bridge } = makeBridge();
  let original = "";
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    switch (request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: { watchId: "viewer", leaseMs: 90_000, state: { revision: 0, history, queue: [], pending: [] } },
        };
      case "state":
        return { identity, operation: "state", value: { revision: 0, history, queue: [], pending: [] } };
      case "uploadImage":
        return { identity, operation: "uploadImage", value: { accepted: true } };
      case "enqueue":
        original = request.input.requestId;
        return { state: "unknown", message: "丢回执" };
      case "executionReceipt":
        return {
          identity,
          operation: "executionReceipt",
          value: { requestId: original, state: "completed", associationId: target.associationId },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  const box = await screen.findByLabelText("原生消息");
  const form = screen.getByRole("form", { name: "继续原生会话" });
  const file = (name: string) => new File(["synthetic"], name, { type: "image/png" });
  fireEvent.drop(form, { dataTransfer: { files: [file("one.png")] } });
  expect(screen.getByText("one.png")).toBeVisible();
  fireEvent.submit(form);
  const check = await screen.findByRole("button", { name: "只读核对原请求" });
  replaceComposerText(box, "新的正文");
  fireEvent.drop(form, { dataTransfer: { files: [file("two.png")] } });
  fireEvent.click(check);
  await waitFor(() => expect(screen.queryByText("one.png")).not.toBeInTheDocument());
  expect(screen.getByText("two.png")).toBeVisible();
  expect(composerText(box)).toBe("新的正文");
  const requests = bridge.nativeSession.mock.calls.flatMap(([value]) => ("request" in value ? [value.request] : []));
  const upload = requests.find((request) => request.operation === "uploadImage");
  expect(upload?.input).toMatchObject({ ...target, requestId: original, offset: 0, total: 9 });
  expect(requests.filter((request) => request.operation === "enqueue")).toEqual([
    {
      operation: "enqueue",
      target: identity,
      input: { ...target, requestId: original, input: "", imageIds: [upload?.input.imageId] },
    },
  ]);
});

it("inserts a native path at the editor selection without replacing the surrounding text", async () => {
  const { bridge } = makeBridge();
  const scopeId = "c".repeat(64);
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const { request } = input;
    switch (request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: { watchId: "viewer", leaseMs: 90_000, state: { revision: 0, history, queue: [], pending: [] } },
        };
      case "searchPaths":
        expect(request.input).toMatchObject(target);
        return {
          identity,
          operation: "searchPaths",
          value: { scopeId, entries: [{ path: "文件 one.md", kind: "file" }], partial: false },
        };
      case "enqueue":
        return {
          identity,
          operation: "enqueue",
          value: { requestId: request.input.requestId, state: "queued", associationId: target.associationId },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected " + request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  const editor = await screen.findByLabelText("原生消息");
  replaceComposerText(editor, "🙂 看 @文件");
  fireEvent.click(await screen.findByRole("button", { name: /文件 one\.md/ }));
  expect(await screen.findByRole("button", { name: "移除路径引用 文件 one.md" })).toBeVisible();
  fireEvent.paste(editor, { clipboardData: { files: [], getData: () => "之后继续" } });
  fireEvent.submit(screen.getByRole("form", { name: "继续原生会话" }));
  const messages = () =>
    bridge.nativeSession.mock.calls.flatMap(([value]) =>
      "request" in value && value.request.operation === "enqueue" ? [value.request.input] : [],
    );
  await waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0]).toMatchObject({
    input: "🙂 看 文件 one.md 之后继续",
    paths: { scopeId, entries: [{ path: "文件 one.md", kind: "file", start: 5, end: 14 }] },
  });
});

it("shows the actual ordered native turn in the trace view, including image and tool results, without changing the draft", async () => {
  const { bridge } = makeBridge();
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    const operation = input.request.operation;
    switch (operation) {
      case "open":
        return {
          identity,
          operation,
          value: {
            watchId: "viewer",
            leaseMs: 90_000,
            state: {
              revision: 0,
              queue: [],
              pending: [],
              history: {
                ...history,
                cache: {
                  version: "a".repeat(64),
                  confirmedAt: 0,
                  session: {
                    nativeId: "native",
                    cwd: "/workspace",
                    title: "合成会话",
                    firstPrompt: "第一轮",
                    archived: false,
                  },
                  turns: [
                    ...Array.from({ length: 10 }, (_, index) => ({
                      items: [{ kind: "user" as const, text: `早期记录 ${index}` }],
                    })),

                    {
                      items: [
                        { kind: "user", text: "这轮没有工具" },
                        { kind: "assistant", text: "照常有回复" },
                      ],
                    },
                    {
                      items: [
                        { kind: "user", text: "截图", hasImage: true },
                        { kind: "tool", tool: "Read", status: "failed" },
                        { kind: "tool", tool: "Read" },
                        { kind: "assistant", text: "末尾回复" },
                      ],
                    },
                  ],
                },
              },
            },
          },
        };
      case "traceTiming":
        return {
          identity,
          operation,
          value: {
            associationId: target.associationId,
            version: "a".repeat(64),
            entries: [
              { turn: 11, startedAt: "2026-12-29T00:00:00.000Z" },
              { turn: 11, item: 0, recordedAt: "2026-12-29T00:01:00.000Z" },
              { turn: 11, item: 1, durationMs: 53 },
            ],
          },
        };
      case "describe":
        return { identity, operation, value: { revision: 0, commands: [], skills: [] } };
      case "close":
        return { identity, operation, value: { accepted: true } };
      default:
        throw Error("unexpected " + operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  const draft = await screen.findByLabelText("原生消息");
  replaceComposerText(draft, "未发送的草稿");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "轨迹" }), { button: 0 });
  const trace = within(await screen.findByRole("tabpanel", { name: "轨迹" }));
  expect(trace.getByRole("button", { name: "第 11 轮 · 轮次 · 第 11 轮" })).toBeVisible();
  expect(trace.queryByText("早期记录 0")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "加载更早消息" }));
  const events = trace.getAllByRole("button").filter((row) => row.getAttribute("data-slot") === "trace-event-row");
  expect(events.map((row) => row.textContent)).toEqual(
    expect.arrayContaining([
      expect.stringContaining("早期记录 0"),
      expect.stringContaining("这轮没有工具"),
      expect.stringContaining("照常有回复"),
      expect.stringContaining("末尾回复"),
    ]),
  );
  const openEvent = (name: string) => {
    fireEvent.click(trace.getByRole("button", { name }));
    return within(trace.getByRole("complementary", { name: "原生事件详情" }));
  };
  expect(openEvent("第 12 轮 · 轮次 · 第 12 轮").getByText(/轮次开始/)).toBeVisible();
  const picture = openEvent("第 12 轮 · 用户 · 截图");
  expect(picture.getByText(/记录时间/)).toBeVisible();
  expect(picture.getByText("〔图片〕")).toBeVisible();
  const tools = trace.getAllByRole("button", { name: "第 12 轮 · 工具 · Read" });
  fireEvent.click(tools[0]!);
  const detail = within(trace.getByRole("complementary", { name: "原生事件详情" }));
  expect(detail.getByText("失败")).toBeVisible();
  expect(detail.getByText(/原生工具耗时 · 53 ms/)).toBeVisible();
  fireEvent.click(tools[1]!);
  expect(detail.getByText("原生记录未提供更多详情。")).toBeVisible();
  expect(openEvent("第 12 轮 · 模型 · 末尾回复").getByText("末尾回复")).toBeVisible();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0 });
  expect(composerText(await screen.findByLabelText("原生消息"))).toBe("未发送的草稿");
  const chat = within(screen.getByRole("tabpanel", { name: "对话" }));
  expect(chat.queryByText("早期记录 0")).not.toBeInTheDocument();
  expect(
    bridge.nativeSession.mock.calls.some(
      ([value]) => "request" in value && ["command", "enqueue", "start"].includes(value.request.operation),
    ),
  ).toBe(false);
});

it("explains how to restore an archived association and keeps its draft read-only", async () => {
  const { bridge } = makeBridge();
  const onTitle = vi.fn();
  const cachedHistory = {
    ...history,
    cache: {
      version: "a".repeat(64),
      confirmedAt: 0,
      session: { nativeId: "native", cwd: "/workspace", title: "缓存旧标题", firstPrompt: "第一轮", archived: false },
      turns: [],
    },
  };
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    if (input.request.operation === "open")
      return {
        identity,
        operation: "open",
        value: {
          watchId: "viewer",
          leaseMs: 90_000,
          state: { revision: 0, history: cachedHistory, queue: [], pending: [] },
        },
      };
    if (input.request.operation === "watch")
      return {
        identity,
        operation: "watch",
        value: { sequence: 1, gap: true, events: [], activity: { revision: 2, queue: [], pending: [] } },
      };
    if (input.request.operation === "history")
      return {
        identity,
        operation: "history",
        value: {
          ...cachedHistory,
          cache: {
            ...cachedHistory.cache,
            version: "b".repeat(64),
            session: { ...cachedHistory.cache.session, title: "CLI 最新标题" },
          },
        },
      };
    if (input.request.operation === "close") return { identity, operation: "close", value: { accepted: true } };
    throw Error("unexpected operation " + input.request.operation);
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  const { rerender } = render(
    <OpenNativeHistory client={client} target={target} onBack={() => {}} onTitle={onTitle} />,
  );
  const entry = await screen.findByLabelText("原生消息");
  await waitFor(() => expect(entry).toHaveAttribute("contenteditable", "true"));
  expect(await screen.findByRole("heading", { name: "缓存旧标题" })).toBeVisible();
  replaceComposerText(entry, "/model");
  rerender(
    <OpenNativeHistory
      client={client}
      target={target}
      onBack={() => {}}
      onTitle={onTitle}
      managed={{ archived: true, title: "改名回读", onChanged() {}, onRemoved() {} }}
    />,
  );
  expect(screen.getByRole("heading", { name: "改名回读" })).toBeVisible();
  expect(onTitle).toHaveBeenLastCalledWith("改名回读");
  expect(screen.getByText(/此会话已归档.*更多操作恢复/)).toBeVisible();
  expect(entry).toHaveAttribute("contenteditable", "false");
  expect(screen.getByRole("button", { name: "发送原生消息" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("form", { name: "继续原生会话" }));
  expect(composerText(entry)).toBe("/model");
  rerender(
    <OpenNativeHistory
      client={client}
      target={target}
      onBack={() => {}}
      onTitle={onTitle}
      managed={{ archived: false, title: "CLI 反改", onChanged() {}, onRemoved() {} }}
    />,
  );
  expect(screen.getByRole("heading", { name: "CLI 反改" })).toBeVisible();
  expect(onTitle).toHaveBeenLastCalledWith("CLI 反改");
  expect(await screen.findByRole("heading", { name: "CLI 最新标题" }, { timeout: 3000 })).toBeVisible();
  await waitFor(() => expect(onTitle).toHaveBeenLastCalledWith("CLI 最新标题"));
  expect(composerText(entry)).toBe("/model");
  expect(
    bridge.nativeSession.mock.calls.some(([call]) => "request" in call && call.request.operation === "command"),
  ).toBe(false);
});

it.each(["missing", "source-changed"] as const)("keeps the same draft through %s history recovery", async (state) => {
  const { bridge } = makeBridge();
  bridge.nativeSession.mockImplementation(async (call) => {
    if (!("request" in call)) return identity;
    switch (call.request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: {
            watchId: "viewer",
            leaseMs: 90_000,
            state: { revision: 0, history: { ...history, state }, queue: [], pending: [] },
          },
        };
      case "watch":
        return {
          identity,
          operation: "watch",
          value: { sequence: 1, gap: true, events: [], activity: { revision: 0, queue: [], pending: [] } },
        };
      case "history":
        return { identity, operation: "history", value: history };
      case "resolveInput":
        return { identity, operation: "resolveInput", value: parseNativeCommand(call.request.input.text) };
      case "enqueue":
        return {
          identity,
          operation: "enqueue",
          value: { requestId: call.request.input.requestId, state: "queued", associationId: target.associationId },
        };
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected operation " + call.request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  await screen.findByText(state === "source-changed" ? /请核对原来的配置和工作目录/ : /暂时无法核对原生历史/);
  const entry = screen.getByLabelText("原生消息");
  const send = screen.getByRole("button", { name: "发送原生消息" });
  replaceComposerText(entry, "仍在等待原件的草稿");
  expect(send).toBeDisabled();
  fireEvent.submit(screen.getByRole("form", { name: "继续原生会话" }));
  const queued = () =>
    bridge.nativeSession.mock.calls.flatMap(([call]) =>
      "request" in call && call.request.operation === "enqueue" ? [call.request.input] : [],
    );
  expect(queued()).toHaveLength(0);
  await waitFor(() => expect(send).toBeEnabled(), { timeout: 3000 });
  expect(composerText(entry)).toBe("仍在等待原件的草稿");
  fireEvent.click(send);
  await waitFor(() => expect(queued()).toEqual([expect.objectContaining({ input: "仍在等待原件的草稿" })]));
});

it.each(["start", "enqueue"] as const)(
  "keeps text and all images when native %s rejects the second image",
  async (operation) => {
    const { bridge } = makeBridge();
    bridge.nativeSession.mockImplementation(async (call) => {
      if (!("request" in call)) return identity;
      const request = call.request;
      switch (request.operation) {
        case "selectDirectory":
          return {
            identity,
            operation: "selectDirectory",
            value: { directoryId: identity.instanceId, cwd: "/fixture" },
          };
        case "open":
          return {
            identity,
            operation: "open",
            value: { watchId: "viewer", leaseMs: 90_000, state: { revision: 0, history, queue: [], pending: [] } },
          };
        case "uploadImage":
          if (request.input.data === btoa("bad"))
            throw Object.assign(Error("private diagnostic must not appear"), { statusCode: 415 });
          return { identity, operation: "uploadImage", value: { accepted: true } };
        case "start":
          return { identity, operation: "start", value: { requestId: request.input.requestId, state: "active" } };
        case "enqueue":
          return {
            identity,
            operation: "enqueue",
            value: { requestId: request.input.requestId, state: "queued", associationId: target.associationId },
          };
        case "close":
          return { identity, operation: "close", value: { accepted: true } };
        default:
          throw Error("unexpected operation " + request.operation);
      }
    });
    const client = new NativeSessionsClient(bridge);
    await client.connect();
    function First() {
      const [text, setText] = useState("");
      return (
        <NativeStart
          client={client}
          save={() => {}}
          engine="claude"
          cwd="/fixture"
          directory={null}
          filters={null}
          projects={[]}
          text={text}
          setText={setText}
          active
          onBack={() => {}}
          onOpen={() => {}}
        />
      );
    }
    render(operation === "start" ? <First /> : <OpenNativeHistory client={client} target={target} onBack={() => {}} />);
    const entry = await screen.findByLabelText(operation === "start" ? "第一条原生消息" : "原生消息");
    const form = screen.getByRole("form", { name: operation === "start" ? "发送原生首消息" : "继续原生会话" });
    const received = () =>
      bridge.nativeSession.mock.calls.flatMap(([call]) =>
        "request" in call && call.request.operation === operation ? [call.request.input] : [],
      );
    const good = new File(["valid"], "valid.png", { type: "image/png" });
    const bad = new File(["bad"], "broken.png", { type: "image/png" });
    replaceComposerText(entry, "保留的正文");
    fireEvent.drop(form, { dataTransfer: { files: [good, bad] } });
    fireEvent.submit(form);
    expect(await screen.findByText("第 2 张图片已损坏或格式无效，请移除后重新选择。")).toBeVisible();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /只读核对/ })).not.toBeInTheDocument();
    expect(composerText(entry)).toBe("保留的正文");
    expect(screen.getByText("valid.png")).toBeVisible();
    expect(screen.getByText("broken.png")).toBeVisible();
    expect(received()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "前移图片 2" }));
    expect(screen.getByText("第 1 张图片已损坏或格式无效，请移除后重新选择。")).toBeVisible();
    expect(screen.queryByText(/第 2 张图片已损坏/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "移除图片 1" }));
    expect(screen.queryByText(/图片已损坏/)).not.toBeInTheDocument();
    fireEvent.drop(form, { dataTransfer: { files: [new File(["fresh"], "fresh.png", { type: "image/png" })] } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(received()).toEqual([
        expect.objectContaining({ input: "保留的正文", imageIds: [expect.any(String), expect.any(String)] }),
      ]),
    );
  },
);

it("opens only the selected embedded image on demand and ignores a reply after its dialog closes", async () => {
  const { bridge } = makeBridge();
  const version = "b".repeat(64);
  const cache = {
    version,
    confirmedAt: 1,
    session: { nativeId: "native-a", cwd: "/project", title: "已有历史", firstPrompt: "", archived: false },
    turns: [
      { items: [{ kind: "user" as const, text: "旧路径图片", hasImage: true as const }] },
      { items: [{ kind: "user" as const, text: "内嵌图文", hasImage: true as const }] },
    ],
  };
  const second = deferred<NativeSessionBridgeResult>();
  const picture = (image: number): NativeSessionBridgeResult => ({
    identity,
    operation: "historyImage",
    value: {
      associationId: target.associationId,
      version,
      turn: 1,
      item: 0,
      image,
      mimeType: "image/png",
      data: "AAAA",
    },
  });
  bridge.nativeSession.mockImplementation(async (input) => {
    if (!("request" in input)) return identity;
    switch (input.request.operation) {
      case "open":
        return {
          identity,
          operation: "open",
          value: {
            watchId: "viewer",
            leaseMs: 90_000,
            state: { revision: 0, history: { ...history, cache }, queue: [], pending: [] },
          },
        };
      case "historyImages":
        return {
          identity,
          operation: "historyImages",
          value: { associationId: target.associationId, version, entries: [{ turn: 1, item: 0, count: 2 }] },
        };
      case "historyImage":
        return input.request.input.image === 1 ? second.promise : picture(0);
      case "close":
        return { identity, operation: "close", value: { accepted: true } };
      default:
        throw Error("unexpected operation " + input.request.operation);
    }
  });
  const client = new NativeSessionsClient(bridge);
  await client.connect();
  render(<OpenNativeHistory client={client} target={target} onBack={() => {}} />);
  const first = await screen.findByRole("button", { name: "查看图片 1" });
  expect(screen.getAllByRole("button", { name: /查看图片/ })).toHaveLength(2);
  const reads = () =>
    bridge.nativeSession.mock.calls.flatMap(([input]) =>
      "request" in input && input.request.operation === "historyImage" ? [input.request.input] : [],
    );
  expect(reads()).toEqual([]);
  fireEvent.click(first);
  expect(await screen.findByRole("img", { name: "历史图片" })).toHaveAttribute("src", "data:image/png;base64,AAAA");
  fireEvent.click(screen.getByRole("button", { name: "关闭历史图片" }));
  fireEvent.click(screen.getByRole("button", { name: "查看图片 2" }));
  expect(screen.getByRole("dialog", { name: "历史图片" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "关闭历史图片" }));
  await act(async () => second.resolve(picture(1)));
  expect(screen.queryByRole("img", { name: "历史图片" })).toBeNull();
  expect(reads()).toEqual([
    { ...target, version, turn: 1, item: 0, image: 0 },
    { ...target, version, turn: 1, item: 0, image: 1 },
  ]);
});
