import {
  EngineOutcomeUnknown,
  NativeActionRejected,
  type NativeMcpServer,
  type NativeToolCompletion,
  type NativeTraceObservation,
  type NativeTraceContext,
  type NativeSkill,
} from "@cwb/runtime-core";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodexClient } from "@cwb/codex-client";
import { Runtime } from "@cwb/runtime-core";
import { LocalCodexAdapter, StdioCodexTransport, resolveCodexExecutable } from "../src/index.js";
import { isMcpToolApproval } from "../src/local-codex.js";
import type { CodexPendingRequest } from "../src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/app-server.mjs", import.meta.url));
const transports: StdioCodexTransport[] = [];
const directories: string[] = [];
const submitted: Array<{ runtime: Runtime; id: string }> = [];
afterEach(async () => {
  for (const { runtime, id } of submitted.splice(0)) {
    if (runtime.getExecution(id).status === "queued") await runtime.cancel(id);
  }
  while (transports.length) await Promise.all(transports.splice(0).map((transport) => transport.stop()));
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function setup(
  mode = "complete",
  save?: () => Promise<void>,
  promptSnapshot?: { text: string; hash: string },
  mcpServers?: Record<string, NativeMcpServer>,
  skills?: readonly NativeSkill[],
  chatgpt = false,
) {
  const cwd = await mkdtemp(join(tmpdir(), "cwb-runtime-fixture-"));
  directories.push(cwd);
  const sessions = new Map<string, string>();
  const pending: CodexPendingRequest[] = [];
  const saved: string[] = [];
  const resolved: Array<string | number> = [];
  const authenticationRequired: string[] = [];
  const toolCompletions: NativeToolCompletion[] = [];
  const traces: NativeTraceObservation[] = [];
  const contexts: NativeTraceContext[] = [];
  const adapter = new LocalCodexAdapter({
    executable: process.execPath,
    ...(mode.startsWith("image-")
      ? {
          prepareImages: async () => [{ mimeType: "image/png" as const, data: "aGVsbG8=" }],
        }
      : {}),
    ...(mcpServers || skills || chatgpt || mode.startsWith("image-")
      ? {
          prepareLaunch: () => ({
            environment: {},
            model: "fixture",
            reasoningEffort: "low",
            mcpServers,
            skills,
            ...(chatgpt
              ? {
                  chatgptAuth: {
                    accessToken: "external-fake-token",
                    accountId: "qa-account",
                    planType: "plus",
                    expiresAt: Date.now() + 3600000,
                  },
                }
              : {}),
          }),
          onReasoningEffortResolved: async () => {},
        }
      : {}),
    sessions: {
      load: async (id) => sessions.get(id),
      save: async (id, native) => {
        await save?.();
        sessions.set(id, native);
        saved.push(native);
      },
    },
    onTrace: (value) => traces.push(value),
    onTraceContext: (value) => {
      contexts.push(value);
    },
    onToolCompleted: (completion) => {
      toolCompletions.push(completion);
    },
    onAuthenticationRequired: (id) => {
      authenticationRequired.push(id);
    },
    onPendingRequest: async (request) => {
      pending.push(request);
    },
    onRequestResolved: async (_executionId, requestId) => {
      resolved.push(requestId);
    },
    requestTimeoutMs: 500,
    interruptTimeoutMs: 250,
    transportFactory: (directory) => {
      const transport = new StdioCodexTransport(process.execPath, directory, [fixture, mode]);
      transports.push(transport);
      return transport;
    },
  });
  const output: string[] = [];
  const runtime = new Runtime({
    authorize: () => {},
    onEvent: (event) => {
      if (event.type === "execution.output") output.push(event.text);
    },
  });
  runtime.registerEngine(adapter);
  runtime.createAgent({ id: "a", engine: "codex" });
  runtime.createConversation({ id: "c", agentId: "a", cwd, ...(promptSnapshot ? { promptSnapshot } : {}) });
  const submit = (id: string, conversationId = "c") => {
    submitted.push({ runtime, id });
    return runtime.submit({ id, conversationId, input: "fixture" });
  };
  return {
    adapter,
    runtime,
    submit,
    pending,
    authenticationRequired,
    toolCompletions,
    traces,
    contexts,
    saved,
    output,
    resolved,
    cwd,
    setMode: (value: string) => {
      mode = value;
    },
  };
}

describe("local Codex subprocess adapter (controlled fixture, no model)", () => {
  it("logs in with external tokens before any turn without persisting credentials", async () => {
    const { runtime, submit, output } = await setup("auth-complete", undefined, undefined, undefined, undefined, true);
    submit("external");
    await vi.waitFor(() => expect(runtime.getExecution("external").status).toBe("completed"));
    expect(output.join("")).toBe("external-authenticated");
  });
  it("stops on the first host refresh request, marks authentication invalid and preserves unknown without retrying", async () => {
    const { adapter, runtime, submit, authenticationRequired, cwd } = await setup(
      "auth-refresh",
      undefined,
      undefined,
      undefined,
      undefined,
      true,
    );
    const failures: unknown[] = [],
      start = adapter.start.bind(adapter);
    vi.spyOn(adapter, "start").mockImplementation((request) => {
      const handle = start(request);
      void handle.completion.catch((error) => {
        failures.push(error);
      });
      return handle;
    });
    submit("expired");
    await vi.waitFor(() => expect(failures[0]).toBeInstanceOf(EngineOutcomeUnknown));
    expect(runtime.getExecution("expired").status).toBe("failed"); // The service owns durable unknown projection.

    expect(authenticationRequired).toEqual(["expired"]);
    expect(runtime.getExecution("expired").attempts).toBe(1);
    expect(runtime.getExecution("expired").error).toContain("重新导入");
    expect(await readFile(join(cwd, "auth-turn-count"), "utf8")).toBe("1");
    await expect(readFile(join(cwd, "refresh-rejected"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("checks the exact plugin-qualified Skill path before binding a fresh session and allows correction after native load failure", async () => {
    const pluginPath = await mkdtemp(join(tmpdir(), "cwb-codex-skill-container-"));
    directories.push(pluginPath);
    const root = join(pluginPath, "skills"),
      path = join(root, "fixture-skill/SKILL.md");
    await mkdir(join(root, "fixture-skill"), { recursive: true });
    await mkdir(join(pluginPath, ".claude-plugin"));
    await writeFile(
      join(pluginPath, ".claude-plugin/plugin.json"),
      JSON.stringify({ name: "fixture-plugin", version: "1.0.0" }),
    );
    await writeFile(path, "fixture");
    const state = await setup("skill-missing", undefined, undefined, undefined, [
      { name: "fixture-skill", root, path, pluginPath, pluginName: "fixture-plugin" },
    ]);
    state.submit("missing-skill");
    await vi.waitFor(() => expect(state.runtime.getExecution("missing-skill").status).toBe("failed"));
    expect(state.saved).toEqual([]);
    expect(state.output).toEqual([]);
    state.setMode("skill-ready");
    state.submit("corrected-skill");
    await vi.waitFor(() => expect(state.runtime.getExecution("corrected-skill").status).toBe("completed"));
    expect(state.saved).toEqual(["native-thread"]);
  });
  it("cancels a blocked MCP preflight without waiting for or submitting a model turn", async () => {
    const state = await setup("mcp-hang", undefined, undefined, {
      selected: { transport: "stdio", command: process.execPath, args: [], env: {} },
    });
    state.submit("preflight-cancel");
    await vi.waitFor(async () => expect(await readFile(join(state.cwd, "mcp-waiting"), "utf8")).toBe("waiting"));
    await state.runtime.cancel("preflight-cancel");
    expect(state.runtime.getExecution("preflight-cancel").status).toBe("cancelled");
    expect(state.saved).toEqual([]);
    expect(state.output).toEqual([]);
  });
  it("disables inherited MCP before connection, accepts empty connected catalogs and does not bind a fresh failed thread", async () => {
    const state = await setup("mcp-fail", undefined, undefined, {
      selected: { transport: "stdio", command: process.execPath, args: [], env: {} },
    });
    state.submit("failed-preflight");
    await vi.waitFor(() => expect(state.runtime.getExecution("failed-preflight").status).toBe("failed"));
    expect(state.saved).toEqual([]);
    expect(state.output).toEqual([]);
    state.setMode("mcp-ready");
    state.submit("corrected");
    await vi.waitFor(() => expect(state.runtime.getExecution("corrected").status).toBe("completed"));
    expect(state.saved).toEqual(["native-thread"]);
    expect(state.output).toEqual(["hello"]);
  });
  it("reports only successful native MCP tool names for the registered attempt", async () => {
    const f = await setup("mcp-catalog", undefined, undefined, {
      selected: { transport: "stdio", command: process.execPath, args: [], env: {} },
    });
    f.submit("catalog");
    await vi.waitFor(() => expect(f.runtime.getExecution("catalog").status).toBe("completed"));
    expect(f.contexts).toEqual([
      expect.objectContaining({
        executionId: "catalog",
        attempt: 1,
        nativeThreadId: "native-thread",
        tools: [{ name: "public_read", source: "codex-mcp", server: "selected" }],
        limited: true,
      }),
    ]);
    expect(JSON.stringify(f.contexts)).not.toMatch(/PRIVATE_SCHEMA_CANARY|bad name/);
  });
  it("reuses the shared client for handshake, native session binding, output and completion", async () => {
    const { runtime, submit, saved, output } = await setup();
    submit("first");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    expect(saved).toEqual(["native-thread"]);
    expect(output).toEqual(["hello"]);
    expect(output).toEqual(["hello"]);
    submit("next");
    await vi.waitFor(() => expect(runtime.getExecution("next").status).toBe("completed"));
    expect(saved).toEqual(["native-thread", "native-thread"]);
  });

  it("keeps the native thread and explicit turn cwd until a separate conversation starts in another directory", async () => {
    const { runtime, submit, saved, cwd } = await setup("directory");
    submit("first");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    const firstThread = saved[0];
    expect(firstThread).toEqual(expect.any(String));
    const nextDirectory = await mkdtemp(join(tmpdir(), "cwb-directory-next-"));
    directories.push(nextDirectory);
    expect(() => runtime.changeDirectory("c", nextDirectory)).toThrow("会话工作目录已固定");
    submit("second");
    await vi.waitFor(() => expect(runtime.getExecution("second").status).toBe("completed"));
    expect(JSON.parse(runtime.getExecution("second").output!)).toEqual({
      threadId: firstThread,
      cwd,
    });
    expect(saved).toEqual([firstThread, firstThread]);

    runtime.createConversation({ id: "other", agentId: "a", cwd: nextDirectory });
    submit("third", "other");
    await vi.waitFor(() => expect(runtime.getExecution("third").status).toBe("completed"));
    const newThread = saved[2];
    expect(newThread).toEqual(expect.any(String));
    expect(newThread).not.toBe(firstThread);
    expect(JSON.parse(runtime.getExecution("third").output!)).toEqual({
      threadId: newThread,
      cwd: nextDirectory,
    });
  });

  it("steers only the exact active attempt/turn and preserves the original input", async () => {
    const { adapter, runtime, submit, output } = await setup("steer");
    submit("first");
    await vi.waitFor(() => expect(output).toEqual(["hello"]));
    await expect(adapter.steerExecution("first", 2, "native-turn", "wrong")).rejects.toBeInstanceOf(
      NativeActionRejected,
    );
    await expect(adapter.steerExecution("first", 1, "other-turn", "wrong")).rejects.toBeInstanceOf(
      NativeActionRejected,
    );
    await adapter.steerExecution("first", 1, "native-turn", "append");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    expect(runtime.getExecution("first").input).toBe("fixture");
    expect(runtime.getExecution("first").output).toBe("helloappend");
    await expect(adapter.steerExecution("first", 1, "native-turn", "late")).rejects.toBeInstanceOf(
      NativeActionRejected,
    );
  });
  it.each(["steer-reject", "steer-timeout"])("does not fail the parent turn after %s", async (mode) => {
    const { adapter, runtime, submit, output } = await setup(mode);
    submit("first");
    await vi.waitFor(() => expect(output).toEqual(["hello"]));
    const attempt = adapter.steerExecution("first", 1, "native-turn", "append");
    if (mode === "steer-reject") await expect(attempt).rejects.toBeInstanceOf(NativeActionRejected);
    else await expect(attempt).rejects.toThrow("timed out");
    expect(runtime.getExecution("first").status).toBe("running");
    await runtime.cancel("first");
  });

  it("passes frozen developer instructions on both start and resume without replacing base instructions", async () => {
    const { runtime, submit } = await setup("configuration", undefined, { text: "frozen prompt", hash: "hash" });
    submit("first");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    submit("second");
    await vi.waitFor(() => expect(runtime.getExecution("second").status).toBe("completed"));
    for (const id of ["first", "second"])
      expect(JSON.parse(runtime.getExecution(id).output!)).toEqual({
        developerInstructions: "frozen prompt",
        hasBaseOverride: false,
      });
  });
  it("handles completion and output arriving before the turn/start response", async () => {
    const { runtime, submit, output } = await setup("early-complete");
    submit("first");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    expect(output).toEqual(["early"]);
  });

  it("preserves a final-only assistant message without requiring delta notifications", async () => {
    const { runtime, submit, output } = await setup("final-only");
    submit("first");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    expect(output).toEqual(["final answer"]);
    expect(runtime.getExecution("first").output).toBe("final answer");
  });

  it("invalidates persisted pending requests after interruption", async () => {
    const { runtime, submit, pending, resolved } = await setup("approval");
    submit("first");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    await runtime.cancel("first");
    expect(resolved).toContain(77);
    expect(runtime.getExecution("first").status).toBe("cancelled");
  });

  it("does not submit a turn before native session mapping has been saved", async () => {
    let release!: () => void;
    const persisted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { runtime, submit, output, saved } = await setup("complete", () => persisted);
    submit("first");
    await vi.waitFor(() => expect(transports[0]?.readyState).toBe(1));
    expect(saved).toEqual([]);
    expect(output).toEqual([]);
    release();
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
  });

  it("forwards pending approval and resumes only after an explicit response", async () => {
    const { adapter, runtime, submit, pending, resolved } = await setup("approval");
    submit("first");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    expect(runtime.getExecution("first").status).toBe("running");
    await expect(
      adapter.respondApproval("first", pending[0].requestId, "decline", { attempt: 2, nativeTurnId: "native-turn" }),
    ).rejects.toThrow("target");
    await adapter.respondApproval("first", pending[0].requestId, "decline", {
      attempt: 1,
      nativeTurnId: "native-turn",
    });
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
    await expect(
      adapter.respondApproval("first", 77, "accept", { attempt: 1, nativeTurnId: "native-turn" }),
    ).rejects.toThrow("not active");
    expect(resolved).toContain(77);
  });

  it("supports only empty native tool approval forms", () => {
    const params = {
      mode: "form",
      serverName: "cwb_internal_browser",
      _meta: { codex_approval_kind: "mcp_tool_call" },
      requestedSchema: { type: "object", properties: {} },
    };
    expect(isMcpToolApproval(params)).toBe(true);
    for (const patch of [
      { mode: "url" },
      { _meta: {} },
      { serverName: "" },
      { requestedSchema: { type: "object", properties: { answer: { type: "string" } } } },
      { requestedSchema: { type: "object", properties: {}, required: [] } },
    ])
      expect(isMcpToolApproval({ ...params, ...patch })).toBe(false);
  });

  it("waits for explicit user approval and sends a single-use MCP response without persistence", async () => {
    const { adapter, runtime, submit, pending } = await setup("elicitation-approval");
    submit("first");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    expect(runtime.getExecution("first").status).toBe("running");
    await expect(
      adapter.respondApproval("first", 77, "acceptForSession", { attempt: 1, nativeTurnId: "native-turn" }),
    ).rejects.toThrow("single-use");
    await adapter.respondApproval("first", 77, "accept", { attempt: 1, nativeTurnId: "native-turn" });
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
  });

  it("forwards structured user input through the shared client", async () => {
    const { adapter, runtime, submit, pending } = await setup("input");
    submit("first");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    await adapter.respondUserInput("first", 77, { question: ["answer"] }, { attempt: 1, nativeTurnId: "native-turn" });
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("completed"));
  });

  it("waits for the matching interrupted event rather than the interrupt RPC acknowledgement", async () => {
    const { runtime, submit, output } = await setup("wait");
    submit("first");
    submit("next");
    await vi.waitFor(() => expect(output).toHaveLength(1));
    const stop = runtime.cancel("first");
    expect(runtime.getExecution("first").status).toBe("running");
    expect(runtime.getExecution("next").status).toBe("queued");
    await stop;
    expect(runtime.getExecution("first").status).toBe("cancelled");
  });

  it("propagates unconfirmed interruption and keeps the Agent slot occupied", async () => {
    const { runtime, submit, output } = await setup("no-interrupt-confirm");
    submit("first");
    submit("next");
    await vi.waitFor(() => expect(output).toHaveLength(1));
    await expect(runtime.cancel("first")).rejects.toThrow("not confirmed");
    expect(runtime.getExecution("first").status).toBe("running");
    expect(runtime.getExecution("next").status).toBe("queued");
  });

  it("stops an owned process when initialization fails, without retrying an unknown failure", async () => {
    const { runtime, submit } = await setup("no-init");
    submit("first");
    await vi.waitFor(() => expect(runtime.getExecution("first").status).toBe("failed"));
    expect(runtime.getExecution("first").attempts).toBe(1);
    expect(transports[0].readyState).toBe(3);
  });
});

describe.skipIf(process.env.CWB_CODEX_STDIO_SMOKE !== "1")("installed Codex stdio smoke (no model turn)", () => {
  it("initializes and lists threads with the production transport", async () => {
    const executable = await resolveCodexExecutable();
    const cwd = await mkdtemp(join(tmpdir(), "cwb-stdio-smoke-"));
    directories.push(cwd);
    const transport = new StdioCodexTransport(executable, cwd);
    transports.push(transport);
    const client = new CodexClient({ url: "stdio://", transportFactory: () => transport });
    try {
      await client.connect();
      const result = await client.listThreads({ limit: 1 });
      expect(Array.isArray(result.data)).toBe(true);
    } finally {
      client.close();
      await transport.stop();
    }
  }, 20_000);
});

describe.skipIf(process.env.CWB_CODEX_MODEL_SMOKE !== "1")("installed Codex model smoke (explicit opt-in)", () => {
  it("executes one real turn in a temporary empty directory without requesting tools", async () => {
    const executable = await resolveCodexExecutable();
    const cwd = await mkdtemp(join(tmpdir(), "cwb-model-smoke-"));
    directories.push(cwd);
    let nativeThreadId: string | undefined;
    const adapter = new LocalCodexAdapter({
      executable,
      sessions: {
        load: async () => nativeThreadId,
        save: async (_id, native) => {
          await writeFile(join(cwd, "native-session.json"), JSON.stringify({ nativeThreadId: native }), {
            mode: 0o600,
          });
          nativeThreadId = native;
        },
      },
      onPendingRequest: async () => {
        throw new Error("Unexpected approval in no-tools smoke; stopping without approval");
      },
      transportFactory: (directory) => {
        const transport = new StdioCodexTransport(executable, directory);
        transports.push(transport);
        return transport;
      },
    });
    const handle = adapter.start({
      execution: {
        id: "model-smoke",
        conversationId: "smoke",
        agentId: "smoke-agent",
        input: "Respond with exactly CWB_RUNTIME_OK. Do not call tools, browse, read files, or execute commands.",
        status: "running",
        attempts: 1,
      },
      conversation: { id: "smoke", agentId: "smoke-agent", cwd },
      emitOutput: () => {},
    });
    // Cleanup is owned by afterEach even on authentication, network or timeout failure.
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        handle.completion,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Real Codex model smoke exceeded 45 seconds")), 45_000);
        }),
      ]);
      expect(result.cancelled).not.toBe(true);
      expect(result.output?.trim()).toBe("CWB_RUNTIME_OK");
    } finally {
      if (timer) clearTimeout(timer);
    }
  }, 55_000);
});

it("confirms a transient permission error when the adapter finishes a native turn", async () => {
  const { runtime, submit } = await setup();
  const actual = process.kill.bind(process);
  let attempts = 0;
  const kill = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    const childPid = transports.at(-1)?.child.pid;
    if (childPid && pid === -childPid && signal === "SIGTERM" && ++attempts === 1) {
      actual(childPid, "SIGTERM");
      throw Object.assign(Error("transient adapter permission"), { code: "EPERM" });
    }
    return actual(pid, signal);
  });
  try {
    submit("transient-permission");
    await vi.waitFor(() => expect(runtime.getExecution("transient-permission").status).toBe("completed"));
    expect(attempts).toBe(1);
  } finally {
    kill.mockRestore();
  }
});

