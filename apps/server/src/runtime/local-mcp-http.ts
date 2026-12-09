import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
export interface LocalMcpResult {
  content: Array<{ type: "text"; text: string } | { type: "image"; mimeType: "image/png"; data: string }>;
  isError?: boolean;
}
export interface LocalMcpScope {
  version?: string;
}
const versions = new Set(["2025-06-18", "2025-11-25"]);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const rpcId = (value: unknown) => (typeof value === "string" && value.length <= 100) || Number.isSafeInteger(value);
const meta = (value: unknown) => value === undefined || record(value);
/** Stateless Streamable HTTP transport. Attempt authority is checked before parsing AND before dispatch. */
export class LocalMcpHttp<Scope extends LocalMcpScope> {
  private server?: Server;
  private starting?: Promise<void>;
  private closed = false;
  private active = 0;
  private port_?: number;
  constructor(
    private readonly options: {
      name: string;
      failureMessage?: string;
      authorize(token: string): Scope;
      check(scope: Scope): void;
      tools(scope: Scope): unknown[];
      call(scope: Scope, name: string, args: unknown, rpcId: string | number): Promise<LocalMcpResult>;
      cancel?(scope: Scope, rpcId: string | number): void;
      lost?(scope: Scope, rpcId: string | number): void;
      finished?(scope: Scope, rpcId: string | number): void;
    },
  ) {}
  get url(): string {
    if (!this.port_ || this.closed) throw Error("本机 MCP 工具尚未就绪。");
    return `http://127.0.0.1:${this.port_}/mcp`;
  }
  start(): Promise<void> {
    if (this.closed || this.starting || this.server)
      return Promise.reject(Error("Local MCP listener already started or sealed"));
    return (this.starting = this.open().finally(() => {
      this.starting = undefined;
    }));
  }
  private async open(): Promise<void> {
    const server = (this.server = createServer((request, response) => {
      void this.handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    }));
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    server.maxConnections = 64;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      if (this.closed) throw Error("Local MCP startup cancelled");
      this.port_ = (server.address() as { port: number }).port;
    } catch (error) {
      await this.closeServer(server);
      throw error;
    }
  }
  seal(): void {
    this.closed = true;
  }
  async close(): Promise<void> {
    this.seal();
    await this.starting?.catch(() => undefined);
    if (this.server) await this.closeServer(this.server);
  }
  private async closeServer(server: Server): Promise<void> {
    server.closeIdleConnections();
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    if (this.server === server) {
      this.server = undefined;
      this.port_ = undefined;
    }
  }
  private response(response: ServerResponse, status: number, value?: unknown): void {
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(value === undefined ? undefined : JSON.stringify(value));
  }
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (
      this.closed ||
      request.url !== "/mcp" ||
      request.headers.host !== `127.0.0.1:${this.port_}` ||
      request.headers.origin !== undefined ||
      !["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")
    ) {
      this.response(response, 403);
      return;
    }
    const auth = request.headers.authorization;
    let scope: Scope;
    try {
      if (typeof auth !== "string" || !/^Bearer [A-Za-z0-9_-]{43}$/.test(auth)) throw Error("Unauthorized");
      scope = this.options.authorize(auth.slice(7));
      this.options.check(scope);
    } catch {
      this.response(response, 401);
      return;
    }
    const version = request.headers["mcp-protocol-version"];
    if (version !== undefined && (typeof version !== "string" || !versions.has(version))) {
      this.response(response, 400);
      return;
    }
    if (request.method === "DELETE") {
      this.response(response, 200);
      return;
    }
    if (request.method !== "POST") {
      this.response(response, 405);
      return;
    }
    if (!/^application\/json(?:\s*;.*)?$/i.test(request.headers["content-type"] ?? "")) {
      this.response(response, 415);
      return;
    }
    if (this.active >= 32) {
      this.response(response, 429);
      return;
    }
    this.active++;
    try {
      await this.post(request, response, scope);
    } finally {
      this.active--;
    }
  }
  private async post(request: IncomingMessage, response: ServerResponse, scope: Scope): Promise<void> {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += value.length;
      if (bytes > 128 * 1024) {
        this.response(response, 413);
        return;
      }
      chunks.push(value);
    }
    let message: unknown;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      this.response(response, 400);
      return;
    }
    if (
      !record(message) ||
      !keys(message, ["jsonrpc", "id", "method", "params"]) ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" ||
      (message.id !== undefined && !rpcId(message.id)) ||
      (message.params !== undefined && !record(message.params))
    ) {
      this.response(response, 400);
      return;
    }
    try {
      this.options.check(scope);
    } catch {
      this.response(response, 401);
      return;
    }
    const params = message.params as Record<string, unknown> | undefined;
    if (message.id === undefined) {
      if (
        message.method === "notifications/initialized" &&
        (!params || (keys(params, ["_meta"]) && meta(params._meta)))
      ) {
        this.response(response, 202);
        return;
      }
      if (
        message.method === "notifications/cancelled" &&
        params &&
        keys(params, ["requestId", "reason", "_meta"]) &&
        rpcId(params.requestId) &&
        (params.reason === undefined || (typeof params.reason === "string" && params.reason.length <= 1000)) &&
        meta(params._meta)
      ) {
        this.options.cancel?.(scope, params.requestId as string | number);
        this.response(response, 202);
        return;
      }
      this.response(response, 400);
      return;
    }
    const id = message.id as string | number;
    const reply = (result: unknown) => this.response(response, 200, { jsonrpc: "2.0", id, result });
    const invalid = () =>
      this.response(response, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid local MCP parameters" },
      });
    if (message.method === "initialize") {
      const info = params?.clientInfo;
      if (
        !params ||
        !keys(params, ["protocolVersion", "capabilities", "clientInfo", "_meta"]) ||
        typeof params.protocolVersion !== "string" ||
        !record(params.capabilities) ||
        !record(info) ||
        typeof info.name !== "string" ||
        typeof info.version !== "string" ||
        !meta(params._meta)
      ) {
        invalid();
        return;
      }
      scope.version = versions.has(params.protocolVersion) ? params.protocolVersion : "2025-11-25";
      reply({
        protocolVersion: scope.version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: this.options.name, version: "1.0.0" },
      });
      return;
    }
    if (!scope.version) {
      this.response(response, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: "Initialize local MCP first" },
      });
      return;
    }
    if (message.method === "ping") {
      if (params && (!keys(params, ["_meta"]) || !meta(params._meta))) {
        invalid();
        return;
      }
      reply({});
      return;
    }
    if (message.method === "tools/list") {
      if (params && (!keys(params, ["cursor", "_meta"]) || params.cursor !== undefined || !meta(params._meta))) {
        invalid();
        return;
      }
      reply({ tools: this.options.tools(scope) });
      return;
    }
    if (message.method !== "tools/call") {
      this.response(response, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "Unsupported local MCP method" },
      });
      return;
    }
    if (
      !params ||
      !keys(params, ["name", "arguments", "_meta"]) ||
      typeof params.name !== "string" ||
      !meta(params._meta)
    ) {
      invalid();
      return;
    }
    const lost = () => {
      if (!response.writableFinished) this.options.lost?.(scope, id);
    };
    if (response.destroyed) {
      this.options.lost?.(scope, id);
      return;
    }
    response.once("close", lost);
    try {
      this.options.check(scope);
      const result = await this.options.call(scope, params.name, params.arguments, id);
      if (response.destroyed) this.options.lost?.(scope, id);
      if (!response.destroyed) {
        response.setTimeout(15000, () => response.destroy());
        const finished = new Promise<void>((resolve) => {
          const done = () => {
            response.removeListener("finish", done);
            response.removeListener("close", done);
            resolve();
          };
          response.once("finish", done);
          response.once("close", done);
        });
        reply(result);
        await finished;
      }
    } catch (error) {
      if (!response.destroyed)
        reply({
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                state: "unknown",
                message: this.options.failureMessage ?? "本机 MCP 工具调用未完成。",
              }),
            },
          ],
        });
    } finally {
      response.removeListener("close", lost);
      this.options.finished?.(scope, id);
    }
  }
}
