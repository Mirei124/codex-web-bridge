import { createHash } from "node:crypto";
import { CodexClient, CodexRpcError } from "@cwb/codex-client";
import { constants } from "node:fs";
import { access, lstat, open, realpath } from "node:fs/promises";
import { createInterface } from "node:readline";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  nativeHistoryId,
  nativeHistoryLabel,
  nativeHistoryText,
  nativeEmbeddedImage,
  conversationImageCountLimit,
  type NativeHistoryImageReceiver,
  nativeRecordedTime,
  type NativeTraceTime,
  nativeCodexApproval,
  type NativeCodexSettings,
  type NativeManagementChange,
  type NativeHistoryItem,
  type NativeHistoryReader,
  type NativeHistorySummary,
  type NativeHistoryTurn,
} from "@cwb/runtime-core";
import { nativeCodexStdioArguments, StdioCodexTransport } from "./stdio-transport.js";

import { codexTopLevelSources } from "./native-sources.js";
type Row = Record<string, unknown>;
import { CodexNativeWriterBusy } from "./local-codex.js";
import { codexNativeSettings, updateCodexNativeSettings, type CodexNativeUpdate } from "./native-settings.js";

import { compactCodexThread } from "./native-compact.js";
import { listCodexNativeSkills } from "./skills.js";

const row = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string";
const tools: Record<string, string> = {
  commandExecution: "命令",
  fileChange: "文件修改",
  mcpToolCall: "MCP",
  dynamicToolCall: "原生工具",
  webSearch: "网页搜索",
  imageView: "查看图片",
};

const visibleToolId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(value) && !/^(?:mcp__)?cwb_internal_/i.test(value);
function codexHistoryTool(item: Row & { type: string }) {
  if (item.type === "mcpToolCall" && visibleToolId(item.server) && visibleToolId(item.tool))
    return `MCP · ${item.server}/${item.tool}`;
  if (item.type === "dynamicToolCall" && visibleToolId(item.tool)) return `原生工具 · ${item.tool}`;
  return tools[item.type]!;
}

type CodexImage = { digest: string; data?: string };
type ImageTarget = { turn: number; paths: string[]; text: string[] };
function userInput(item: Row) {
  const content = Array.isArray(item.content) ? item.content.filter(row) : [];
  const text = content.filter((part) => part.type === "text").map((part) => String(part.text ?? ""));
  const hasImages = content.some(({ type }) => type === "image" || type === "localImage");
  return { content, text, hasImages };
}
function localImageTargets(value: unknown) {
  const result = new Map<string, ImageTarget>();
  if (!Array.isArray(value)) return result;
  let index = 0;
  for (const turn of value) {
    if (!row(turn) || !string(turn.id) || !Array.isArray(turn.items)) continue;
    for (const item of turn.items) {
      if (!row(item) || item.type !== "userMessage") continue;
      const { content, text, hasImages } = userInput(item);
      if (!nativeHistoryText("user", text.join("\n"), hasImages)) continue;
      const paths = content.filter((part) => part.type === "localImage").map((part) => part.path);
      if (
        string(item.id) &&
        paths.length &&
        paths.every(string) &&
        content.every((part) => part.type === "text" || part.type === "localImage")
      )
        result.set(JSON.stringify([turn.id, item.id]), { turn: index, paths, text });
      index++;
    }
  }
  return result;
}
function projectTurns(
  value: unknown,
  started: Map<string, string>,
  localImages: Map<string, CodexImage[]>,
  receiveImage?: NativeHistoryImageReceiver,
) {
  if (!Array.isArray(value)) throw Error("Codex did not return native turns");
  const turns: Array<{ items: NativeHistoryItem[] }> = [];
  const traceTimes: NativeTraceTime[] = [];
  for (const turn of value) {
    if (!row(turn) || !Array.isArray(turn.items)) continue;
    let startedWritten = false;
    for (const item of turn.items) {
      if (!row(item)) continue;
      if (item.type === "userMessage" && Array.isArray(item.content)) {
        const { content, text, hasImages } = userInput(item);
        const embedded = content.flatMap((part) => {
          const data = part.type === "image" ? nativeEmbeddedImage(part.url) : undefined;
          return data ? [{ digest: createHash("sha256").update(data).digest("hex"), data }] : [];
        });
        const images = (localImages.get(JSON.stringify([turn.id, item.id])) ?? embedded)
          .slice(0, conversationImageCountLimit)
          .map(({ digest, data }, image) => {
            if (data && receiveImage?.turn === turns.length && receiveImage.item === 0 && receiveImage.image === image)
              receiveImage.receive(data);
            return digest;
          });
        const input = nativeHistoryText("user", text.join("\n"), hasImages, images);
        if (input) {
          const startedAt = string(turn.id) ? started.get(turn.id) : undefined;
          if (startedAt && !startedWritten) traceTimes.push({ turn: turns.length, startedAt });
          startedWritten = true;
          turns.push({ items: [input] });
        }
      } else if (turns.length) {
        const items = turns.at(-1)!.items;
        if (item.type === "agentMessage") {
          const reply = nativeHistoryText("assistant", item.text);
          if (reply) items.push(reply);
        } else if (string(item.type) && Object.hasOwn(tools, item.type)) {
          if (typeof item.durationMs === "number" && Number.isSafeInteger(item.durationMs) && item.durationMs >= 0)
            traceTimes.push({ turn: turns.length - 1, item: items.length, durationMs: item.durationMs });
          const status = ["inProgress", "completed", "failed", "declined", "cancelled"].find(
            (value) => value === item.status,
          );
          items.push({
            kind: "tool",
            tool: codexHistoryTool({ ...item, type: item.type }),
            ...(status ? { status } : {}),
          });
        }
      }
    }
  }
  return { turns, traceTimes };
}