it("reports only matching completed tool items, including failures, while a turn is still running", async () => {
  const f = await setup("tool-events");
  f.submit("tool-execution");
  await vi.waitFor(() => expect(f.toolCompletions).toHaveLength(2));
  expect(f.runtime.getExecution("tool-execution").status).toBe("running");
  expect(f.toolCompletions).toEqual([
    expect.objectContaining({
      executionId: "tool-execution",
      attempt: 1,
      nativeThreadId: "native-thread",
      nativeTurnId: "native-turn",
      toolId: "tool-1",
      toolKind: "command",
      outcome: "failed",
    }),
    expect.objectContaining({ toolId: "tool-2", toolKind: "mcp", outcome: "completed" }),
  ]);
  expect(JSON.stringify(f.toolCompletions)).not.toContain("private-tool-body");
  expect(f.traces).toEqual([
    expect.objectContaining({ kind: "reasoning", text: "public thought" }),
    expect.objectContaining({
      toolKind: "command",
      input: "private-tool-body",
      output: "private-tool-body",
      state: "failed",
    }),
    expect.objectContaining({ toolKind: "mcp", state: "completed" }),
  ]);
  expect(f.traces[1]?.timing).toBeUndefined();
  await f.runtime.cancel("tool-execution");
  expect(f.toolCompletions).toHaveLength(2);
});
it.each(["title", "title-future", "title-bad-config", "title-unavailable-config", "title-bad-thread", "title-tool"])(
  "uses private ephemeral read-only title protocol and rejects isolation downgrades (%s)",
  async (mode) => {
    const cwd = await mkdtemp(join(tmpdir(), "cwb-title-protocol-"));
    directories.push(cwd);
    const log = join(cwd, "audit.jsonl"),
      save = vi.fn(async () => {});
    const adapter = new LocalCodexAdapter({
      purpose: "title",
      executable: process.execPath,
      prepareLaunch: () => ({ environment: {}, model: "fixture", reasoningEffort: "low" }),
      sessions: { load: async () => undefined, save },
      onReasoningEffortResolved: async () => {},
      onPendingRequest: async () => {
        throw Error("Title has no interactions");
      },
      transportFactory: () => {
        const transport = new StdioCodexTransport(process.execPath, cwd, [fixture, mode], {
          ...process.env,
          CWB_TITLE_AUDIT: log,
        });
        transports.push(transport);
        return transport;
      },
    });
    const run = adapter.start({
      conversation: { id: "ephemeral", agentId: "a", cwd, promptSnapshot: { hash: "title", text: "short title" } },
      execution: {
        id: "auxiliary",
        conversationId: "ephemeral",
        agentId: "a",
        input: "quoted conversation",
        attempts: 1,
        status: "running",
      },
      emitOutput: () => {},
    });
    const allowed = mode === "title" || mode === "title-future";
    if (allowed) await run.completion;
    else await expect(run.completion).rejects.toThrow(/隔离|辅助任务/);
    const records = (await readFile(log, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(save).not.toHaveBeenCalled();
    expect(records.find((value) => value.method === "initialize").params.clientInfo.name).toBe("cwb-title");
    if (allowed || mode === "title-tool") {
      expect(records.find((value) => value.method === "thread/start").params).toMatchObject({
        ephemeral: true,
        sandbox: "read-only",
        approvalPolicy: "never",
      });
      expect(records.filter((value) => value.method === "turn/start")).toHaveLength(1);
    } else {
      expect(records.some((value) => value.method === "turn/start")).toBe(false);
      if (mode === "title-bad-config" || mode === "title-unavailable-config")
        expect(records.some((value) => value.method === "thread/start")).toBe(false);
    }
  },
);

it("sends an inline user image through Codex JSON-RPC and holds explicit text-only models before turn/start", async () => {
  const accepting = await setup("image-accept"),
    denying = await setup("image-deny");
  for (const [fixture, id] of [
    [accepting, "accepted-image"],
    [denying, "denied-image"],
  ] as const) {
    fixture.runtime.submit({ id, conversationId: "c", input: "", images: [{ kind: "workspace", path: "a.png" }] });
  }
  await vi.waitFor(() => expect(accepting.runtime.getExecution("accepted-image").status).toBe("completed"));
  expect(JSON.parse(await readFile(join(accepting.cwd, "image-input.json"), "utf8"))).toEqual([
    { type: "image", url: "data:image/png;base64,aGVsbG8=" },
  ]);
  await vi.waitFor(() =>
    expect(denying.runtime.getExecution("denied-image")).toMatchObject({
      status: "configuration-blocked",
      attempts: 0,
      configurationConflict: "unsupported-images",
      images: [{ kind: "workspace", path: "a.png" }],
    }),
  );
  await expect(readFile(join(denying.cwd, "image-input.json"))).rejects.toMatchObject({ code: "ENOENT" });
});
