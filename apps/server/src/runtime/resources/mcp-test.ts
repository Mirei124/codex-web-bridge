import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isMcpResourceTestResult, type McpResourceTestResult } from "@cwb/runtime-core";
import { PrivateResourceFile } from "./private-file.js";
import {
  mcpSecretValues,
  record,
  resolveMcpCommandSync,
  resourceId,
  ResourceError,
  type McpDefinition,
} from "./mcp-definition.js";

interface Document {
  version: 1;
  results: Record<string, McpResourceTestResult>;
}
function valid(value: unknown): value is Document {
  return (
    record(value) &&
    value.version === 1 &&
    record(value.results) &&
    Object.entries(value.results).every(([id, result]) => resourceId(id) && isMcpResourceTestResult(result))
  );
}

export class McpTests {
  private readonly file: PrivateResourceFile<Document>;
  private readonly active = new Set<string>();
  constructor(directory: string) {
    this.file = new PrivateResourceFile(directory, "mcp-tests.json", valid);
  }
  private load() {
    return this.file.load(() => ({ version: 1, results: {} }));
  }
  read(id: string) {
    return this.load().document.results[id];
  }
  running(id: string) {
    return this.active.has(id);
  }
  async run(definition: McpDefinition): Promise<McpResourceTestResult> {
    if (this.active.has(definition.id)) throw new ResourceError("此 MCP 正在测试。", 409);
    this.active.add(definition.id);
    try {
      const result = await probe(definition);
      const { document, hash } = this.load();
      document.results[definition.id] = result;
      this.file.save(document, hash);
      return result;
    } finally {
      this.active.delete(definition.id);
    }
  }
}

async function probe(definition: McpDefinition): Promise<McpResourceTestResult> {
  const client = new Client({ name: "codex-web-bridge", version: "1.0.0" });
  const signal = AbortSignal.timeout(10_000);
  const options = { signal, timeout: 10_000 };
  let requestTimedOut = false;
  let transport: StdioClientTransport | StreamableHTTPClientTransport | undefined;
  let result:
    | Pick<Extract<McpResourceTestResult, { state: "passed" }>, "state" | "tools" | "incomplete">
    | Pick<Extract<McpResourceTestResult, { state: "failed" }>, "state" | "reason">;
  try {
    transport =
      definition.transport === "stdio"
        ? new StdioClientTransport({
            command: resolveMcpCommandSync(definition.command, process.env.PATH ?? ""),
            args: definition.args,
            env: definition.env,
            stderr: "ignore",
          })
        : new StreamableHTTPClientTransport(new URL(definition.url), {
            requestInit: { headers: definition.headers },
            fetch: async (input, init) => {
              const deadline = AbortSignal.timeout(3_000);
              const requestSignal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
              try {
                return await fetch(input, { ...init, signal: requestSignal, redirect: "error" });
              } catch (error) {
                if (deadline.aborted) requestTimedOut = true;
                throw error;
              }
            },
          });
    // The SDK may start closing in the background when initialization fails.
    const close = transport.close.bind(transport);
    let closing: Promise<void> | undefined;
    transport.close = () => (closing ??= close());
    await client.connect(transport, options);
    const secretValues = [
      ...mcpSecretValues(definition),
      ...(definition.transport === "stdio" ? definition.args : [new URL(definition.url).pathname]),
    ].filter((value) => value.length > 0);
    const tools = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let incomplete = false;
    while (client.getServerCapabilities()?.tools) {
      const page = await client.listTools(cursor ? { cursor } : undefined, options);
      for (const tool of page.tools) {
        if (
          !/^[a-zA-Z0-9_.:/-]{1,128}$/.test(tool.name) ||
          secretValues.some((secret) => (secret.length < 4 ? tool.name === secret : tool.name.includes(secret)))
        ) {
          incomplete = true;
          continue;
        }
        if (tools.size >= 100 && !tools.has(tool.name)) {
          incomplete = true;
          break;
        }
        tools.add(tool.name);
      }
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw Error();
      if (cursor) cursors.add(cursor);
      if (!cursor || tools.size >= 100 || cursors.size >= 10) break;
    }
    result = { state: "passed", tools: [...tools], incomplete: incomplete || !!cursor };
  } catch {
    result = { state: "failed", reason: signal.aborted || requestTimedOut ? "timeout" : "connection" };
  } finally {
    try {
      if (transport instanceof StreamableHTTPClientTransport && transport.sessionId) await transport.terminateSession();
    } catch {
      if (result!.state === "passed") result = { state: "failed", reason: "cleanup" };
    } finally {
      try {
        if (transport) await transport.close();
      } catch {
        if (result!.state === "passed") result = { state: "failed", reason: "cleanup" };
      }
    }
  }
  return { revision: definition.revision, testedAt: new Date().toISOString(), ...result };
}
