import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  browserCommandKeys,
  isBrowserCommand,
  type BrowserCommand,
  type BrowserCommandHostPort,
  type EngineStartRequest,
  type NativeMcpServer,
  type NativeSkill,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { ensurePrivateDirectory, readMarkdown } from "../markdown-files.js";
import { RuntimeServiceError } from "../service-errors.js";
import { LocalMcpHttp, type LocalMcpScope, type LocalMcpResult } from "../local-mcp-http.js";
import { BrowserToolCommands, type BrowserToolScope } from "./tool-commands.js";
import { BrowserTakeoverRequestConflict, type BrowserService } from "./service.js";
const MCP_NAME = "cwb_internal_browser",
  SKILL_NAME = "cwb-browser",
  PLUGIN_NAME = "cwb-internal-browser";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const skillBody = `---\nname: ${SKILL_NAME}\ndescription: Operate this Agent's application-owned shared browser through restricted tools.\n---\nUse only ${MCP_NAME} for this application's embedded browser. status and receipt never create a page. Start browser work with snapshot; the first snapshot lazily claims the page for this actual execution. Every fresh lease needs a fresh snapshot.\nFor each intended browser command choose one stable requestId and keep its arguments unchanged. If a response is unknown or lost, call receipt with that original requestId. Do not invent a new requestId to replay the action. A successful transport alone is not proof that the page action succeeded.\nSnapshot returns data.refs and snapshotId. Pass the matching @e reference and snapshotId to click/fill. Mutations invalidate old references; take a new snapshot before using references again. Screenshot returns an actual image. tabs_list returns tab IDs; tabs_create accepts an HTTP/HTTPS URL, tabs_select and tabs_close accept tabId. Creating/selecting/closing a tab can change the selected page and invalidates all old references; take a fresh snapshot afterward. No raw selectors, JavaScript, executable, path, owner, Agent, engine or device parameters are accepted.\nCall request_takeover with a stable requestId and a short reason when the human must use the current page. Do not include passwords, tokens, or form contents. Finish your current turn after requesting; the application resumes the original conversation only after the human returns control. If status or a result requires human review, stop browser operations and ask the user to use the application's browser takeover/review controls. Normal final answers do not resolve review. Human completion is coordinated by the application in the original private/group conversation; do not send your own continuation. You may continue non-browser work.\n`;
