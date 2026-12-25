import { posix } from "node:path";
import { setImmediate } from "node:timers/promises";
import { RE2JS } from "re2js";
import { isKnowledgeDocumentId, type Conversation } from "@cwb/runtime-core";
import type { KnowledgeService } from "../knowledge-service.js";

export class KnowledgeToolError extends Error {}

const scopes = ["pinned", "all"] as const;
type Scope = (typeof scopes)[number];

const maximumFiles = 2000;
const maximumSearchUnits = 8_000_000;
const maximumMatches = 100;
const maximumOutputUnits = 32_000;
const maximumLineUnits = 1500;
const maximumReadLines = 200;
// RE2's ASCII word-boundary token is narrower than ripgrep's default Unicode words.
const word = "\\p{L}\\p{M}\\p{N}\\p{Pc}";

export const knowledgeReadScope = {
  type: "string",
  enum: scopes,
  default: "pinned",
  description:
    "Defaults to pinned: current project, Agent and global pins. Choose all for unpinned documents on this device when the task needs broader coverage, without asking for separate confirmation. Respect any scope the user specified.",
};
const schema = (properties: object, required: readonly string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export const tools = [
  {
    name: "search",
    title: "搜索知识库",
    description:
      "Search saved Markdown lines on the current execution device. Start with scope=pinned unless the task needs a device-wide search. Use targeted terms and a root-relative glob such as guides/**/*.md when useful. Combine related keywords in one RE2 alternation when appropriate (e.g. deploy|rollout with literal omitted). Use literal/ignoreCase/wholeWord as needed. Avoid repeating the same query with unchanged filters. Results identify paths and 1-based lines and may be truncated.",
    inputSchema: schema(
      {
        pattern: { type: "string", minLength: 1, maxLength: 256 },
        scope: knowledgeReadScope,
        literal: { type: "boolean" },
        ignoreCase: { type: "boolean" },
        wholeWord: { type: "boolean" },
        glob: { type: "string", minLength: 1, maxLength: 200 },
      },
      ["pattern"],
    ),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "read",
    title: "读取知识库",
    description:
      "Read the latest saved Markdown at the relative .md path from search. Also returns version and pins: read these before writing, and use version as write.expectedVersion. Line ranges are 1-based and inclusive; follow nextLine to read remaining lines before replacing the full body. A truncated line is partial content, so do not replace it from that excerpt alone. Use scope=pinned by default. If search with scope=all found an unpinned result, keep scope=all when reading it.",
    inputSchema: schema(
      {
        path: { type: "string", minLength: 4, maxLength: 1003 },
        scope: knowledgeReadScope,
        startLine: { type: "integer", minimum: 1 },
        endLine: { type: "integer", minimum: 1 },
      },
      ["path"],
    ),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
] as const;

type Search = {
  pattern: string;
  scope: Scope;
  literal?: boolean;
  ignoreCase?: boolean;
  wholeWord?: boolean;
  glob?: string;
};
type Read = { path: string; scope: Scope; startLine: number; endLine: number };
type ScopeContext = Pick<Conversation, "agentId" | "projectId">;
type Allowed = Pick<KnowledgeService, "scopes" | "toolDocuments" | "readSavedText" | "read">;
const checked = (value: unknown, keys: object): Record<string, unknown> => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !Object.hasOwn(keys, key))
  )
    throw new KnowledgeToolError("知识库工具参数无效。");
  return value as Record<string, unknown>;
};
const scopeOf = (value: unknown): Scope => {
  if (value === undefined || value === "pinned") return "pinned";
  if (value === "all") return "all";
  throw new KnowledgeToolError("知识库范围须为 pinned 或 all。");
};
function searchArgs(value: unknown): Search {
  const input = checked(value, tools[0].inputSchema.properties);
  const { pattern, glob, literal, ignoreCase, wholeWord } = input;
  if (
    typeof pattern !== "string" ||
    !pattern.length ||
    pattern.length > 256 ||
    /[\r\n\0]/.test(pattern) ||
    (glob !== undefined && (typeof glob !== "string" || !glob.length || glob.length > 200 || /[\r\n\0]/.test(glob))) ||
    [literal, ignoreCase, wholeWord].some((field) => field !== undefined && typeof field !== "boolean")
  )
    throw new KnowledgeToolError("搜索参数无效。请输入单行表达式及可选的文件 glob。");
  return {
    pattern,
    scope: scopeOf(input.scope),
    ...(typeof glob === "string" ? { glob } : {}),
    literal: literal === true,
    ignoreCase: ignoreCase === true,
    wholeWord: wholeWord === true,
  };
}
function readArgs(value: unknown): Read {
  const input = checked(value, tools[1].inputSchema.properties);
  const { path } = input;
  const startLine = input.startLine === undefined ? 1 : input.startLine;
  const endLine = input.endLine === undefined ? Number.MAX_SAFE_INTEGER : input.endLine;
  if (
    typeof path !== "string" ||
    !path.endsWith(".md") ||
    !isKnowledgeDocumentId(path.slice(0, -3)) ||
    typeof startLine !== "number" ||
    typeof endLine !== "number" ||
    !Number.isSafeInteger(startLine) ||
    !Number.isSafeInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine
  )
    throw new KnowledgeToolError("文档路径或起止行号无效。");
  return { path, startLine, endLine, scope: scopeOf(input.scope) };
}

