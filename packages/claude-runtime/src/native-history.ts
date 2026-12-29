import { claudeBranchEvidence, claudeBranchNode } from "./native-branches.js";
import {
  claudeHistoryUser,
  claudePromptBytes,
  isClaudeHistoryCwd,
  readClaudeFirstUser,
} from "./native-first-prompt.js";
import { createHash } from "node:crypto";
import {
  getSessionInfo,
  getSessionMessages,
  listSessions,
  renameSession,
  resolveSettings,
  type SDKSessionInfo,
  type SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { access, lstat, open, readdir, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  nativeHistoryId,
  nativeHistoryLabel,
  nativeHistoryText,
  nativeEmbeddedImage,
  conversationImageCountLimit,
  nativeHistoryImageBase64Limit,
  type NativeHistoryImageReceiver,
  nativeRecordedTime,
  type NativeTraceTime,
  nativePreferenceName,
  nativeReasoningEffort,
  type NativeModelPreferences,
  type NativeHistoryItem,
  type NativeHistoryReader,
  type NativeHistoryPage,
  type NativeHistorySummary,
} from "@cwb/runtime-core";

export const claudeNativeHistoryHome = () => process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
export async function readClaudeNativeDefaults(cwd: string) {
  const { effective } = await resolveSettings({ cwd, settingSources: ["user", "project", "local"] });
  const env = (key: string) => effective.env?.[key] ?? process.env[key];
  const gateway =
    env("CLAUDE_CODE_USE_BEDROCK") === "1"
      ? "bedrock"
      : env("CLAUDE_CODE_USE_VERTEX") === "1"
        ? "vertex"
        : env("CLAUDE_CODE_USE_FOUNDRY") === "1"
          ? "foundry"
          : "firstParty";
  return {
    model: nativePreferenceName(env("ANTHROPIC_MODEL") ?? effective.model),
    effort: nativeReasoningEffort("claude", env("CLAUDE_CODE_EFFORT_LEVEL") ?? effective.effortLevel),
    provider: gateway,
    endpoint: {
      selected: gateway,
      address:
        gateway === "bedrock"
          ? env("ANTHROPIC_BEDROCK_BASE_URL")
          : gateway === "vertex"
            ? env("ANTHROPIC_VERTEX_BASE_URL")
            : gateway === "foundry"
              ? env("ANTHROPIC_FOUNDRY_BASE_URL")
              : (env("ANTHROPIC_BASE_URL") ?? "https://api.anthropic.com"),
      region:
        gateway === "bedrock"
          ? (env("AWS_REGION") ?? env("AWS_DEFAULT_REGION"))
          : gateway === "vertex"
            ? env("CLOUD_ML_REGION")
            : undefined,
    },
  };
}

type Row = Record<string, unknown>;
const row = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const restricted = () => Object.assign(Error("Claude history layout is not a regular local store"), { code: "EACCES" });
const permittedTool = (value: unknown) => nativeHistoryLabel(value, 100);

const needsCwd = (value: SDKSessionInfo) => value.cwd === undefined || value.cwd === "";

function summary(value: SDKSessionInfo, originalCwd = value.cwd): NativeHistorySummary | undefined {
  if (!nativeHistoryId(value.sessionId) || !isClaudeHistoryCwd(originalCwd)) return;
  const firstPrompt = nativeHistoryLabel(value.firstPrompt);
  return {
    nativeId: value.sessionId,
    cwd: originalCwd,
    firstPrompt,
    title: nativeHistoryLabel(value.customTitle) || firstPrompt || "未命名会话",
    archived: false,
    ...(Number.isSafeInteger(value.lastModified) ? { updatedAt: value.lastModified } : {}),
  };
}

function hasMarker(message: unknown, text: string, model?: string) {
  return (
    row(message) &&
    (!model || message.model === model) &&
    Array.isArray(message.content) &&
    message.content.length === 1 &&
    row(message.content[0]) &&
    message.content[0].type === "text" &&
    message.content[0].text === text
  );
}

async function transcriptErrors(
  path: string,
  nativeId: string,
  read: () => Promise<SessionMessage[]>,
  verifyOriginalCwd = false,
) {
  // The SDK's public history projection drops the transcript-level API error flag.
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const initial = await file.stat({ bigint: true });
    if (!initial.isFile()) throw restricted();
    const messages = await read();
    const errors = new Set<string>();
    const ids = new Set(messages.map(({ uuid }) => uuid));
    const times = new Map<string, string>();
    const graph = new Map<string, NonNullable<ReturnType<typeof claudeBranchNode>>["node"]>();
    const settings = new Map<string, NativeModelPreferences>();
    let originalCwd: string | undefined;
    let missingRecordedCwd = false;
    const lines = createInterface({ input: file.createReadStream({ autoClose: false }), crlfDelay: Infinity });
    for await (const line of lines) {
      if (
        !verifyOriginalCwd &&
        !line.includes('"isApiErrorMessage"') &&
        !line.includes('"error"') &&
        !line.includes('"interruptedByCancel"') &&
        !line.includes('"<synthetic>"') &&
        !line.includes('"requestedModel"') &&
        !line.includes('"effort"') &&
        !line.includes('"timestamp"') &&
        !line.includes('"parentUuid"')
      )
        continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        if (verifyOriginalCwd && line.trim()) throw Error("Claude transcript directory cannot be verified");
        continue;
      }
      if (verifyOriginalCwd) {
        const user = claudeHistoryUser(entry, nativeId);
        if (user) {
          if (!user.cwd) missingRecordedCwd = true;
          else if (originalCwd && user.cwd !== originalCwd)
            throw Error("Claude transcript has conflicting working directories");
          else originalCwd = user.cwd;
        }
      }
      if (row(entry)) {
        const branch = claudeBranchNode(entry, nativeId);
        if (branch) graph.set(branch.uuid, branch.node);
      }
      if (
        row(entry) &&
        entry.sessionId === nativeId &&
        typeof entry.uuid === "string" &&
        ids.has(entry.uuid) &&
        (entry.type === "user" || entry.type === "assistant")
      ) {
        const at = nativeRecordedTime(entry.timestamp);
        if (at) times.set(entry.uuid, at);
      }
      if (
        row(entry) &&
        typeof entry.uuid === "string" &&
        ((entry.type === "assistant" &&
          (entry.isApiErrorMessage === true ||
            typeof entry.error === "string" ||
            hasMarker(entry.message, "No response requested.", "<synthetic>"))) ||
          (entry.type === "user" &&
            entry.interruptedByCancel === true &&
            hasMarker(entry.message, "[Request interrupted by user]")))
      )
        errors.add(entry.uuid);
      else if (row(entry) && entry.type === "assistant" && typeof entry.uuid === "string" && row(entry.message)) {
        const model = nativePreferenceName(entry.requestedModel ?? entry.message.model);
        const effort = nativeReasoningEffort("claude", entry.effort);
        if (model || effort) settings.set(entry.uuid, { model, effort });
      }
    }
    const latest = await lstat(path, { bigint: true });
    if (
      initial.dev !== latest.dev ||
      initial.ino !== latest.ino ||
      initial.mtimeNs !== latest.mtimeNs ||
      initial.ctimeNs !== latest.ctimeNs ||
      initial.size !== latest.size
    )
      throw Error("Claude transcript changed during safe projection");
    const visible = messages.filter(({ uuid }) => !errors.has(uuid));
    let nativePreferences: NativeModelPreferences | undefined;
    for (const { uuid, parent_tool_use_id, parent_agent_id } of visible) {
      const actual = settings.get(uuid);
      if (!actual || parent_tool_use_id || parent_agent_id) continue;
      const previous: NativeModelPreferences | undefined = nativePreferences;
      const model = actual.model ?? previous?.model;
      nativePreferences = {
        model,
        effort: actual.effort ?? (model === previous?.model ? previous?.effort : undefined),
      };
    }
    return {
      visible,
      nativePreferences,
      times,
      originalCwd: missingRecordedCwd ? undefined : originalCwd,
      branchEvidence: claudeBranchEvidence(graph, errors),
    };
  } finally {
    await file.close();
  }
}

