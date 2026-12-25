import { once } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { readFileSync, statSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import {
  EngineOutcomeUnknown,
  type NativeToolCompletion,
  type NativeTraceObservation,
  type NativeTraceContext,
  type EngineStartRequest,
} from "@cwb/runtime-core";
import { LocalClaudeAdapter, type ClaudePendingRequest, type LocalClaudeOptions } from "../src/local-claude.js";
import { OwnedClaudeProcess } from "../src/owned-process.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { resolve, promise };
}
const request = (id = "e", attempts = 1): EngineStartRequest => ({
  execution: { id, conversationId: "c", agentId: "a", status: "running", attempts, input: "fixture prompt" },
  conversation: { id: "c", agentId: "a", cwd: process.cwd(), promptSnapshot: { text: "frozen prompt", hash: "hash" } },
  emitOutput: vi.fn(),
});
async function setup(mode = "success", overrides: Partial<LocalClaudeOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), "cwb-claude-test-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const sessions = new Map<string, string>(),
    pending: ClaudePendingRequest[] = [],
    turns: string[] = [],
    resolved = vi.fn(async () => {}),
    lifecycle = vi.fn();
  const adapter = new LocalClaudeAdapter({
    executable: fileURLToPath(new URL("./fixtures/claude.mjs", import.meta.url)),
    sessions: {
      load: async (id) => sessions.get(id),
      save: async (id, native) => {
        sessions.set(id, native);
      },
    },
    prepareLaunch: () => ({
      homeDirectory: join(root, "a"),
      environment: {
        PATH: process.env.PATH,
        CWB_FIXTURE_MODE: mode,
        ANTHROPIC_AUTH_TOKEN: "must-not-inherit",
        CLAUDE_CODE_OAUTH_TOKEN: "must-not-inherit",
        SSH_AUTH_SOCK: "/tmp/agent-sock",
      },
      model: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:1",
      authentication: { kind: "api-key", key: "fixture-only-key" },
    }),
    onTurnStarted: async (_id, _session, turn) => {
      turns.push(turn);
    },
    onPendingRequest: async (value) => {
      pending.push(value);
    },
    onRequestResolved: resolved,
    onLifecycleError: lifecycle,
    stopTimeoutMs: 100,
    ...overrides,
  });
  const start = adapter.start.bind(adapter);
  adapter.start = (request) => {
    const run = start(request);
    cleanup.push(() => run.cancel());
    return run;
  };
  return { root, adapter, sessions, pending, turns, resolved, lifecycle };
}
it("commits the session and turn before SDK prompt, retains per-attempt identity and maps real SDK output", async () => {
  const state = await setup();
  const req = request();
  const run = state.adapter.start(req);
  expect(await run.completion).toEqual({ output: "fixture response" });
  expect(req.emitOutput).toHaveBeenCalledWith("fixture response");
  expect(state.sessions.get("c")).toMatch(/^[\da-f-]{36}$/);
  expect(state.turns).toHaveLength(1);
  const previous = state.sessions.get("c");
  expect(await state.adapter.start(request("next")).completion).toEqual({ output: "fixture response" });
  expect(state.sessions.get("c")).toBe(previous);
  expect(new Set(state.turns).size).toBe(2);
});
it("cancels a blocked MCP readiness check without yielding model input or binding a fresh session", async () => {
  const state = await setup("success", {
    prepareLaunch: () => ({
      homeDirectory: join(state.root, "owned"),
      environment: {
        PATH: process.env.PATH,
        CWB_FIXTURE_MODE: "mcp-hang",
        CWB_MCP_SELECTED: "1",
        CWB_MCP_GATE_AUDIT: join(state.root, "gate-audit"),
        CWB_MCP_PROMPT_AUDIT: join(state.root, "prompt-audit"),
      },
      model: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:1",
      authentication: { kind: "api-key", key: "fixture-only-key" },
      mcpServers: { selected: { transport: "stdio", command: process.execPath, args: [], env: {} } },
    }),
  });
  const run = state.adapter.start(request("gate-cancel"));
  await vi.waitFor(async () => expect(await readFile(join(state.root, "gate-audit"), "utf8")).toBe("waiting\n"));
  await run.cancel();
  await expect(run.completion).resolves.toEqual({ cancelled: true });
  expect(state.sessions.size).toBe(0);
  expect(state.turns).toEqual([]);
  await expect(readFile(join(state.root, "prompt-audit"), "utf8")).rejects.toHaveProperty("code", "ENOENT");
});
it("passes MCP credentials through a private file rather than SDK argv and removes it only after confirmed exit", async () => {
  const owner = new OwnedClaudeProcess(100),
    spawn = owner.spawn,
    paths: string[] = [];
  owner.spawn = (options) => {
    expect(JSON.stringify(options.args)).not.toContain("private-mcp-key");
    const index = options.args.lastIndexOf("--mcp-config"),
      path = options.args[index + 1]!;
    paths.push(path);
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
      mcpServers: { selected: { type: "http", headers: { Authorization: "Bearer private-mcp-key" } } },
    });
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    return spawn(options);
  };
  const state = await setup("success", {
    processFactory: () => owner,
    prepareLaunch: () => ({
      homeDirectory: join(state.root, "owned"),
      environment: { PATH: process.env.PATH, CWB_FIXTURE_MODE: "success", CWB_MCP_SELECTED: "1" },
      model: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:1",
      authentication: { kind: "api-key", key: "fixture-only-key" },
      mcpServers: {
        selected: {
          transport: "http",
          url: "http://127.0.0.1:4567/mcp",
          headers: { Authorization: "Bearer private-mcp-key" },
        },
      },
    }),
  });
  await expect(state.adapter.start(request("private-file")).completion).resolves.toEqual({
    output: "fixture response",
  });
  expect(paths).toHaveLength(1);
  await expect(readFile(paths[0]!, "utf8")).rejects.toHaveProperty("code", "ENOENT");
});
it("holds model input until MCP ready and does not pin a fresh failed session before corrected retry", async () => {
  let mode = "mcp-fail";
  const state = await setup("success", {
    prepareLaunch: () => ({
      homeDirectory: join(state.root, "owned"),
      environment: {
        PATH: process.env.PATH,
        CWB_FIXTURE_MODE: mode,
        CWB_MCP_SELECTED: "1",
        CWB_MCP_PROMPT_AUDIT: join(state.root, "prompt-audit"),
      },
      model: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:1",
      authentication: { kind: "api-key", key: "fixture-only-key" },
      mcpServers: { selected: { transport: "stdio", command: process.execPath, args: [], env: {} } },
    }),
  });
  const failed = state.adapter.start(request("failed-preflight"));
  await expect(failed.completion).rejects.toThrow("MCP 未连接");
  expect(state.sessions.size).toBe(0);
  expect(state.turns).toEqual([]);
  await expect(readFile(join(state.root, "prompt-audit"), "utf8")).rejects.toHaveProperty("code", "ENOENT");
  mode = "success";
  await expect(state.adapter.start(request("corrected")).completion).resolves.toEqual({ output: "fixture response" });
  expect(state.sessions.size).toBe(1);
  expect(state.turns).toHaveLength(1);
  expect(await readFile(join(state.root, "prompt-audit"), "utf8")).toBe("user\n");
});
it("requires the selected Skill to appear as an actual native command before any prompt or fresh session binding", async () => {
  let mode = "skill-missing";
  const state = await setup("success", {
    prepareLaunch: () => ({
      homeDirectory: join(state.root, "owned"),
      environment: {
        PATH: process.env.PATH,
        CWB_FIXTURE_MODE: mode,
        CWB_SKILL_COMMAND: "fixture-plugin:fixture-skill",
        CWB_MCP_PROMPT_AUDIT: join(state.root, "prompt-audit"),
      },
      model: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:1",
      authentication: { kind: "api-key", key: "fixture-only-key" },
      skills: [
        {
          name: "fixture-skill",
          path: join(state.root, "skill/SKILL.md"),
          root: join(state.root, "skill"),
          pluginPath: join(state.root, "plugin"),
          pluginName: "fixture-plugin",
        },
      ],
    }),
  });
  await expect(state.adapter.start(request("missing-skill")).completion).rejects.toThrow("Skill 未被原生引擎正确加载");
  expect(state.sessions.size).toBe(0);
  expect(state.turns).toEqual([]);
  await expect(readFile(join(state.root, "prompt-audit"), "utf8")).rejects.toHaveProperty("code", "ENOENT");
  mode = "success";
  await expect(state.adapter.start(request("corrected-skill")).completion).resolves.toEqual({
    output: "fixture response",
  });
  expect(state.sessions.size).toBe(1);
  expect(state.turns).toHaveLength(1);
});
it("waits for durable pending persistence, rejects stale targets and leaves submitted requests disabled until native resolution", async () => {
  const stored = deferred<void>();
  const state = await setup("approval", {
    onPendingRequest: async (value) => {
      state.pending.push(value);
      await stored.promise;
    },
  });
  const run = state.adapter.start(request());
  await vi.waitFor(() => expect(state.pending).toHaveLength(1));
  const target = state.pending[0]!;
  expect(JSON.stringify(target.input)).not.toContain("fixture-only-key");
  await expect(
    state.adapter.respondApproval("e", target.requestId, "accept", { ...target, attempt: 2 }),
  ).rejects.toThrow("no longer pending");
  const answer = state.adapter.respondApproval("e", target.requestId, "decline", target);
  let finished = false;
  void answer.then(() => {
    finished = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 15));
  expect(finished).toBe(false);
  stored.resolve();
  await answer;
  await expect(state.adapter.respondApproval("e", target.requestId, "accept", target)).rejects.toThrow(
    "no longer pending",
  );
  await run.completion;
  expect(state.resolved).toHaveBeenCalledWith("e", target.requestId, { attempt: 1, nativeTurnId: target.nativeTurnId });
});
it("validates all native question selections and sends multi-question answers without changing the original tool input", async () => {
  const state = await setup("questions");
  const run = state.adapter.start(request());
  await vi.waitFor(() => expect(state.pending).toHaveLength(1));
  const target = state.pending[0]!;
  await expect(
    state.adapter.respondUserInput("e", target.requestId, { q0: ["Alpha", "Beta"], q1: ["Gamma"] }, target),
  ).rejects.toThrow();
  await expect(
    state.adapter.respondUserInput("e", target.requestId, { q0: ["Alpha"], q1: [] }, target),
  ).rejects.toThrow();
  await state.adapter.respondUserInput("e", target.requestId, { q0: ["Alpha"], q1: ["Gamma", "Delta"] }, target);
  await run.completion;
});
it("cannot run a prompt after cancellation while launch or session persistence is pending", async () => {
  for (const phase of ["launch", "session"]) {
    const gate = deferred<void>();
    const state = await setup(
      "success",
      phase === "launch"
        ? {
            prepareLaunch: async () => {
              await gate.promise;
              throw new Error("late configuration");
            },
          }
        : {
            sessions: {
              load: async () => undefined,
              save: async () => {
                await gate.promise;
              },
            },
          },
    );
    const run = state.adapter.start(request());
    if (phase === "session") await new Promise((resolve) => setTimeout(resolve, 15));
    await run.cancel();
    expect(await run.completion).toEqual({ cancelled: true });
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(state.turns).toHaveLength(0);
  }
});
it("stops native requests after pending persistence fails and classifies a missing result as unknown without replay", async () => {
  const state = await setup("approval", {
    onPendingRequest: async () => {
      throw new Error("storage write failed");
    },
  });
  await expect(state.adapter.start(request()).completion).rejects.toBeInstanceOf(EngineOutcomeUnknown);
  const lost = await setup("unknown");
  await expect(lost.adapter.start(request()).completion).rejects.toBeInstanceOf(EngineOutcomeUnknown);
  expect(lost.turns).toHaveLength(1);
});
it("does not release completion after a failed close; explicit stop can retry and preserves the terminal result that won", async () => {
  class FailsOnce extends OwnedClaudeProcess {
    calls = 0;
    override async stop() {
      if (this.calls++ === 0) throw new Error("stop not confirmed");
      await super.stop();
    }
  }
  const owner = new FailsOnce(100),
    state = await setup("success", { processFactory: () => owner });
  const run = state.adapter.start(request());
  let settled = false;
  void run.completion.then(() => {
    settled = true;
  });
  await vi.waitFor(() => expect(state.lifecycle).toHaveBeenCalledOnce());
  expect(settled).toBe(false);
  await run.cancel();
  expect(await run.completion).toEqual({ output: "fixture response" });
});
it("confirms interruption by process exit and escalates a real SIGTERM-resistant owned process", async () => {
  const state = await setup("hang"),
    run = state.adapter.start(request());
  await vi.waitFor(() => expect(state.turns).toHaveLength(1));
  await run.cancel();
  expect(await run.completion).toEqual({ cancelled: true });
  const owner = new OwnedClaudeProcess(30),
    controller = new AbortController();
  const child = owner.spawn({
    command: process.execPath,
    args: ["-e", "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"],
    env: {},
    signal: controller.signal,
  });
  await new Promise((resolve) => child.stdout.once("data", resolve));
  await owner.stop();
  expect(child.signalCode).toBe("SIGKILL");
});

