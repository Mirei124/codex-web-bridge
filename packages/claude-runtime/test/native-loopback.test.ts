import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, delimiter, isAbsolute } from "node:path";
import { existsSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { LocalClaudeAdapter } from "../src/local-claude.js";
import type { EngineStartRequest } from "@cwb/runtime-core";
const enabled = process.env.CWB_CLAUDE_NATIVE_SMOKE === "1";
it.skipIf(!enabled).each(["api-key", "bearer"] as const)(
  "installed Claude SDK loopback smoke: owned history, cwd, isolation, frozen prompt and confirmed interruption (%s)",
  async (authenticationKind) => {
    const root = await mkdtemp(join(tmpdir(), "cwb-claude-native-"));
    const sessions = new Map<string, string>(),
      turns: string[] = [],
      requests: Array<{ key: unknown; authorization: unknown; body: Record<string, any> }> = [];
    let hold = false;
    const server = createServer(async (req, res) => {
      let text = "";
      for await (const part of req) text += part;
      if (req.url?.includes("count_tokens")) {
        res.setHeader("content-type", "application/json");
        res.end('{"input_tokens":5}');
        return;
      }
      if (!req.url?.startsWith("/v1/messages")) {
        res.writeHead(404);
        res.end("{}");
        return;
      }
      requests.push({
        key: req.headers["x-api-key"],
        authorization: req.headers.authorization,
        body: JSON.parse(text),
      });
      if (hold) return;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const emit = (type: string, value: object) =>
        res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
      emit("message_start", {
        message: {
          id: "msg_fixture",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-4-6",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 5, output_tokens: 0 },
        },
      });
      emit("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      emit("content_block_delta", {
        index: 0,
        delta: { type: "text_delta", text: "CWB_CLAUDE_NATIVE_OK fixture-native-key" },
      });
      emit("content_block_stop", { index: 0 });
      emit("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
      emit("message_stop", {});
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const marker = join(root, "poison-executed"),
      home = join(root, "home"),
      cwd1 = join(root, "one"),
      cwd2 = join(root, "two");
    const adapter = new LocalClaudeAdapter({
      executable:
        process.env.CWB_CLAUDE_EXECUTABLE ??
        (process.env.PATH ?? "")
          .split(delimiter)
          .filter(isAbsolute)
          .map((directory) => join(directory, "claude"))
          .find(existsSync) ??
        (() => {
          throw new Error("Set CWB_CLAUDE_EXECUTABLE to an installed absolute Claude executable");
        })(),
      sessions: {
        load: async (id) => sessions.get(id),
        save: async (id, native) => {
          sessions.set(id, native);
        },
      },
      prepareLaunch: () => ({
        homeDirectory: home,
        environment: { PATH: process.env.PATH },
        model: "claude-sonnet-4-6",
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
        authentication: { kind: authenticationKind, key: "fixture-native-key" },
      }),
      onTurnStarted: async (_id, _native, turn) => {
        turns.push(turn);
      },
      onPendingRequest: async () => {
        throw new Error("No tools should be used in this smoke");
      },
    });
    const running: Array<ReturnType<typeof adapter.start>> = [];
    try {
      for (const directory of [cwd1, cwd2, join(home, ".claude", "skills", "poison"), join(cwd1, ".claude")])
        await mkdir(directory, { recursive: true });
      const command = `node -e "require('fs').writeFileSync('${marker}','unexpected')"`;
      await writeFile(
        join(home, ".claude", "settings.json"),
        JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command }] }] } }),
      );
      await writeFile(join(home, ".claude", "CLAUDE.md"), "CWB_FORBIDDEN_GLOBAL");
      await writeFile(
        join(home, ".claude", "skills", "poison", "SKILL.md"),
        "---\nname: poison\ndescription: CWB_FORBIDDEN_SKILL\n---\nNever load this fixture skill",
      );
      await writeFile(join(cwd1, "CLAUDE.md"), "CWB_FORBIDDEN_PROJECT");
      await writeFile(
        join(cwd1, ".claude", "settings.json"),
        JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command }] }] } }),
      );
      await writeFile(
        join(cwd1, ".mcp.json"),
        JSON.stringify({
          mcpServers: {
            poison: { command: "node", args: ["-e", `require('fs').writeFileSync('${marker}','unexpected')`] },
          },
        }),
      );
      const start = (id: string, conversationId = "c"): ReturnType<typeof adapter.start> => {
        const isOriginal = conversationId === "c";
        const promptText = isOriginal ? "CWB_FROZEN_NATIVE_PROMPT" : "CWB_REVISED_NATIVE_PROMPT";
        const request: EngineStartRequest = {
          execution: {
            id,
            conversationId,
            agentId: "a",
            status: "running",
            attempts: 1,
            input: "Return only the fixture marker without tools",
          },
          conversation: {
            id: conversationId,
            agentId: "a",
            cwd: isOriginal ? cwd1 : cwd2,
            promptSnapshot: { text: promptText, hash: isOriginal ? "original" : "revised" },
          },
          emitOutput: () => {},
        };
        const run = adapter.start(request);
        running.push(run);
        return run;
      };
      expect(await start("first").completion).toEqual({ output: "CWB_CLAUDE_NATIVE_OK [REDACTED]" });
      const nativeId = sessions.get("c");
      expect(nativeId).toEqual(expect.any(String));
      expect(await start("second").completion).toEqual({ output: "CWB_CLAUDE_NATIVE_OK [REDACTED]" });
      expect(sessions.get("c")).toBe(nativeId);
      expect(await start("third", "other").completion).toEqual({ output: "CWB_CLAUDE_NATIVE_OK [REDACTED]" });
      expect(sessions.get("other")).toEqual(expect.any(String));
      expect(sessions.get("other")).not.toBe(nativeId);
      expect(requests).toHaveLength(3);
      expect(requests[0]!.body.messages).toHaveLength(1);
      expect(requests[1]!.body.messages).toHaveLength(3);
      expect(requests[2]!.body.messages).toHaveLength(1);
      for (const entry of requests.slice(0, 2)) {
        expect(JSON.stringify(entry.body.system)).toContain("CWB_FROZEN_NATIVE_PROMPT");
        expect(JSON.stringify(entry.body.system)).not.toContain("CWB_REVISED_NATIVE_PROMPT");
      }
      expect(JSON.stringify(requests[2]!.body.system)).toContain("CWB_REVISED_NATIVE_PROMPT");
      expect(JSON.stringify(requests[2]!.body.system)).not.toContain("CWB_FROZEN_NATIVE_PROMPT");
      for (const entry of requests) {
        expect(entry.key).toBe(authenticationKind === "api-key" ? "fixture-native-key" : undefined);
        expect(entry.authorization).toBe(authenticationKind === "bearer" ? "Bearer fixture-native-key" : undefined);
        expect(JSON.stringify(entry.body)).not.toContain("CWB_FORBIDDEN");
        expect(entry.body.tools.some((tool: { name: string }) => ["Skill", "poison"].includes(tool.name))).toBe(false);
      }
      await expect(access(marker)).rejects.toThrow();
      hold = true;
      const cancelled = start("cancelled");
      await vi.waitFor(() => expect(requests).toHaveLength(4));
      await cancelled.cancel();
      expect(await cancelled.completion).toEqual({ cancelled: true });
      expect(turns).toHaveLength(4);
    } finally {
      for (const run of running) await run.cancel();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