type Permissions = Pick<NativeCodexSettings, "approvalPolicy" | "sandbox">;

function observedSandbox(value: unknown): Permissions["sandbox"] {
  if (!row(value)) return;
  if (value.type === "read-only") return "readOnly";
  if (value.type === "workspace-write") return "workspaceWrite";
  if (value.type === "danger-full-access" || value.type === "disabled") return "dangerFullAccess";
  if (value.type === "external-sandbox" || value.type === "external") return "externalSandbox";
  if (value.type !== "managed" || value.network !== "restricted" || !row(value.file_system)) return;
  const entries = value.file_system.entries;
  if (value.file_system.type !== "restricted" || !Array.isArray(entries)) return;
  if (
    !entries.every((entry) => row(entry) && row(entry.path) && entry.path.type === "special" && row(entry.path.value))
  )
    return;
  const narrowed = entries as { access: string; path: { value: { kind: string } } }[];
  if (!narrowed.some(({ access, path }) => access === "read" && path.value.kind === "root")) return;
  if (narrowed.length === 1) return "readOnly";
  if (
    narrowed.every(
      ({ access, path }) =>
        access === "read" || (access === "write" && ["project_roots", "tmpdir", "slash_tmp"].includes(path.value.kind)),
    ) &&
    narrowed.some(({ access, path }) => access === "write" && path.value.kind === "project_roots")
  )
    return "workspaceWrite";
}

export class CodexHistoryIndexMismatch extends Error {}