it.each(["SIGTERM", 0] as const)(
  "confirms a transient Claude EPERM on %s only when the group disappears",
  async (blockedSignal) => {
    const owner = new OwnedClaudeProcess(500);
    const child = owner.spawn({
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      env: {},
      signal: new AbortController().signal,
    });
    await once(child, "spawn");
    const pid = child.pid!;
    const actual = process.kill.bind(process);
    let refused = false;
    const kill = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
      if (target === -pid && signal === blockedSignal && !refused) {
        refused = true;
        if (blockedSignal === "SIGTERM") actual(pid, "SIGTERM");
        throw Object.assign(Error("transient Claude permission"), { code: "EPERM" });
      }
      return actual(target, signal);
    });
    try {
      await owner.stop();
      expect(refused).toBe(true);
      expect(child.signalCode).toBe("SIGTERM");
      expect(kill.mock.calls.filter(([target, signal]) => target === -pid && signal !== 0)).toEqual([
        [-pid, "SIGTERM"],
      ]);
    } finally {
      kill.mockRestore();
      await owner.stop();
    }
  },
);

it("natural completion also stops a descendant that holds the native stdout pipe", async () => {
  const state = await setup("background");
  const result = await state.adapter.start(request()).completion;
  const child = Number(result.output?.match(/child:(\d+)/)?.[1]);
  expect(child).toBeGreaterThan(0);
  expect(() => process.kill(child, 0)).toThrow();
});