function projectTurns(
  records: SessionMessage[],
  nativeId: string,
  times: ReadonlyMap<string, string>,
  receiveImage?: NativeHistoryImageReceiver,
) {
  const turns: Array<{ items: NativeHistoryItem[] }> = [];
  const evidence: { id: string; hash: ReturnType<typeof createHash> }[] = [];
  const tools = new Map<string, number | undefined>();
  const traceTimes: NativeTraceTime[] = [];
  const record = (uuid: string, items: NativeHistoryItem[], item: NativeHistoryItem) => {
    const recordedAt = times.get(uuid);
    if (recordedAt) traceTimes.push({ turn: turns.length - 1, item: items.length, recordedAt });
    items.push(item);
  };
  for (const { session_id, message, type, uuid, parent_tool_use_id, parent_agent_id } of records) {
    if (session_id !== nativeId) throw Error("Claude transcript session identity mismatch");
    if (parent_tool_use_id || parent_agent_id || !row(message)) continue;
    const parts = Array.isArray(message.content) ? message.content.filter(row) : [];
    if (type === "user") {
      if (parts.some((part) => part.type === "tool_result")) {
        const items = turns.at(-1)?.items;
        for (const part of parts) {
          if (part.type !== "tool_result" || typeof part.tool_use_id !== "string" || !items) continue;
          const index = tools.get(part.tool_use_id);
          const item = index === undefined ? undefined : items[index];
          if (index === undefined || item?.kind !== "tool") continue;
          items[index] = { ...item, status: part.is_error === true ? "failed" : "returned" };
          tools.delete(part.tool_use_id);
        }
        continue;
      }
      const embedded = parts.flatMap((part) => {
        const source = part.source;
        const data =
          part.type === "image" &&
          row(source) &&
          source.type === "base64" &&
          typeof source.media_type === "string" &&
          typeof source.data === "string" &&
          source.data.length <= nativeHistoryImageBase64Limit
            ? nativeEmbeddedImage(`data:${source.media_type};base64,${source.data}`)
            : undefined;
        return data ? [data] : [];
      });
      const images = embedded.slice(0, conversationImageCountLimit).map((data, image) => {
        if (receiveImage?.turn === turns.length && receiveImage.item === 0 && receiveImage.image === image)
          receiveImage.receive(data);
        return createHash("sha256").update(data).digest("hex");
      });
      const input = nativeHistoryText(
        "user",
        typeof message.content === "string"
          ? message.content
          : parts
              .filter((part) => part.type === "text")
              .map(({ text }) => text)
              .join("\n"),
        parts.some((part) => part.type === "image"),
        images,
      );
      if (input) {
        tools.clear();
        const items: NativeHistoryItem[] = [];
        turns.push({ items });
        record(uuid, items, input);
        evidence.push({ id: uuid, hash: createHash("sha256").update(JSON.stringify(message.content)) });
      }
    } else if (type === "assistant" && turns.length) {
      const items = turns.at(-1)!.items;
      evidence.at(-1)!.hash.update(JSON.stringify(message.content));
      const reply = nativeHistoryText("assistant", message.content);
      if (reply) record(uuid, items, reply);
      for (const part of parts) {
        if (part.type === "text") {
          const content = nativeHistoryText("assistant", part.text);
          if (content) record(uuid, items, content);
        } else if (part.type === "tool_use" || part.type === "server_tool_use") {
          const tool = permittedTool(part.name);
          if (tool) {
            if (typeof part.id === "string") tools.set(part.id, tools.has(part.id) ? undefined : items.length);
            record(uuid, items, { kind: "tool", tool });
          }
        }
      }
    }
  }
  return { turns, traceTimes, controlTurns: evidence.map(({ id, hash }) => ({ id, digest: hash.digest("hex") })) };
}