function matcher(input: Search) {
  const pattern = input.literal ? input.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : input.pattern;
  const text = input.wholeWord ? `(?:^|[^${word}])(?:${pattern})(?:$|[^${word}])` : pattern;
  try {
    return RE2JS.compile(text, input.ignoreCase ? RE2JS.CASE_INSENSITIVE : 0);
  } catch {
    throw new KnowledgeToolError("正则无效或使用了不受支持的语法。反向引用和环视不可用。");
  }
}
const payload = (text: string, start = 0) => {
  const offset = Math.max(0, Math.min(start - 100, text.length - maximumLineUnits));
  const end = Math.min(text.length, offset + maximumLineUnits);
  return { text: text.slice(offset, end), truncated: offset > 0 || end < text.length, ...(offset ? { offset } : {}) };
};
type Line = ReturnType<typeof payload> & { line: number };
type Match = Line & { path: string };
async function* documentIds(knowledge: Allowed, scope: Scope, conversation: ScopeContext) {
  if (scope === "pinned") {
    yield* knowledge.scopes(conversation).keys();
  } else {
    for await (const entry of knowledge.toolDocuments()) {
      // Count non-document entries toward the traversal budget without disclosing their names.
      yield "id" in entry ? entry.id : undefined;
    }
  }
}
async function search(input: Search, knowledge: Allowed, conversation: ScopeContext, check: () => void) {
  const regex = matcher(input);
  const results: Match[] = [];
  let inspected = 0,
    scanned = 0,
    output = 0,
    truncated = false,
    skippedUnreadable = 0;
  const deadline = performance.now() + 3000;
  files: for await (const id of documentIds(knowledge, input.scope, conversation)) {
    check();
    if (++inspected > maximumFiles || performance.now() >= deadline) {
      truncated = true;
      break;
    }
    if (!id) continue;
    const path = `${id}.md`;
    if (input.glob && !posix.matchesGlob(input.glob.includes("/") ? path : posix.basename(path), input.glob)) continue;
    let saved: string;
    try {
      saved = knowledge.readSavedText(id);
    } catch {
      skippedUnreadable++;
      continue;
    }
    const lines = saved.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    for (const [index, line] of lines.entries()) {
      if ((index & 127) === 0) {
        await setImmediate();
        check();
        if (performance.now() >= deadline) {
          truncated = true;
          break files;
        }
      }
      scanned += line.length + 1;
      if (scanned > maximumSearchUnits) {
        truncated = true;
        break files;
      }
      const match = regex.matcher(line);
      if (!match.find()) continue;
      const hit = payload(line, match.start());
      const units = path.length + hit.text.length;
      if (results.length >= maximumMatches || output + units > maximumOutputUnits) {
        truncated = true;
        break files;
      }
      output += units;
      results.push({ path, line: index + 1, ...hit });
    }
  }
  check();
  return {
    scope: input.scope,
    matches: results,
    truncated: truncated || results.some((line) => line.truncated),
    ...(skippedUnreadable ? { skippedUnreadable } : {}),
  };
}
function read(input: Read, knowledge: Allowed, conversation: ScopeContext, check: () => void) {
  check();
  const id = input.path.slice(0, -3);
  if (input.scope === "pinned" && !knowledge.scopes(conversation).has(id))
    throw new KnowledgeToolError("文档未固定到当前会话范围；要读取本设备未固定文档，请显式使用 scope=all。");
  let document;
  try {
    document = knowledge.read(id);
  } catch {
    throw new KnowledgeToolError("此路径当前没有可读取的已保存文档。");
  }
  const raw = document.text.split(/\r?\n/);
  if (raw.at(-1) === "") raw.pop();
  const lines: Line[] = [];
  const end = Math.min(input.endLine, raw.length, input.startLine + maximumReadLines - 1);
  let index = input.startLine - 1;
  let output = 0;
  for (; index < end; index++) {
    const line = payload(raw[index]!);
    if (output + line.text.length > maximumOutputUnits) break;
    output += line.text.length;
    lines.push({ line: index + 1, ...line });
  }
  const last = Math.min(input.endLine, raw.length);
  return {
    path: input.path,
    key: document.historyKey,
    version: document.version,
    pins: document.pins,
    totalLines: raw.length,
    lines,
    truncated: index < last || lines.some((line) => line.truncated),
    ...(index < last ? { nextLine: index + 1 } : {}),
  };
}

export function runKnowledgeTool(
  name: string,
  args: unknown,
  knowledge: Allowed,
  conversation: ScopeContext,
  check: () => void,
) {
  if (name === "search") return search(searchArgs(args), knowledge, conversation, check);
  if (name === "read") return read(readArgs(args), knowledge, conversation, check);
  throw new KnowledgeToolError("不支持的知识库工具。");
}