function localRecordedImages(
  target: ImageTarget,
  event: unknown,
  response: unknown,
  selection?: NativeHistoryImageReceiver,
) {
  if (!Array.isArray(event) || !Array.isArray(response) || !event.every(row) || !response.every(row)) return;
  if (!event.every((block) => block.type === "local_image" || block.type === "text")) return;
  const { paths, text } = target;
  if (
    JSON.stringify(event.filter(({ type }) => type === "local_image").map(({ path }) => path)) !==
      JSON.stringify(paths) ||
    JSON.stringify(event.filter(({ type }) => type === "text").map((block) => block.text)) !== JSON.stringify(text) ||
    response.length !== paths.length * 3 + text.length
  )
    return;
  if (
    !text.every((value, index) => {
      const block = response[paths.length * 3 + index];
      return block?.type === "input_text" && block.text === value;
    })
  )
    return;
  const images: CodexImage[] = [];
  for (const [index, path] of paths.entries()) {
    const [open, picture, close] = response.slice(index * 3, index * 3 + 3);
    if (
      open?.type !== "input_text" ||
      open.text !== `<image name=[Image #${index + 1}] path="${path}">` ||
      picture?.type !== "input_image" ||
      close?.type !== "input_text" ||
      close.text !== "</image>"
    )
      return;
    const data = nativeEmbeddedImage(picture.image_url);
    if (!data || images.length >= conversationImageCountLimit) continue;
    const selected = selection?.turn === target.turn && selection.item === 0 && selection.image === images.length;
    images.push({ digest: createHash("sha256").update(data).digest("hex"), ...(selected ? { data } : {}) });
  }
  return images;
}

async function recordedPermissions(
  path: string,
  nativeId: string,
  targets: Map<string, ImageTarget>,
  receiveImage?: NativeHistoryImageReceiver,
) {
  const started = new Map<string, string>();
  const localImages = new Map<string, CodexImage[]>();
  const seenImages = new Set<string>();
  let previousResponse: Row | undefined;
  const userTurns = new Set<string>();
  let legacyUsers = 0;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!(await file.stat()).isFile()) return { started, actual: {} as Permissions, hasUserTurns: false, localImages };
    let actual: Permissions = {};
    const lines = createInterface({ input: file.createReadStream({ autoClose: false }), crlfDelay: Infinity });
    for await (const line of lines) {
      const previous = previousResponse;
      previousResponse = undefined;
      const candidate = targets.size && line.includes('"response_item"') && line.includes('"input_image"');
      if (
        !candidate &&
        !line.includes('"turn_context"') &&
        !line.includes('"thread_settings_applied"') &&
        !line.includes('"task_started"') &&
        !line.includes('"item_completed"') &&
        !line.includes('"user_message"') &&
        !line.includes('"thread_rolled_back"')
      )
        continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (!row(entry) || !row(entry.payload)) continue;
      if (
        candidate &&
        entry.type === "response_item" &&
        entry.payload.type === "message" &&
        entry.payload.role === "user"
      ) {
        previousResponse = entry.payload;
        continue;
      }
      if (entry.type === "event_msg" && entry.payload.type === "task_started") {
        const id =
          entry.payload.turn_id ?? (row(entry.payload.turn_attribution) && entry.payload.turn_attribution.turn_id);
        const at = nativeRecordedTime(entry.timestamp);
        if (string(id) && at && !started.has(id)) started.set(id, at);
      }
      if (entry.type === "event_msg") {
        const { type, turn_id, item, num_turns } = entry.payload;
        if (
          type === "item_completed" &&
          entry.payload.thread_id === nativeId &&
          row(item) &&
          item.type === "UserMessage"
        ) {
          const key = JSON.stringify([turn_id, item.id]);
          const target = targets.get(key);
          if (target) {
            if (seenImages.has(key)) localImages.delete(key);
            else {
              seenImages.add(key);
              const recovered = previous && localRecordedImages(target, item.content, previous.content, receiveImage);
              if (recovered?.length) localImages.set(key, recovered);
            }
          }
        }
        if (type === "item_completed" && string(turn_id) && row(item) && item.type === "UserMessage")
          userTurns.add(turn_id);
        if (type === "user_message") legacyUsers++;
        if (
          type === "thread_rolled_back" &&
          typeof num_turns === "number" &&
          Number.isSafeInteger(num_turns) &&
          num_turns > 0
        ) {
          for (const id of Array.from(userTurns).slice(-num_turns)) userTurns.delete(id);
          legacyUsers = Math.max(0, legacyUsers - num_turns);
        }
      }
      const payload =
        entry.type === "turn_context"
          ? entry.payload
          : entry.type === "event_msg" &&
              entry.payload.type === "thread_settings_applied" &&
              row(entry.payload.thread_settings)
            ? entry.payload.thread_settings
            : undefined;
      if (payload)
        actual = {
          approvalPolicy: nativeCodexApproval(payload.approval_policy),
          sandbox: observedSandbox(payload.sandbox_policy ?? payload.permission_profile),
        };
    }
    return { actual, started, hasUserTurns: userTurns.size > 0 || legacyUsers > 0, localImages };
  } finally {
    await file.close();
  }
}