export class ClaudeNativeHistory implements NativeHistoryReader {
  private readonly home: string;
  constructor(
    home: string,
    private readonly homeInode?: string,
  ) {
    this.home = home;
  }

  private async localTranscripts() {
    if ((await realpath(claudeNativeHistoryHome())) !== this.home) throw Error("Claude history environment changed");
    const projects = join(this.home, "projects");
    const visible = await lstat(projects).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return;
      throw error;
    });
    if (!visible) return false;
    if (!visible.isDirectory()) throw restricted();
    const paths = new Map<string, string | null>();
    // The SDK follows transcript file paths. Check its native directory layout before asking it to read.
    for (const folder of await readdir(projects, { withFileTypes: true })) {
      if (folder.isSymbolicLink()) throw restricted();
      if (!folder.isDirectory()) continue;
      for (const item of await readdir(join(projects, folder.name), { withFileTypes: true })) {
        if (!item.name.endsWith(".jsonl") || !nativeHistoryId(item.name.slice(0, -6))) continue;
        if (!item.isFile()) throw restricted();
        const id = item.name.slice(0, -6);
        paths.set(id, paths.has(id) ? null : join(projects, folder.name, item.name));
      }
    }
    return paths;
  }

  private async assertLocalStore(nativeId?: string) {
    const paths = await this.localTranscripts();
    if (!nativeId || !paths) return !!paths;
    const path = paths.get(nativeId);
    if (path === null) throw Error("Claude transcript identity is duplicated in the native store");
    if (path) await access(path, constants.R_OK);
    return path;
  }

  private async listPage({ limit, cursor }: Parameters<NativeHistoryReader["list"]>[0]) {
    const offset = cursor === undefined ? 0 : Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("Invalid Claude history pagination cursor");
    const sessions = await listSessions({
      includeWorktrees: false,
      includeProgrammatic: true,
      limit: limit + 1,
      offset,
    });
    return { offset, sessions };
  }

  list(input: Parameters<NativeHistoryReader["list"]>[0]) {
    return this.discoveryPages("", () => true)(input);
  }

  private async verifyDiscoverySource() {
    const root = await realpath(claudeNativeHistoryHome());
    if (root !== this.home) throw restricted();
    const info = await lstat(root, { bigint: true });
    if (!info.isDirectory() || (this.homeInode && String(info.ino) !== this.homeInode)) throw restricted();
  }

  discoveryPages(needle: string, eligible: (nativeId: string) => boolean, maySupplement = eligible) {
    let remaining = 4 * claudePromptBytes;
    let paths: Awaited<ReturnType<ClaudeNativeHistory["localTranscripts"]>> | undefined;
    let buffer: Buffer | undefined;
    const checked = new Set<string>();
    return async (
      input: Parameters<NativeHistoryReader["list"]>[0],
    ): Promise<NativeHistoryPage & { budgetReached?: true }> => {
      if (input.archived) return { entries: [] };
      await this.verifyDiscoverySource();
      paths ??= await this.localTranscripts();
      if (!paths) return { entries: [] };
      const { offset, sessions } = await this.listPage(input);
      const entries: NativeHistorySummary[] = [];
      for (const [position, value] of sessions.slice(0, input.limit).entries()) {
        if (!nativeHistoryId(value.sessionId) || !eligible(value.sessionId)) continue;
        let entry = summary(value);
        if (!entry && !needsCwd(value)) continue;
        if (entry && input.cwd && input.cwd !== entry.cwd) continue;
        const matches = (candidate: NativeHistorySummary) =>
          !needle ||
          [candidate.title, candidate.firstPrompt, candidate.cwd].some((text) => text.toLowerCase().includes(needle));
        const needsPrompt = !!needle && !value.firstPrompt && (!entry || !matches(entry));
        if ((!entry || needsPrompt) && maySupplement(value.sessionId)) {
          const path = paths.get(value.sessionId);
          if (!path || checked.has(value.sessionId)) {
            if (entry && matches(entry)) entries.push(entry);
            continue;
          }
          if (remaining < claudePromptBytes) {
            return { entries, nextCursor: String(offset + position), budgetReached: true };
          }
          checked.add(value.sessionId);
          buffer ??= Buffer.allocUnsafe(claudePromptBytes);
          const first = await readClaudeFirstUser(path, value.sessionId, buffer, needsPrompt);
          remaining -= first.bytes;
          await this.verifyDiscoverySource();
          const recovered = first.user?.cwd;
          entry ??= recovered ? summary(value, recovered) : undefined;
          if (entry && recovered === entry.cwd && !matches(entry) && first.user?.text?.toLowerCase().includes(needle)) {
            entry = {
              ...entry,
              firstPrompt: first.user.text,
              title: nativeHistoryLabel(value.customTitle) || first.user.text,
            };
          }
        }
        if (entry && (!input.cwd || input.cwd === entry.cwd) && matches(entry)) entries.push(entry);
      }
      return {
        entries,
        ...(sessions.length > input.limit ? { nextCursor: String(offset + input.limit) } : {}),
      };
    };
  }

  private async verifyFirstDirectory(path: string, nativeId: string, cwd: string) {
    await this.verifyDiscoverySource();
    const first = await readClaudeFirstUser(path, nativeId, Buffer.allocUnsafe(claudePromptBytes), false);
    await this.verifyDiscoverySource();
    return first.user?.cwd === cwd;
  }

  async rename(nativeId: string, cwd: string, title: string, verify: () => Promise<void>) {
    if (!nativeHistoryId(nativeId)) throw Error("Claude transcript identity is unavailable");
    const path = await this.assertLocalStore(nativeId);
    if (typeof path !== "string") throw Error("Claude transcript identity is unavailable");
    const info = await getSessionInfo(nativeId);
    if (!info || info.sessionId !== nativeId) throw Error("Claude transcript identity changed");
    let recordedCwd = info.cwd;
    if (needsCwd(info)) {
      if (!(await this.verifyFirstDirectory(path, nativeId, cwd))) throw Error("Claude transcript identity changed");
      ({ originalCwd: recordedCwd } = await transcriptErrors(path, nativeId, async () => [], true));
      await this.verifyDiscoverySource();
    }
    if (recordedCwd !== cwd || !summary(info, recordedCwd)) throw Error("Claude transcript identity changed");
    await verify();
    await renameSession(nativeId, title, { dir: cwd });
  }

  async read(nativeId: string, cwd: string, strict = false, receiveImage?: NativeHistoryImageReceiver) {
    if (!nativeHistoryId(nativeId)) return;
    const watchPath = await this.assertLocalStore(nativeId);
    if (typeof watchPath !== "string") return;
    const info = await getSessionInfo(nativeId);
    if (!info || info.sessionId !== nativeId || (!needsCwd(info) && !summary(info))) {
      if (strict) throw Error("Existing Claude transcript metadata could not be verified");
      return;
    }
    const fallback = needsCwd(info);
    if (!fallback && cwd !== info.cwd) return;
    if (fallback && !(await this.verifyFirstDirectory(watchPath, nativeId, cwd))) return;
    const {
      visible: messages,
      nativePreferences,
      times,
      branchEvidence,
      originalCwd,
    } = await transcriptErrors(watchPath, nativeId, () => getSessionMessages(nativeId), fallback);
    if (fallback) await this.verifyDiscoverySource();
    const session = summary(info, fallback ? originalCwd : info.cwd);
    if (!session || session.cwd !== cwd) return;
    if (!messages.length) {
      if (strict && (await lstat(watchPath)).size > 0)
        throw Error("Existing Claude transcript content could not be verified");
      return;
    }
    return {
      session,
      ...projectTurns(messages, nativeId, times, receiveImage),
      watchPath,
      nativePreferences,
      ...(branchEvidence.length ? { branchEvidence, hasOtherBranches: true as const } : {}),
    };
  }
}
