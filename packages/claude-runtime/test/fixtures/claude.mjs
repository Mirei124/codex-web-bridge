#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { appendFileSync, readFileSync } from "node:fs";
const mode = process.env.CWB_FIXTURE_MODE;
if (process.env.CWB_TITLE_ARGS_AUDIT)
  appendFileSync(process.env.CWB_TITLE_ARGS_AUDIT, JSON.stringify(process.argv.slice(2)));
if (
  process.env.CWB_EXPECT_CREDENTIAL_ISOLATION === "1" &&
  ["ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CWB_CODEX_API_KEY", "CODEX_HOME", "CLAUDE_CODE_OAUTH_TOKEN"].some(
    (name) => process.env[name] !== undefined,
  )
)
  throw new Error("Unselected engine credential leaked into fixture process");
let session, background;
const send = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const result = () => {
  send({
    type: "assistant",
    session_id: session,
    uuid: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "fixture response" }] },
  });
  if (mode === "unknown") {
    process.exit(1);
    return;
  }
  send({
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: session,
    result: "fixture response",
    uuid: "result",
  });
};
const knowledge =
  mode === "knowledge-tools"
    ? JSON.parse(readFileSync(process.argv[process.argv.indexOf("--mcp-config") + 1], "utf8")).mcpServers
        .cwb_internal_knowledge
    : undefined;
const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  const value = JSON.parse(line);
  if (value.type === "control_request") {
    if (value.request.subtype === "mcp_status" && mode === "mcp-hang") {
      if (process.env.CWB_MCP_GATE_AUDIT) appendFileSync(process.env.CWB_MCP_GATE_AUDIT, "waiting\n");
      return;
    }
    send({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: value.request_id,
        response:
          value.request.subtype === "initialize"
            ? {
                commands:
                  process.env.CWB_SKILL_COMMAND && mode !== "skill-missing"
                    ? [{ name: process.env.CWB_SKILL_COMMAND, description: "Fixture", argumentHint: "" }]
                    : [],
                agents: [],
                models: [],
                account: {},
                output_style: "default",
                available_output_styles: [],
              }
            : value.request.subtype === "mcp_status"
              ? {
                  mcpServers: knowledge
                    ? [{ name: "cwb_internal_knowledge", status: "connected", tools: [] }]
                    : process.env.CWB_MCP_SELECTED === "1"
                      ? [{ name: "selected", status: mode === "mcp-fail" ? "failed" : "connected", tools: [] }]
                      : [],
                }
              : {},
      },
    });
  } else if (value.type === "user") {
    if (mode === "image") {
      const image = value.message.content?.[1];
      if (
        value.message.content?.[0]?.text !== "fixture prompt" ||
        image?.type !== "image" ||
        image.source?.type !== "base64" ||
        image.source.media_type !== "image/png" ||
        image.source.data !== "aGVsbG8="
      )
        throw Error("Claude prompt lost or mutated its image bytes.");
    }
    if (process.env.CWB_MCP_PROMPT_AUDIT) appendFileSync(process.env.CWB_MCP_PROMPT_AUDIT, "user\n");
    session = value.session_id;
    send({ type: "system", subtype: "init", session_id: session, tools: ["Bash", "AskUserQuestion"], mcp_servers: [] });
    if (knowledge) {
      void (async () => {
        const { callKnowledgeFixture } =
          await import("../../../../apps/server/src/runtime/knowledge/tool-client.fixture.mjs");
        const actions = await callKnowledgeFixture(
          knowledge.url,
          knowledge.headers,
          typeof value.message.content === "string" ? value.message.content : value.message.content[0].text,
        );
        for (const { name, input, output } of actions) {
          const id = `knowledge-${name}`;
          send({
            type: "assistant",
            session_id: session,
            uuid: `call-${id}`,
            message: {
              role: "assistant",
              content: [{ type: "tool_use", id, name: `mcp__cwb_internal_knowledge__${name}`, input }],
            },
          });
          send({
            type: "user",
            session_id: session,
            uuid: `result-${id}`,
            parent_tool_use_id: null,
            message: {
              role: "user",
              content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify(output) }],
            },
          });
        }
        result();
      })().catch(() => {
        process.exitCode = 1;
        input.close();
      });
      return;
    }
    if (mode === "tool-events") {
      const use = { type: "tool_use", id: "tool-1", name: "Bash", input: { command: "private-tool-body" } };
      send({
        type: "assistant",
        session_id: session,
        uuid: "tools",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "public thought", signature: "private-signature" },
            use,
            { ...use, id: "tool-2" },
          ],
        },
      });
      const returned = { type: "tool_result", tool_use_id: "tool-1", is_error: true, content: "private-tool-body" };
      const reply = (id, content) =>
        send({
          type: "user",
          session_id: id,
          uuid: "tool-result",
          parent_tool_use_id: null,
          message: { role: "user", content },
        });
      reply("wrong-session", [returned]);
      reply(session, [
        { ...returned, tool_use_id: "orphan" },
        returned,
        { type: "tool_result", tool_use_id: "tool-2", content: "native-success-without-error-flag" },
      ]);
      reply(session, [returned]);
      return;
    }
    if (mode === "hang") return;
    if (mode === "background") {
      background = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
        stdio: ["ignore", "inherit", "inherit"],
      });
      send({
        type: "assistant",
        session_id: session,
        uuid: "background-id",
        message: { role: "assistant", content: [{ type: "text", text: `child:${background.pid} ` }] },
      });
      process.on("SIGTERM", () => {});
    }
    if (mode === "approval" || mode === "questions")
      send({
        type: "control_request",
        request_id: "permission-1",
        request: {
          subtype: "can_use_tool",
          tool_name: mode === "approval" ? "Bash" : "AskUserQuestion",
          tool_use_id: "tool-1",
          input:
            mode === "approval"
              ? { command: "printf fixture-only-key" }
              : {
                  questions: [
                    { question: "Choose one", multiSelect: false, options: [{ label: "Alpha" }, { label: "Beta" }] },
                    { question: "Choose many", multiSelect: true, options: [{ label: "Gamma" }, { label: "Delta" }] },
                  ],
                },
        },
      });
    else result();
  } else if (value.type === "control_response") {
    if (
      mode === "questions" &&
      JSON.stringify(value.response.response.updatedInput?.answers) !==
        JSON.stringify({ "Choose one": "Alpha", "Choose many": "Gamma, Delta" })
    )
      throw new Error("Expected flattened native question answers");
    if (
      mode === "approval" &&
      value.response.response.behavior === "allow" &&
      value.response.response.updatedInput?.command !== "printf fixture-only-key"
    )
      throw new Error("Approval must retain the exact original private command");
    send({
      type: "user",
      session_id: session,
      uuid: "tool-result",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tool-1", content: JSON.stringify(value.response.response) }],
      },
    });
    result();
  }
});
input.on("close", () => {
  if (background && background.exitCode === null) background.once("exit", () => process.exit(0));
  else process.exit(0);
});