export class CodexNativeHistory implements NativeHistoryReader {
  constructor(
    private readonly options: {
      executable: string;
      home: string;
      cwd: string;
      environment: NodeJS.ProcessEnv;
      indexRoot?: string;
    },
  ) {}

  private async rpc<T>(read: (client: CodexClient) => Promise<T>) {
    const transport = new StdioCodexTransport(
      this.options.executable,
      this.options.cwd,
      nativeCodexStdioArguments(this.options.indexRoot),
      this.options.environment,
    );
    const client = new CodexClient({
      url: "stdio://",
      transportFactory: () => transport,
      requestTimeoutMs: 10000,
      clientInfo: { name: "native_history_reader", version: "1" },
    });
    try {
      await client.connect();
      return await read(client);
    } finally {
      await transport.stop();
    }
  }

  async readIndexHome(cwd: string): Promise<unknown> {
    return this.rpc(async (client) => {
      const result = await client.request<{ config?: unknown }>("config/read", { cwd });
      if (!row(result.config)) throw Error("Native Codex config lookup returned no effective configuration");
      return result.config.sqlite_home;
    });
  }

  async readDefaults(cwd: string, boundProvider?: string) {
    return this.rpc(async (client) => {
      const response = await client.request<{ config?: unknown }>("config/read", { cwd });
      const { model, provider, effort } = codexNativeSettings(response.config);
      const selected = boundProvider ?? provider ?? "openai";
      const config = row(response.config) ? response.config : {};
      const providers = row(config.model_providers) ? config.model_providers : {};
      const entry = row(providers[selected]) ? providers[selected] : undefined;
      const address = entry?.base_url ?? (selected === "openai" ? config.openai_base_url : undefined);
      return {
        model,
        provider,
        effort,
        endpoint: { selected, address, nativeDefault: selected === "openai" && address == null },
      };
    });
  }

  async updateSettings(
    input: { nativeId: string; cwd: string; provider: string; change: CodexNativeUpdate },
    verify: () => Promise<void>,
  ) {
    return this.withWritableThread(input, verify, (client) =>
      updateCodexNativeSettings(client, input.nativeId, input.change),
    );
  }

  compact(
    input: { nativeId: string; cwd: string; provider: string },
    verify: () => Promise<void>,
    signal: AbortSignal,
  ) {
    return this.withWritableThread(input, verify, (client) => compactCodexThread(client, input.nativeId, signal));
  }

  async manage(
    input: { nativeId: string; cwd: string; provider: string; change: NativeManagementChange },
    verify: () => Promise<void>,
  ) {
    const { nativeId: threadId, change } = input;
    try {
      if (change.type === "restore") {
        // An archived thread is checked before invoking the native RPC, which rejects concurrent writers.
        return await this.rpc(async (client) => {
          const checked = await client.request<{ thread: unknown }>("thread/read", { threadId });
          const current = await this.summary(checked.thread, true);
          if (
            !current ||
            current.nativeId !== threadId ||
            current.cwd !== input.cwd ||
            current.provider !== input.provider ||
            !current.archived
          )
            throw new Error("Native archived Codex target changed");
          await verify();
          await client.request("thread/unarchive", { threadId });
        });
      }
      return await this.withWritableThread(input, verify, async (client) => {
        if (change.type === "rename") await client.request("thread/name/set", { threadId, name: change.title });
        else await client.request("thread/archive", { threadId });
      });
    } catch (error) {
      if (error instanceof CodexRpcError && /active writer/i.test(error.message))
        throw new CodexNativeWriterBusy("此原生会话或子线程由其他进程占用，请等待释放。");
      throw error;
    }
  }