interface Capability extends BrowserToolScope, LocalMcpScope {
  token: string;
  active: boolean;
}
interface Options {
  store: RuntimeStorage;
  directory: string;
  browsers: BrowserService;
  assertWritable(): void;
  write<T>(operation: () => T): T;
  active(executionId: string, attempt: number): boolean;
  safeReason(executionId: string, reason: string): string;
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const object = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  record(value) &&
  Object.keys(value).every((key) => keys.includes(key)) &&
  keys.every((key) => Object.hasOwn(value, key));
const requestIdPattern = "^[A-Za-z0-9_-]{1,100}$";
const validRequestId = (value: unknown): value is string =>
  typeof value === "string" && new RegExp(requestIdPattern).test(value);
const commandParameterHelp = {
  tabs_list: "",
  tabs_create: "url 必须是无内嵌凭据的 HTTP/HTTPS 地址，最多 8192 字符。",
  tabs_select: "tabId 必须使用 tabs_list 返回的标识。",
  tabs_close: "tabId 必须使用 tabs_list 返回的标识。",
  snapshot: "",
  navigate: "url 必须是无内嵌凭据的 HTTP/HTTPS 地址，最多 8192 字符。",
  click: "ref 与 snapshotId 必须来自同一次最新快照。",
  fill: "ref 与 snapshotId 必须来自同一次最新快照。text 最多 32768 字符，不得包含 NUL 或以减号开头。",
  press: "key 必须是 Enter、Tab、Escape、Backspace、ArrowDown 或 ArrowUp。",
  scroll: "direction 必须是 up 或 down，pixels 必须是 1 到 3000 的整数。",
  screenshot: "",
} satisfies Record<BrowserCommand["kind"], string>;

const text = (value: unknown, isError = false): LocalMcpResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});
/** Local execution-attempt authority. Never registered on the public runtime API or remote worker. */
export class BrowserTools {
  private get host(): BrowserCommandHostPort | undefined {
    return this.options.browsers.acceptsContinuations ? this.options.browsers.providers.commandHost : undefined;
  }
  private readonly commands?: BrowserToolCommands;
  private readonly http?: LocalMcpHttp<Capability>;
  private sealed = false;
  private capabilities = new Map<string, Capability>();
  private attempts = new Map<string, Capability>();
  private retired = new Map<string, Set<string>>();
  constructor(private readonly options: Options) {
    // Recovery is metadata-only even when no desktop host is connected.
    options.write(() => options.store.browsers.recoverCommandIntents());
    this.commands = new BrowserToolCommands({
      store: options.store,
      browsers: options.browsers,
      host: () => this.host,
      check: (scope) => this.check(scope as Capability),
      write: (operation) => options.write(operation),
    });
    this.http = new LocalMcpHttp({
      name: MCP_NAME,
      failureMessage: "网页操作结果未确认，请使用原 requestId 核对，不要更换身份重放。",
      authorize: (token) => {
        const capability = this.capabilities.get(digest(token));
        if (!capability) throw Error("Unauthorized");
        return capability;
      },
      check: (capability) => this.check(capability),
      tools: () => this.tools(),
      call: (capability, name, args, rpcId) => this.call(capability, name, args, rpcId),
      cancel: (capability, rpcId) => this.commands!.lost(capability, rpcId),
      lost: (capability, rpcId) => this.commands!.lost(capability, rpcId),
      finished: (capability, rpcId) => this.commands!.finished(capability, rpcId),
    });
  }
  async start(): Promise<void> {
    if (this.http) await this.http.start();
  }
  seal(): void {
    this.sealed = true;
    for (const value of this.capabilities.values()) value.active = false;
    this.commands?.seal();
    this.http?.seal();
  }
  async drainProvider(): Promise<void> {
    await this.commands?.drain();
  }
  async close(): Promise<void> {
    this.seal();
    await this.commands?.drain();
    await this.http?.close();
    this.capabilities.clear();
    this.attempts.clear();
  }
  private key(executionId: string, attempt: number): string {
    return `${executionId}:${attempt}`;
  }
  prepare(request: EngineStartRequest): void {
    if (!this.host || this.options.store.groups.workerConversation(request.conversation.id)) return;
    if (this.sealed || !this.http) throw new RuntimeServiceError("浏览器工具服务未就绪。", 503);
    void this.http.url;
    const key = this.key(request.execution.id, request.execution.attempts);
    if (this.attempts.has(key)) return;
    const capability: Capability = {
      token: randomBytes(32).toString("base64url"),
      active: true,
      agentId: request.execution.agentId,
      executionId: request.execution.id,
      conversationId: request.conversation.id,
      attempt: request.execution.attempts,
      leaseId: randomUUID(),
      providerGeneration: this.options.browsers.providers.generation!,
    };
    this.attempts.set(key, capability);
    this.capabilities.set(digest(capability.token), capability);
  }
  compose(
    request: EngineStartRequest,
    mcpServers: Readonly<Record<string, NativeMcpServer>>,
    skills: readonly NativeSkill[],
  ) {
    const capability = this.attempts.get(this.key(request.execution.id, request.execution.attempts));
    if (!capability) return { mcpServers, skills };
    if (
      Object.hasOwn(mcpServers, MCP_NAME) ||
      skills.some((skill) => skill.name === SKILL_NAME || skill.pluginName === PLUGIN_NAME)
    )
      throw new RuntimeServiceError("所选资源与内置浏览器工具名称冲突，请修改资源名称。", 409);
    const pluginPath = join(
        this.options.directory,
        `builtin-browser-skill-${digest(skillBody + PLUGIN_NAME).slice(0, 16)}`,
      ),
      root = join(pluginPath, "skills"),
      skillRoot = join(root, SKILL_NAME),
      path = join(skillRoot, "SKILL.md"),
      manifest = join(pluginPath, ".claude-plugin", "plugin.json");
    for (const directory of [this.options.directory, pluginPath, root, skillRoot, join(pluginPath, ".claude-plugin")])
      ensurePrivateDirectory(directory);
    for (const [file, body] of [
      [path, skillBody],
      [manifest, JSON.stringify({ name: PLUGIN_NAME, version: "1.0.0" })],
    ]) {
      if (!existsSync(file!)) writeFileSync(file!, body!, { mode: 0o600, flag: "wx" });
      if (readMarkdown(file!).text !== body)
        throw new RuntimeServiceError("内置浏览器 Skill 已变化，请核对应用数据。", 409);
    }
    return {
      mcpServers: {
        ...mcpServers,
        [MCP_NAME]: {
          transport: "http" as const,
          url: this.http!.url,
          headers: { Authorization: `Bearer ${capability.token}` },
        },
      },
      skills: [...skills, { name: SKILL_NAME, path, root, pluginPath, pluginName: PLUGIN_NAME }],
    };
  }
  secrets(executionId: string): string[] {
    return [
      ...new Set([
        ...(this.retired.get(executionId) ?? []),
        ...[...this.attempts.values()].filter((value) => value.executionId === executionId).map((value) => value.token),
      ]),
    ];
  }
  revoke(executionId: string): void {
    for (const value of this.attempts.values()) if (value.executionId === executionId) value.active = false;
    this.commands?.revoke(executionId);
  }
  release(executionId: string, attempt: number): void {
    const key = this.key(executionId, attempt),
      capability = this.attempts.get(key);
    if (capability) {
      capability.active = false;
      const tokens = this.retired.get(executionId) ?? new Set<string>();
      tokens.add(capability.token);
      this.retired.set(executionId, tokens);
      this.capabilities.delete(digest(capability.token));
      this.attempts.delete(key);
    }
    this.commands?.release(executionId, attempt);
  }
  private check(capability: Capability): void {
    this.options.assertWritable();
    const execution = this.options.store.execution(capability.executionId);
    if (
      this.sealed ||
      !this.options.browsers.acceptsContinuations ||
      !capability.providerGeneration ||
      !this.options.browsers.providers.matches(capability.providerGeneration) ||
      !capability.active ||
      !execution ||
      execution.status !== "running" ||
      execution.attempts !== capability.attempt ||
      execution.agentId !== capability.agentId ||
      execution.conversationId !== capability.conversationId ||
      !this.options.active(execution.id, capability.attempt) ||
      this.options.store.browsers.cancelled(execution.id, capability.attempt) ||
      this.options.store.groups.workerConversation(execution.conversationId)
    )
      throw new RuntimeServiceError("浏览器工具凭据不属于当前本机活动执行。", 401);
  }
  private tools(): unknown[] {
    const requestId = {
      type: "string",
      pattern: requestIdPattern,
      description: "Keep the same ID for this action and use it with receipt if the result is missing.",
    };
    const fields: Record<string, object> = {
      requestId,
      reason: {
        type: "string",
        minLength: 1,
        maxLength: 1000,
        description: "User-visible explanation of what requires their action. Omit credentials and form contents.",
      },
      url: {
        type: "string",
        minLength: 1,
        maxLength: 8192,
        description: "Absolute HTTP/HTTPS URL without embedded credentials.",
      },
      tabId: { type: "string", pattern: "^[0-9a-f-]{36}$" },
      ref: { type: "string", pattern: "^@e[1-9][0-9]{0,6}$" },
      snapshotId: {
        type: "string",
        pattern: "^[0-9a-f-]{36}$",
        description: "Pass the ID from the same latest snapshot as ref.",
      },
      text: {
        type: "string",
        maxLength: 32768,
        description: "Literal text. Empty text is allowed. NUL and a leading hyphen are not supported.",
      },
      key: { type: "string", enum: ["Enter", "Tab", "Escape", "Backspace", "ArrowDown", "ArrowUp"] },
      direction: { type: "string", enum: ["up", "down"] },
      pixels: { type: "integer", minimum: 1, maximum: 3000 },
    };
    return ["status", "receipt", "request_takeover", ...Object.keys(browserCommandKeys)].map((name) => {
      const keys =
        name === "status"
          ? []
          : name === "receipt"
            ? ["requestId"]
            : name === "request_takeover"
              ? ["requestId", "reason"]
              : ["requestId", ...browserCommandKeys[name as BrowserCommand["kind"]].filter((key) => key !== "kind")];
      const read = ["status", "receipt", "snapshot", "screenshot", "tabs_list"].includes(name);
      return {
        name,
        description:
          name === "receipt"
            ? "Inspect the original requestId without replaying it"
            : name === "status"
              ? "Read this execution's browser status without claiming a page"
              : name === "request_takeover"
                ? "Ask the human to take control of the current embedded page. First call snapshot to claim this execution's page, even if the user only wants to take over and you should not navigate. After the request is pending, stop browser calls and finish the turn. If the result is missing, check receipt with the same requestId; do not submit another takeover."
                : name === "snapshot"
                  ? "Read the current embedded page. Call this first to claim a page for this execution before requesting human takeover. Snapshot does not navigate or change page contents."
                  : `${name} in the current Agent browser; keep one stable requestId per intended action; unknown results require receipt/human review`,
        inputSchema: {
          type: "object",
          properties: Object.fromEntries(keys.map((key) => [key, fields[key]])),
          required: keys,
          additionalProperties: false,
        },
        annotations: { readOnlyHint: read, destructiveHint: !read, idempotentHint: true, openWorldHint: !read },
      };
    });
  }
  private async call(
    capability: Capability,
    name: string,
    args: unknown,
    rpcId: string | number,
  ): Promise<LocalMcpResult> {
    this.check(capability);
    if (name === "status") {
      if (!object(args === undefined ? {} : args, []))
        return text({ state: "not-sent", message: "status 不接受执行范围或其它参数。" }, true);
      return this.commands!.status(capability);
    }
    if (name === "receipt") {
      if (!object(args, ["requestId"]) || !validRequestId(args.requestId))
        return text({ state: "not-sent", message: "receipt 只接受原 requestId。" }, true);
      const request = this.options.store.browsers.takeoverRequest(capability.leaseId);
      if (request?.id === args.requestId) return text({ requestId: request.id, state: request.state });
      return this.commands!.receipt(capability, args.requestId);
    }
    if (name === "request_takeover") {
      if (!record(args) || Object.keys(args).some((key) => key !== "requestId" && key !== "reason"))
        return text({ state: "not-sent", message: "request_takeover 只接受 requestId 和 reason。" }, true);
      if (!validRequestId(args.requestId))
        return text({ state: "not-sent", message: "requestId 必须由 1 到 100 个字母、数字、下划线或减号组成。" }, true);
      if (typeof args.reason !== "string" || !args.reason.trim() || args.reason.length > 1000)
        return text({ state: "not-sent", message: "reason 必须是非空白的接管理由，最多 1000 字符。" }, true);
      const reason = this.options.safeReason(capability.executionId, args.reason).trim();
      if (!reason || reason.length > 1000)
        return text({ state: "not-sent", message: "reason 脱敏后须为非空且不超过 1000 字符。" }, true);
      try {
        const request = this.options.browsers.requestTakeover(capability.agentId, capability, args.requestId, reason);
        return text({ requestId: request.id, state: request.state });
      } catch (error) {
        if (!(error instanceof BrowserTakeoverRequestConflict)) throw error;
        return text({ state: "not-sent", message: error.message }, true);
      }
    }
    if (!Object.hasOwn(browserCommandKeys, name) || !record(args))
      return text({ state: "not-sent", message: "不支持此网页工具。" }, true);
    const { requestId, ...values } = args;
    const command = { ...values, kind: name };
    if (!validRequestId(requestId))
      return text({ state: "not-sent", message: "requestId 必须由 1 到 100 个字母、数字、下划线或减号组成。" }, true);
    if (this.options.store.browsers.takeoverRequest(capability.leaseId)?.id === requestId)
      return text({ state: "not-sent", message: "原 requestId 已用于接管请求。" }, true);
    const kind = name as BrowserCommand["kind"];
    const fields = browserCommandKeys[kind].filter((key) => key !== "kind");
    if (Object.keys(values).some((key) => !fields.includes(key)))
      return text({ state: "not-sent", message: "网页工具不接受未声明的字段。" }, true);
    const missing = fields.find((key) => !Object.hasOwn(values, key));
    if (missing) return text({ state: "not-sent", message: `缺少 ${missing}。` }, true);
    if (!isBrowserCommand(command)) return text({ state: "not-sent", message: commandParameterHelp[kind] }, true);
    return this.commands!.command(capability, requestId, command, rpcId);
  }
}