it("reports only this attempt's correlated tool results, including errors, before terminal completion", async () => {
  const completions: NativeToolCompletion[] = [],
    traces: NativeTraceObservation[] = [],
    contexts: NativeTraceContext[] = [],
    f = await setup("tool-events", {
      onTrace: (value) => traces.push(value),
      onTraceContext: (value) => {
        contexts.push(value);
        throw Error("Optional trace observer unavailable");
      },
      onToolCompleted: (completion) => {
        completions.push(completion);
      },
    }),
    run = f.adapter.start(request());
  await vi.waitFor(() => expect(completions).toHaveLength(2));
  expect(contexts).toEqual([
    {
      executionId: "e",
      attempt: 1,
      nativeThreadId: f.sessions.get("c"),
      nativeTurnId: f.turns[0],
      tools: [
        { name: "Bash", source: "claude-init" },
        { name: "AskUserQuestion", source: "claude-init" },
      ],
      limited: false,
    },
  ]);
  expect(completions).toEqual([
    expect.objectContaining({ executionId: "e", attempt: 1, toolId: "tool-1", toolKind: "tool", outcome: "failed" }),
    expect.objectContaining({ toolId: "tool-2", outcome: "completed" }),
  ]);
  expect(completions[0].nativeThreadId).toBe(f.sessions.get("c"));
  expect(completions[0].nativeTurnId).toBe(f.turns[0]);
  expect(JSON.stringify(completions)).not.toContain("private-tool-body");
  expect(traces.filter((value) => value.kind === "reasoning")).toEqual([
    expect.objectContaining({ text: "public thought" }),
  ]);
  expect(JSON.stringify(traces)).not.toContain("private-signature");
  expect(traces.find((value) => value.itemId === "tool-1" && value.state === "failed")).toMatchObject({
    output: "private-tool-body",
    timing: { source: "observed" },
  });
  await run.cancel();
  await run.completion;
  expect(completions).toHaveLength(2);
});
it("sends an explicit empty tool catalog and no session persistence only for the isolated title purpose", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-claude-title-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const log = join(root, "args.json");
  const state = await setup("success", {
    purpose: "title",
    prepareLaunch: () => ({
      homeDirectory: join(root, "home"),
      environment: { PATH: process.env.PATH, CWB_FIXTURE_MODE: "success", CWB_TITLE_ARGS_AUDIT: log },
      model: "claude-sonnet-4-6",
      baseUrl: "http://127.0.0.1:1",
      authentication: { kind: "api-key", key: "fixture-only-key" },
      mcpServers: {},
      skills: [],
    }),
  });
  await state.adapter.start(request()).completion;
  const args = JSON.parse(await readFile(log, "utf8")) as string[];
  expect(args).toContain("--tools=");
  expect(args).toContain("--no-session-persistence");
  expect(state.sessions.size).toBe(0);
  expect(state.pending).toHaveLength(0);
});

it("emits text and base64 image content through the live SDK prompt stream", async () => {
  const state = await setup("image", {
    prepareImages: async () => [{ mimeType: "image/png", data: "aGVsbG8=" }],
  });
  const original = request("with-image");
  const run = state.adapter.start({
    ...original,
    execution: { ...original.execution, images: [{ kind: "workspace", path: "file.png" }] },
  });
  expect(await run.completion).toEqual({ output: "fixture response" });
});