  skills(cwd: string) {
    return this.rpc((client) => listCodexNativeSkills(client, cwd));
  }

  mcpNames(cwd: string) {
    return this.rpc(async (client) => {
      const answer = await client.request<{ config?: unknown }>("config/read", { cwd });
      const servers = row(answer.config) && row(answer.config.mcp_servers) ? answer.config.mcp_servers : {};
      return Object.entries(servers)
        .flatMap(([value, entry]) => {
          const name = nativeHistoryLabel(value, 100);
          if (!name || !row(entry)) return [];
          return [{ name, status: entry.enabled === false ? ("disabled" as const) : ("configured" as const) }];
        })
        .slice(0, 100);
    });
  }

  private async withWritableThread<T>(
    input: { nativeId: string; cwd: string; provider: string },
    verify: () => Promise<void>,
    operation: (client: CodexClient) => Promise<T>,
  ) {
    return this.rpc(async (client) => {
      const checked = await client.request<{ thread: unknown }>("thread/read", { threadId: input.nativeId });
      const matches = (thread: unknown) =>
        row(thread) &&
        thread.id === input.nativeId &&
        thread.cwd === input.cwd &&
        thread.modelProvider === input.provider &&
        !thread.parentThreadId &&
        thread.ephemeral !== true &&
        codexTopLevelSources.includes(String(thread.source));
      if (!matches(checked.thread)) throw Error("Native Codex settings target changed");
      if (row(checked.thread) && row(checked.thread.status) && checked.thread.status.type === "active")
        throw new CodexNativeWriterBusy("原生 Codex 会话正在其他进程中使用，请仅浏览。");
      let resumed: { thread: unknown };
      try {
        resumed = await client.request("thread/resume", { threadId: input.nativeId });
      } catch (error) {
        if (error instanceof CodexRpcError && /active writer/i.test(error.message))
          throw new CodexNativeWriterBusy("原生 Codex 会话由其他进程持有，请仅浏览。");
        throw error;
      }
      if (!matches(resumed.thread)) throw Error("Native Codex settings resumed a different target");
      await verify();
      return operation(client);
    });
  }

