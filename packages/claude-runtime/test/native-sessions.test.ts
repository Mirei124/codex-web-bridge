import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  SDKMessage,
  SDKResultSuccess,
  SDKSessionInfo,
  SDKSystemMessage,
  SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { expect, it } from "vitest";
import { resolveClaudeExecutable } from "../src/executable.js";
import { OwnedClaudeProcess } from "../src/owned-process.js";

const enabled = process.env.CWB_CLAUDE_NATIVE_SESSION_PROBE === "1";
const prompts = ["ns02-cli-first", "ns02-sdk-middle", "ns02-cli-last"];
const answers = ["ns02-answer-first", "ns02-answer-middle", "ns02-answer-last"];
const model = "claude-sonnet-4-6";
const userInstruction = "NS02 isolated user CLAUDE.md";
const projectInstruction = "NS02 isolated project CLAUDE.md";
const key = "synthetic-ns02-api-key";
const worker = fileURLToPath(new URL("./fixtures/native-session-worker.mjs", import.meta.url));
const workbenchInstruction = /cwb_internal_|mcp__cwb_|【工作台记忆规则】|Agent 参考背景/;

function gate() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => (release = resolve));
  return { ready, release };
}

function provider() {
  const accepted: Array<{ model?: string; system?: unknown; messages?: unknown; tools?: Array<{ name: string }> }> = [];
  const rejected: string[] = [];
  const middleReceived = gate(),
    finishMiddle = gate();
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || !request.url?.startsWith("/v1/messages")) {
      response.writeHead(404).end("{}");
      return;
    }
    if (request.headers["x-api-key"] !== key || request.headers.authorization) {
      rejected.push("missing or incorrect synthetic credential");
      response
        .writeHead(401, { "content-type": "application/json" })
        .end(
          '{"type":"error","error":{"type":"authentication_error","message":"Isolated fixture credentials required"}}',
        );
      return;
    }
    if (request.url.includes("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":5}');
      return;
    }
    let raw = "";
    for await (const part of request) {
      raw += String(part);
      if (raw.length > 2 * 1024 * 1024) {
        response.writeHead(413).end("{}");
        return;
      }
    }
    const index = accepted.length;
    try {
      accepted.push(JSON.parse(raw));
    } catch {
      response.writeHead(400).end("{}");
      return;
    }
    const text = answers[index];
    if (!text) {
      response.writeHead(400).end("{}");
      return;
    }
    if (index === 1) {
      middleReceived.release();
      await finishMiddle.ready;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const emit = (type: string, value: object) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
    emit("message_start", {
      message: {
        id: `msg_ns02_${index}`,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 0 },
      },
    });
    emit("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    emit("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
    emit("content_block_stop", { index: 0 });
    emit("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    emit("message_stop", {});
    response.end();
  });
  return { server, accepted, rejected, middleReceived, finishMiddle };
}

