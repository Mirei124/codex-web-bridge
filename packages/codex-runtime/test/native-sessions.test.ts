import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { CodexClient, CodexRpcError, type RpcNotification } from "@cwb/codex-client";
import { expect, it } from "vitest";
import { CodexNativeHistory } from "../src/native-history.js";
import { resolveCodexExecutable, StdioCodexTransport } from "../src/stdio-transport.js";

const enabled = process.env.CWB_CODEX_NATIVE_SESSION_PROBE === "1";
const exec = promisify(execFile);
const questions = ["ns01-cli-first", "ns01-app-server-middle", "ns01-cli-last"];
const answers = ["ns01-answer-first", "ns01-answer-middle", "ns01-answer-last"];
const model = "mock-native-session-model";
const nativeInstruction = "NS01 native AGENTS.md fixture marker";
const frame = (value: { type: string }) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`;
const workbenchInstruction = /cwb_internal_|mcp__cwb_|【工作台记忆规则】|Agent 参考背景/;
const runtimeArgs = ["app-server", "--listen", "stdio://"];
type Thread = {
  id: string;
  cwd: string;
  turns: Array<{ status: string; items: unknown[] }>;
};
type OpenThread = {
  thread: Thread;
  model: string;
  modelProvider: string;
  approvalPolicy: string;
  sandbox: { type: string };
};

function startProvider() {
  const requests: Array<{ input?: unknown; model?: string; tools?: Array<{ name?: string }>; instructions?: string }> =
    [];
  const errors: Error[] = [];
  const server = createServer(async (request, response) => {
    if (request.url !== "/v1/responses" || request.method !== "POST" || request.headers.authorization) {
      response.writeHead(404).end();
      return;
    }
    try {
      let raw = "";
      for await (const chunk of request) {
        raw += String(chunk);
        if (raw.length > 2 * 1024 * 1024) throw Error("Unexpected provider input size");
      }
      const body = JSON.parse(raw) as (typeof requests)[number];
      const index = requests.length;
      requests.push(body);
      const id = `fixture-${index + 1}`;
      assert(answers[index], "Unexpected call to the fixture model");
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" }).end(
        [
          { type: "response.created", response: { id } },
          {
            type: "response.output_item.done",
            item: {
              id: `assistant-${index + 1}`,
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: answers[index] }],
            },
          },
          {
            type: "response.completed",
            response: { id, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } },
          },
        ]
          .map(frame)
          .join(""),
      );
    } catch (error) {
      errors.push(error instanceof Error ? error : Error(String(error)));
      if (!response.headersSent) response.writeHead(400);
      response.end();
    }
  });
  return { server, requests, errors };
}

function waitForTurn(client: CodexClient, threadId: string) {
  let release: () => void;
  const done = new Promise<{ turn: { status: string } }>((resolve, reject) => {
    const timer = setTimeout(() => {
      release();
      reject(Error("Native app-server did not complete the probe turn"));
    }, 10_000);
    timer.unref();
    const onNotification = ({ method, params }: RpcNotification) => {
      if (
        method !== "turn/completed" ||
        typeof params !== "object" ||
        !params ||
        Array.isArray(params) ||
        params.threadId !== threadId
      )
        return;
      release();
      resolve(params as { turn: { status: string } });
    };
    release = () => {
      clearTimeout(timer);
      client.off("notification", onNotification);
    };
    client.on("notification", onNotification);
  });
  return { done, release: () => release() };
}

it.skipIf(!enabled)(
  "shares one native Codex thread between CLI and independent stdio app-server processes",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns01-")));
    const { server, requests, errors } = startProvider();
    const processes = new Set<{ client: CodexClient; transport: StdioCodexTransport }>();
    try {
      const executable = await resolveCodexExecutable(process.env.CWB_NS01_CODEX);
      const cwd = join(root, "cwd"),
        home = join(root, "home"),
        codexHome = join(root, "codex"),
        temp = join(root, "tmp");
      await Promise.all([cwd, home, codexHome, temp].map((path) => mkdir(path, { mode: 0o700 })));
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      assert(address && typeof address === "object");
      const origin = `http://127.0.0.1:${address.port}`;
      const env = {
        HOME: home,
        CODEX_HOME: codexHome,
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_DATA_HOME: join(home, ".local", "share"),
        XDG_CACHE_HOME: join(home, ".cache"),
        TMPDIR: temp,
        PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
        OPENAI_BASE_URL: `${origin}/v1`,
        HTTP_PROXY: origin,
        HTTPS_PROXY: origin,
        ALL_PROXY: origin,
        NO_PROXY: "127.0.0.1",
      };
      const configPath = join(codexHome, "config.toml");
      const config = `model = "${model}"
model_provider = "ns01"
check_for_update_on_startup = false
approval_policy = "never"
sandbox_mode = "read-only"
web_search = "disabled"
[analytics]
enabled = false
[feedback]
enabled = false
[features]
daemon_auto_start = false
[model_providers.ns01]
name = "NS01 deterministic loopback only"
base_url = "${origin}/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
`;
      await writeFile(configPath, config, { mode: 0o600 });
      const agentsPath = join(cwd, "AGENTS.md");
      await writeFile(agentsPath, `${nativeInstruction}\n`, { mode: 0o600 });
      const cli = async (...args: string[]) => {
        try {
          const command = exec(executable, args, { env, cwd, timeout: 15000, maxBuffer: 2 * 1024 * 1024 });
          command.child.stdin?.end();
          return (await command).stdout;
        } catch (error) {
          const native = error as { code?: unknown; stderr?: string };
          throw Error(`Isolated native Codex command failed (${native.code}): ${native.stderr?.slice(-1800)}`);
        }
      };
      const version = (await cli("--version")).trim();
      const initial = await cli("exec", "--skip-git-repo-check", "--json", questions[0]!);
      const events = initial
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const threadId = events.find((event) => event.type === "thread.started")?.thread_id as string | undefined;
      assert(threadId && /^[a-f0-9-]+$/.test(threadId), "CLI did not report a native thread ID");
      expect(initial).toContain(answers[0]);

      const open = async () => {
        const transport = new StdioCodexTransport(executable, cwd, runtimeArgs, env);
        const client = new CodexClient({
          url: "stdio://",
          transportFactory: () => transport,
          requestTimeoutMs: 10_000,
          clientInfo: { name: "native_session_probe", version: "1" },
        });
        const process = { client, transport };
        processes.add(process);
        await client.connect();
        return process;
      };
      const close = async (process: Awaited<ReturnType<typeof open>>) => {
        await process.transport.stop();
        processes.delete(process);
      };
      const read = async (client: CodexClient, count: number) => {
        const { thread } = await client.request<{ thread: Thread }>("thread/read", { threadId, includeTurns: true });
        expect(thread.id).toBe(threadId);
        expect(thread.cwd).toBe(cwd);
        expect(thread.turns).toHaveLength(count);
        thread.turns.forEach((turn, index) => {
          expect(turn.status).toBe("completed");
          expect(JSON.stringify(turn.items)).toContain(questions[index]);
          expect(JSON.stringify(turn.items)).toContain(answers[index]);
        });
        return thread;
      };
      const owner = await open();
      const listed = await owner.client.request<{ data: Thread[] }>("thread/list", {
        limit: 20,
        sourceKinds: ["exec", "cli", "appServer"],
      });
      expect(listed.data.map(({ id }) => id)).toEqual([threadId]);
      await read(owner.client, 1);
      const attached = await owner.client.request<OpenThread>("thread/resume", { threadId });
      expect(attached).toMatchObject({
        thread: { id: threadId, cwd },
        model,
        modelProvider: "ns01",
        approvalPolicy: "never",
        sandbox: { type: "readOnly" },
      });

      // Observe whether another process can read/attach while the first holds the native thread.
      // No second writer is started concurrently.
      const observer = await open();
      await read(observer.client, 1);
      let concurrentAttach: { state: "accepted" | "busy"; code?: number } = { state: "accepted" };
      try {
        const overlap = await observer.client.request<OpenThread>("thread/resume", { threadId });
        expect(overlap.thread.id).toBe(threadId);
        expect(overlap.thread.cwd).toBe(cwd);
      } catch (error) {
        if (!(error instanceof CodexRpcError) || !/active writer|busy|locked|in use/i.test(error.message)) throw error;
        concurrentAttach = { state: "busy", code: error.code };
      }
      await close(observer);

      const completion = waitForTurn(owner.client, threadId);
      try {
        await owner.client.request("turn/start", {
          threadId,
          input: [{ type: "text", text: questions[1], text_elements: [] }],
        });
        expect((await completion.done).turn.status).toBe("completed");
      } finally {
        completion.release();
      }
      await read(owner.client, 2);
      await close(owner);

      const resumed = await cli("exec", "resume", "--skip-git-repo-check", "--json", threadId, questions[2]!);
      expect(resumed).toContain(threadId);
      expect(resumed).toContain(answers[2]);
      const final = await open();
      await read(final.client, 3);
      await close(final);
      const history = new CodexNativeHistory({ executable, cwd, home: codexHome, environment: env });
      const listedHistory = await history.list({ cwd, archived: false, limit: 10 });
      expect(listedHistory.entries).toMatchObject([
        { nativeId: threadId, cwd, firstPrompt: questions[0], provider: "ns01" },
      ]);
      const viewed = await history.read(threadId, cwd);
      expect(viewed?.turns.map(({ items }) => items)).toEqual(
        questions.map((question, index) => [
          { kind: "user", text: question },
          { kind: "assistant", text: answers[index] },
        ]),
      );

      expect(errors).toEqual([]);
      expect(requests).toHaveLength(3);
      for (const [index, request] of requests.entries()) {
        expect(request.model).toBe(model);
        const input = JSON.stringify(request.input);
        expect(input).toBeDefined();
        expect(input).not.toMatch(workbenchInstruction);
        expect(request.instructions ?? "").not.toMatch(workbenchInstruction);
        const nativeTools = request.tools?.map(({ name }) => name).filter(Boolean) ?? [];
        expect(nativeTools.some((name) => /^(exec_command|shell_command|shell)$/.test(name!))).toBe(true);
        expect(nativeTools.every((name) => !name!.includes("cwb_internal_"))).toBe(true);
        expect(input).toContain(questions[index]);
        expect(input).toContain(nativeInstruction);
        expect(JSON.stringify(request.tools)).not.toMatch(/cwb_internal_|mcp__cwb_/);
        for (let earlier = 0; earlier < index; earlier++) {
          expect(input).toContain(questions[earlier]);
          expect(input).toContain(answers[earlier]);
        }
      }
      expect(await readFile(configPath, "utf8")).toBe(config);
      expect(await readFile(agentsPath, "utf8")).toBe(`${nativeInstruction}\n`);
      console.info(
        JSON.stringify({
          version,
          provider: "isolated-loopback",
          turns: 3,
          concurrentAttach,
          persistedModel: attached.model,
          nativeProvider: attached.modelProvider,
          approvalPolicy: attached.approvalPolicy,
          sandbox: attached.sandbox.type,
          nativeTools: requests[1]?.tools?.map(({ name }) => name).filter(Boolean),
        }),
      );
    } finally {
      const results = await Promise.allSettled([...processes].map(({ transport }) => transport.stop()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw Error("Could not confirm isolated native process shutdown", { cause: failed.reason });
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
