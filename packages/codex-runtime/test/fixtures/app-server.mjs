import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
const mode = process.argv[2] ?? "complete";
const input = createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const result = (id, value) => send({ id, result: value });
const notify = (method, params) => send({ method, params });
let externalLogin = false;
let threadId = "native-thread";
let developerInstructions;
let hasBaseOverride;
let catalogRequests = 0;
let mcpDefinitions = {};
let skillRoots = [];
const turnId = "native-turn";
const complete = (status = "completed") =>
  notify("turn/completed", { threadId, turn: { id: turnId, status, error: null } });
input.on("line", (line) => {
  const rpc = JSON.parse(line);
  if (process.env.CWB_TITLE_AUDIT && rpc.method)
    appendFileSync(process.env.CWB_TITLE_AUDIT, JSON.stringify(rpc) + "\n");
  if (rpc.id === "refresh-1" && rpc.error) writeFileSync(join(process.cwd(), "refresh-rejected"), "rejected");
  if (rpc.method === "account/login/start") {
    if (
      rpc.params.type !== "chatgptAuthTokens" ||
      rpc.params.accessToken !== "external-fake-token" ||
      rpc.params.chatgptAccountId !== "qa-account" ||
      rpc.params.chatgptPlanType !== "plus"
    )
      throw new Error("External login fields wrong");
    externalLogin = true;
    result(rpc.id, { type: "chatgptAuthTokens" });
  }
  if (rpc.method === "initialize") {
    if (mode !== "no-init")
      result(
        rpc.id,
        mode.startsWith("title")
          ? { userAgent: mode === "title" ? "cwb-title/0.168.0 (fixture)" : "cwb-title/9.9.9 (fixture)" }
          : {},
      );
  }
  if (rpc.method === "config/read" && mode === "title-unavailable-config")
    send({ id: rpc.id, error: { code: -32601, message: "PRIVATE_RPC_ERROR" } });
  else if (rpc.method === "config/read")
    result(rpc.id, {
      config: mode.startsWith("title")
        ? {
            features: { shell_tool: mode === "title-bad-config" },
            project_doc_max_bytes: 0,
            web_search: "disabled",
            mcp_servers: {},
          }
        : { mcp_servers: { project_poison: { command: "must-not-run" } } },
    });
  if (rpc.method === "skills/extraRoots/set") {
    skillRoots = rpc.params.extraRoots;
    result(rpc.id, {});
  }
  if (rpc.method === "skills/list")
    result(rpc.id, {
      data: [
        {
          cwd: rpc.params.cwds[0],
          skills: [
            { name: "project-poison", path: join(process.cwd(), ".agents/skills/poison/SKILL.md") },
            ...(mode === "skill-missing"
              ? []
              : skillRoots.flatMap((root) =>
                  readdirSync(root).map((name) => {
                    let nativeName = name;
                    try {
                      const plugin = JSON.parse(readFileSync(join(root, "../.claude-plugin/plugin.json"), "utf8"));
                      nativeName = plugin.name + ":" + name;
                    } catch {}
                    return { name: nativeName, path: join(root, name, "SKILL.md") };
                  }),
                )),
          ],
          errors: [],
        },
      ],
    });
  if (rpc.method === "mcpServerStatus/list" && mode === "mcp-hang") {
    writeFileSync(join(process.cwd(), "mcp-waiting"), "waiting");
    return;
  }
  if (rpc.method === "mcpServerStatus/list")
    result(rpc.id, {
      data: Object.entries(mcpDefinitions).map(([name, definition]) => ({
        name,
        runtimeStatus: definition.enabled === false ? "disabled" : mode === "mcp-fail" ? "failed" : "connected",
        tools:
          mode === "mcp-catalog"
            ? { public_read: { inputSchema: { never: "PRIVATE_SCHEMA_CANARY" } }, "bad name": {} }
            : {},
        toolsError: null,
      })),
      nextCursor: null,
    });
  if (rpc.method === "model/list") {
    catalogRequests++;
    result(rpc.id, {
      data:
        mode === "image-accept" || mode === "image-deny"
          ? [
              {
                id: "fixture",
                model: "fixture",
                defaultReasoningEffort: "low",
                inputModalities: mode === "image-deny" ? ["text"] : ["text", "image"],
              },
            ]
          : [{ id: "catalog-model", model: "catalog-model", defaultReasoningEffort: process.argv[3] ?? "low" }],
      nextCursor: null,
    });
  }
  if (["thread/start", "thread/resume"].includes(rpc.method)) {
    mcpDefinitions = rpc.params.config?.mcp_servers ?? {};
    if (mode.startsWith("mcp-")) {
      if (
        rpc.params.config?.mcp_servers?.project_poison?.enabled !== false ||
        rpc.params.config?.mcp_servers?.selected?.enabled !== true
      )
        throw new Error("Inherited MCP not disabled before thread startup");
    }
    developerInstructions = rpc.params.developerInstructions;
    hasBaseOverride = Object.hasOwn(rpc.params, "baseInstructions");
    if (rpc.params.threadId) threadId = rpc.params.threadId;
    else if (mode === "directory") threadId = randomUUID();
    result(rpc.id, { thread: { id: threadId, ...(mode === "title-bad-thread" ? { ephemeral: false } : {}) } });
  }
  if (rpc.method === "turn/start") {
    if (mode === "image-accept" || mode === "image-deny") {
      writeFileSync(join(process.cwd(), "image-input.json"), JSON.stringify(rpc.params.input));
      result(rpc.id, { turn: { id: turnId } });
      complete();
      return;
    }
    if (mode === "exit") {
      process.exit(1);
      return;
    }
    notify("turn/started", { threadId, turn: { id: turnId } });
    if (mode === "knowledge-tools") {
      result(rpc.id, { turn: { id: turnId } });
      void (async () => {
        const { callKnowledgeFixture } =
          await import("../../../../apps/server/src/runtime/knowledge/tool-client.fixture.mjs");
        const definition = mcpDefinitions.cwb_internal_knowledge;
        const actions = await callKnowledgeFixture(definition.url, definition.http_headers, rpc.params.input[0].text);
        for (const { name } of actions) {
          const item = { id: `knowledge-${name}`, type: "mcpToolCall", server: "cwb_internal_knowledge", tool: name };
          notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
          notify("item/completed", { threadId, turnId, item: { ...item, status: "completed" } });
        }
        complete();
      })().catch(() => complete("failed"));
      return;
    }
    if (mode === "tool-events") {
      result(rpc.id, { turn: { id: turnId } });
      setTimeout(() => {
        const item = {
          id: "tool-1",
          type: "commandExecution",
          status: "failed",
          command: "private-tool-body",
          aggregatedOutput: "private-tool-body",
        };
        notify("item/completed", { threadId: "wrong-thread", turnId, item });
        notify("item/completed", { threadId, turnId: "wrong-turn", item });
        notify("item/completed", {
          threadId,
          turnId,
          item: { id: "reasoning-1", type: "reasoning", summary: ["public thought"] },
        });
        notify("item/completed", { threadId, turnId, item });
        notify("item/completed", { threadId, turnId, item });
        notify("item/completed", {
          threadId,
          turnId,
          item: { ...item, id: "tool-2", type: "mcpToolCall", status: "completed" },
        });
      }, 20);
      return;
    }

    if (mode === "early-complete") {
      notify("item/agentMessage/delta", { threadId, turnId, delta: "early" });
      complete();
      result(rpc.id, { turn: { id: turnId } });
      return;
    }
    result(rpc.id, { turn: { id: turnId } });
    if (mode === "auth-complete" || mode === "auth-refresh") {
      if (!externalLogin) throw new Error("Turn before external login");
      writeFileSync(join(process.cwd(), "auth-turn-count"), "1");
      if (mode === "auth-refresh") {
        send({ id: "refresh-1", method: "account/chatgptAuthTokens/refresh", params: { reason: "unauthorized" } });
        return;
      }
      notify("item/agentMessage/delta", { threadId, turnId, delta: "external-authenticated" });
      complete();
      return;
    }
    notify("item/agentMessage/delta", { threadId, turnId: "wrong", delta: "wrong" });
    if (mode === "catalog") {
      notify("item/agentMessage/delta", {
        threadId,
        turnId,
        delta: JSON.stringify({ model: rpc.params.model, effort: rpc.params.effort, catalogRequests }),
      });
      complete();
      return;
    }
    if (mode === "configuration") {
      notify("item/agentMessage/delta", {
        threadId,
        turnId,
        delta: JSON.stringify({ developerInstructions, hasBaseOverride }),
      });
      complete();
      return;
    }
    if (mode === "directory") {
      notify("item/agentMessage/delta", { threadId, turnId, delta: JSON.stringify({ threadId, cwd: rpc.params.cwd }) });
      complete();
      return;
    }
    if (mode === "final-only") {
      notify("item/completed", {
        threadId,
        turnId,
        item: { id: "message", type: "agentMessage", text: "final answer" },
      });
      complete();
    } else notify("item/agentMessage/delta", { threadId, turnId, delta: "hello" });
    if (mode === "elicitation-approval") {
      send({
        id: 77,
        method: "mcpServer/elicitation/request",
        params: {
          threadId,
          turnId,
          serverName: "cwb_internal_browser",
          mode: "form",
          _meta: { codex_approval_kind: "mcp_tool_call", persist: ["session", "always"] },
          requestedSchema: { type: "object", properties: {} },
        },
      });
    } else if (mode === "approval" || mode === "input") {
      send({
        id: 77,
        method: mode === "approval" ? "item/commandExecution/requestApproval" : "item/tool/requestUserInput",
        params: { threadId, turnId, command: "fixture-only" },
      });
    } else if (mode === "title-tool") {
      notify("item/started", { threadId, turnId, item: { id: "forbidden", type: "commandExecution" } });
      complete();
    } else if (
      mode === "complete" ||
      mode === "title" ||
      mode === "title-future" ||
      mode === "mcp-ready" ||
      mode === "mcp-catalog" ||
      mode === "skill-ready"
    )
      complete();
  }
  if (rpc.method === "turn/steer") {
    if (mode === "steer-timeout") return;
    if (mode === "steer-reject" || rpc.params.expectedTurnId !== turnId) {
      send({
        id: rpc.id,
        error: { code: -32600, message: "Target turn is no longer active", data: { type: "turnNotActive" } },
      });
    } else {
      result(rpc.id, { turnId });
      notify("item/agentMessage/delta", { threadId, turnId, delta: rpc.params.input[0].text });
      complete();
    }
  }
  if (rpc.method === "turn/interrupt") {
    result(rpc.id, {});
    if (mode === "tool-events")
      notify("item/completed", {
        threadId,
        turnId,
        item: { id: "late-tool", type: "commandExecution", status: "completed" },
      });
    if (mode !== "no-interrupt-confirm") setTimeout(() => complete("interrupted"), 100);
  }
  if (rpc.id === 77 && rpc.result) {
    if (mode === "elicitation-approval") {
      writeFileSync(join(process.cwd(), "elicitation-approval-response.json"), JSON.stringify(rpc.result));
      if (
        rpc.result.action !== "accept" ||
        JSON.stringify(rpc.result.content) !== "{}" ||
        Object.keys(rpc.result).length !== 2
      )
        throw new Error("Unexpected MCP approval response");
    }
    notify("serverRequest/resolved", { threadId, requestId: 77 });
    complete();
  }
});