function removeAmbientCredentials(origin: string, home: string, configDirectory: string, temp: string) {
  return {
    HOME: home,
    CLAUDE_CONFIG_DIR: configDirectory,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_RUNTIME_DIR: temp,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(temp, "no-user-bus")}`,
    TMPDIR: temp,
    PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
    ANTHROPIC_BASE_URL: origin,
    HTTP_PROXY: origin,
    HTTPS_PROXY: origin,
    ALL_PROXY: origin,
    NO_PROXY: "127.0.0.1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_TELEMETRY: "1",
  };
}
function messages(stdout: string): SDKMessage[] {
  return stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
function result(stdout: string) {
  const events = messages(stdout);
  return {
    init: events.find((event): event is SDKSystemMessage => event.type === "system" && event.subtype === "init"),
    complete: events.find((event): event is SDKResultSuccess => event.type === "result" && event.subtype === "success"),
  };
}

it.skipIf(!enabled)(
  "resumes one isolated native Claude thread through CLI, SDK and CLI again",
  async () => {
    // The no-credential probe must never consult an ambient macOS Keychain.
    if (process.platform !== "linux") throw Error("Run the isolated credential and native-session probe on Linux.");
    const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns02-")));
    const { server, accepted, rejected, middleReceived, finishMiddle } = provider();
    const processes = new Set<OwnedClaudeProcess>();
    try {
      const executable = await resolveClaudeExecutable(process.env.CWB_CLAUDE_EXECUTABLE);
      const cwd = join(root, "cwd"),
        home = join(root, "home"),
        configDirectory = join(root, "claude"),
        temp = join(root, "tmp");
      const project = join(cwd, ".claude");
      const skill = join(project, "skills", "native-ns02");
      await Promise.all(
        [skill, home, configDirectory, temp].map((path) => mkdir(path, { mode: 0o700, recursive: true })),
      );
      const assets = [
        [
          join(configDirectory, "settings.json"),
          JSON.stringify({ model, permissions: { defaultMode: "default" }, autoMemoryEnabled: false }),
        ],
        [join(configDirectory, "CLAUDE.md"), `${userInstruction}\n`],
        [join(cwd, "CLAUDE.md"), `${projectInstruction}\n`],
        [join(project, "settings.json"), JSON.stringify({ permissions: { deny: ["Bash(git status)"] } })],
        [
          join(skill, "SKILL.md"),
          "---\nname: native-ns02\ndescription: A local NS02 fixture skill.\n---\nNS02 native fixture.\n",
        ],
      ] as const;
      await Promise.all(assets.map(([path, value]) => writeFile(path, value, { mode: 0o600 })));
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      assert(address && typeof address === "object");
      const clean = removeAmbientCredentials(`http://127.0.0.1:${address.port}`, home, configDirectory, temp);
      const authenticated = { ...clean, ANTHROPIC_API_KEY: key };
      const child = async (file: string, args: string[], env: NodeJS.ProcessEnv) => {
        const owner = new OwnedClaudeProcess();
        processes.add(owner);
        const process = owner.spawn({ command: file, args, cwd, env, signal: new AbortController().signal });
        process.stdin.end();
        let stdout = "";
        let stderr = "";
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
            timer = setTimeout(() => reject(Error("Isolated Claude subprocess timed out")), 10000);
            process.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
            process.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
            process.once("error", reject);
            process.once("close", (code) => resolve({ stdout, stderr, code }));
          });
        } finally {
          clearTimeout(timer);
          await owner.stop();
          processes.delete(owner);
        }
      };
      const run = async (file: string, args: string[], env: NodeJS.ProcessEnv = authenticated) => {
        const response = await child(file, args, env);
        if (response.code !== 0)
          throw Error(
            `Isolated Claude failed (${response.code}): ${response.stderr.replaceAll(key, "[fixture]").slice(-1800)}`,
          );
        return response.stdout;
      };
      const cli = (...args: string[]) => run(executable, args);
      const print = ["--print", "--output-format", "stream-json", "--verbose"];
      const version = (await cli("--version")).trim();
      const initial = result(await cli(...print, prompts[0]!));
      const sessionId = initial.init?.session_id;
      assert(sessionId && /^[a-f0-9-]+$/.test(sessionId), "CLI did not report a native session ID");
      expect(initial.init).toMatchObject({ session_id: sessionId, cwd, model, permissionMode: "default" });
      expect(initial.complete).toMatchObject({ session_id: sessionId, result: answers[0] });

      // Local transcript reads work without sending or injecting any model credential.
      const read = async (count: number) => {
        const transcript = JSON.parse(
          await run(process.execPath, [worker, "read", executable, cwd, sessionId], clean),
        ) as {
          sessions: SDKSessionInfo[];
          messages: SessionMessage[];
          settings: unknown;
        };
        expect(transcript.settings).toEqual({ model, modelSource: "user", projectDenials: ["Bash(git status)"] });
        expect(transcript.sessions.map((value) => value.sessionId)).toEqual([sessionId]);
        const history = transcript.messages.flatMap(({ type, session_id, message }) => {
          const content = JSON.stringify(message);
          const marker = [...prompts, ...answers].find((value) => content.includes(value));
          return marker ? [{ type, session_id, marker }] : [];
        });
        expect(history).toEqual(
          prompts.slice(0, count).flatMap((prompt, index) => [
            { type: "user", session_id: sessionId, marker: prompt },
            { type: "assistant", session_id: sessionId, marker: answers[index] },
          ]),
        );
        expect(accepted).toHaveLength(count);
      };
      await read(1);

      const resume = run(process.execPath, [worker, "resume", executable, cwd, sessionId, prompts[1]!]);
      const waiting = Promise.race([
        middleReceived.ready,
        resume.then(() => {
          throw Error("SDK ended before submitting middle turn");
        }),
      ]);
      await waiting;
      // A separate SDK host reaches native initialization while the first is waiting
      // for the model. It never enqueues a concurrent prompt.
      try {
        const observation = await run(process.execPath, [worker, "observe", executable, cwd, sessionId]);
        expect(observation).toContain('"type":"initialized"');
        expect(accepted).toHaveLength(2);
      } finally {
        finishMiddle.release();
      }
      const rawMiddle = await resume;
      const initialized = rawMiddle
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .find((event) => event.type === "initialized");
      expect(initialized?.account).toMatchObject({
        apiKeySource: "ANTHROPIC_API_KEY",
        emailPresent: false,
        organizationPresent: false,
      });
      expect(JSON.stringify(initialized.account)).not.toContain(key);
      expect(initialized.commands).toContain("native-ns02");
      const middle = result(rawMiddle);
      expect(middle.init).toMatchObject({ session_id: sessionId, cwd, model, permissionMode: "plan" });
      expect(middle.complete).toMatchObject({ session_id: sessionId, result: answers[1] });
      await read(2);

      const last = result(await cli(...print, "--resume", sessionId, prompts[2]!));
      expect(last.init).toMatchObject({ session_id: sessionId, cwd, model, permissionMode: "default" });
      expect(last.complete).toMatchObject({ session_id: sessionId, result: answers[2] });
      await read(3);
      const history = JSON.parse(await run(process.execPath, [worker, "history", executable, cwd, sessionId], clean));
      expect(history.listed.entries).toMatchObject([{ nativeId: sessionId, cwd, firstPrompt: prompts[0] }]);
      expect(history.preview.turns.map(({ items }: { items: unknown[] }) => items)).toEqual(
        prompts.map((prompt, index) => [
          { kind: "user", text: prompt },
          { kind: "assistant", text: answers[index] },
        ]),
      );
      expect(rejected).toEqual([]);
      accepted.forEach((request, index) => {
        expect(request.model).toBe(model);
        const input = JSON.stringify(request.messages);
        const serialized = JSON.stringify(request);
        expect(serialized).toContain(userInstruction);
        expect(serialized).toContain(projectInstruction);
        expect(serialized).not.toMatch(workbenchInstruction);
        expect(request.tools?.some(({ name }) => ["Read", "Grep", "Bash"].includes(name))).toBe(true);
        expect(input).toContain(prompts[index]);
        for (let earlier = 0; earlier < index; earlier++) {
          expect(input).toContain(prompts[earlier]);
          expect(input).toContain(answers[earlier]);
        }
      });
      for (const [path, value] of assets) expect(await readFile(path, "utf8")).toBe(value);
      const noCredentials = await child(executable, [...print, "isolated-no-credentials"], clean);
      expect(noCredentials.code).not.toBe(0);
      expect(accepted).toHaveLength(3);
      console.info(
        JSON.stringify({
          version,
          model,
          turns: 3,
          overlap: "second SDK initialized without issuing a turn",
          permissionModes: [initial.init?.permissionMode, middle.init?.permissionMode, last.init?.permissionMode],
          nativeTools: accepted[1]?.tools?.map(({ name }) => name),
          sdkReadWithoutCredential: true,
          apiKeySource: initialized.account.apiKeySource,
          nativeSkill: "native-ns02",
        }),
      );
    } finally {
      finishMiddle.release();
      const stopped = await Promise.allSettled([...processes].map((process) => process.stop()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const failed = stopped.find((entry) => entry.status === "rejected");
      if (failed) throw Error("Could not confirm isolated native process shutdown", { cause: failed.reason });
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);