  private async assertHistoryDirectory(name: "sessions" | "archived_sessions") {
    const path = join(this.options.home, name);
    const folder = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return;
      throw error;
    });
    if (!folder) return;
    if (!folder.isDirectory()) throw Object.assign(Error("Codex history directory is not local"), { code: "EACCES" });
    await access(path, constants.R_OK | constants.X_OK);
  }

  private async summary(value: unknown, requireReadable = false): Promise<NativeHistorySummary | undefined> {
    if (
      !row(value) ||
      !nativeHistoryId(value.id) ||
      !string(value.source) ||
      !codexTopLevelSources.includes(value.source) ||
      value.parentThreadId ||
      value.agentRole ||
      value.agentNickname ||
      value.ephemeral === true ||
      !string(value.cwd) ||
      !isAbsolute(value.cwd) ||
      value.cwd.length > 4096 ||
      /[\0\r\n]/.test(value.cwd) ||
      !string(value.path) ||
      !isAbsolute(value.path) ||
      !value.path.endsWith(".jsonl")
    )
      return;
    const underHome = relative(this.options.home, value.path);
    const bucket = underHome.split(sep)[0];
    if (
      (bucket !== "sessions" && bucket !== "archived_sessions") ||
      resolve(this.options.home, underHome) !== value.path
    )
      return;
    const canonical = await realpath(value.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
      throw error;
    });
    if (canonical !== value.path || !(await lstat(canonical)).isFile()) return;
    if (requireReadable) await access(canonical, constants.R_OK);
    const firstPrompt = nativeHistoryLabel(value.preview);
    const provider = nativeHistoryLabel(value.modelProvider, 128);
    return {
      nativeId: value.id,
      cwd: value.cwd,
      firstPrompt,
      title: nativeHistoryLabel(value.name) || firstPrompt || "未命名会话",
      archived: bucket === "archived_sessions",
      ...(provider ? { provider } : {}),
      ...(typeof value.updatedAt === "number" && Number.isSafeInteger(value.updatedAt)
        ? { updatedAt: value.updatedAt * 1000 }
        : {}),
    };
  }

  async list({ cwd, archived, limit, cursor }: Parameters<NativeHistoryReader["list"]>[0]) {
    await this.assertHistoryDirectory(archived ? "archived_sessions" : "sessions");
    return this.rpc(async (client) => {
      const page = await client.request<{ data: unknown[]; nextCursor?: unknown }>("thread/list", {
        sourceKinds: codexTopLevelSources,
        modelProviders: [],
        archived,
        limit,
        ...(cwd ? { cwd } : {}),
        ...(cursor ? { cursor } : {}),
      });
      if (!Array.isArray(page.data) || page.data.length > limit) throw Error("Invalid Codex native list");
      const entries = (await Promise.all(page.data.map((item) => this.summary(item)))).filter(
        (entry): entry is NativeHistorySummary => !!entry && entry.archived === archived && (!cwd || entry.cwd === cwd),
      );
      return { entries, ...(string(page.nextCursor) && page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
    });
  }

  async read(nativeId: string, cwd: string, _strict?: boolean, receiveImage?: NativeHistoryImageReceiver) {
    if (!nativeHistoryId(nativeId)) return;
    await Promise.all([this.assertHistoryDirectory("sessions"), this.assertHistoryDirectory("archived_sessions")]);
    return this.rpc(async (client) => {
      const metadata = await client
        .request<{ thread: unknown }>("thread/read", {
          threadId: nativeId,
          includeTurns: false,
        })
        .catch((error) => {
          if (error instanceof CodexRpcError && /permission denied|access denied/i.test(error.message))
            throw Object.assign(Error("Cannot read Codex history"), { code: "EACCES" });
          if (error instanceof CodexRpcError && /not found|no rollout|thread not loaded/i.test(error.message)) return;
          throw error;
        });
      if (!metadata) return;
      const session = await this.summary(metadata.thread, true);
      if (!session || session.nativeId !== nativeId || session.cwd !== cwd) return;
      const history = await client.request<{ thread: unknown }>("thread/read", {
        threadId: nativeId,
        includeTurns: true,
      });
      const checked = await this.summary(history.thread, true);
      if (!checked || checked.nativeId !== nativeId || checked.cwd !== cwd || !row(history.thread)) return;
      const watchPath = string(history.thread.path) ? history.thread.path : undefined;
      const controlTurns = (history.thread.turns as unknown[]).flatMap((turn) =>
        row(turn) &&
        string(turn.id) &&
        Array.isArray(turn.items) &&
        turn.items.some((item) => row(item) && item.type === "userMessage")
          ? [{ id: turn.id, digest: createHash("sha256").update(JSON.stringify(turn.items)).digest("hex") }]
          : [],
      );
      const settings = codexNativeSettings(history.thread);
      const recorded = watchPath
        ? await recordedPermissions(watchPath, nativeId, localImageTargets(history.thread.turns), receiveImage)
        : undefined;
      if (!controlTurns.length && recorded?.hasUserTurns)
        throw new CodexHistoryIndexMismatch("Native Codex index did not return recorded user turns");
      const projected = projectTurns(
        history.thread.turns,
        recorded?.started ?? new Map(),
        recorded?.localImages ?? new Map(),
        receiveImage,
      );
      return {
        session: checked,
        ...projected,
        watchPath,
        controlTurns,
        nativePreferences: {
          ...settings,
          approvalPolicy: settings.approvalPolicy ?? recorded?.actual.approvalPolicy,
          sandbox: settings.sandbox ?? recorded?.actual.sandbox,
        },
      };
    });
  }
}
