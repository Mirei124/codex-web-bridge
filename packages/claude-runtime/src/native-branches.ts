import { createHash } from "node:crypto";
import { nativeHistoryId } from "@cwb/runtime-core";

type Row = Record<string, unknown>;
type Node = { parent?: string; role?: "user" | "assistant" };
const record = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);

export function claudeBranchNode(entry: Row, sessionId: string) {
  const { uuid, parentUuid, type, subtype, message } = entry;
  if (
    entry.sessionId !== sessionId ||
    !nativeHistoryId(uuid) ||
    entry.isSidechain === true ||
    entry.parent_tool_use_id ||
    entry.parent_agent_id ||
    entry.agentId ||
    entry.parentToolUseID
  )
    return;
  const compacted = subtype === "compact_boundary" || entry.isCompactSummary === true;
  const parent = !compacted && nativeHistoryId(parentUuid) ? parentUuid : undefined;
  let role: Node["role"];
  if (
    (type === "user" || type === "assistant") &&
    !compacted &&
    !entry.isMeta &&
    !entry.isVisibleInTranscriptOnly &&
    record(message)
  ) {
    const parts = Array.isArray(message.content) ? message.content.filter(record) : [];
    const humanContent =
      type === "user" &&
      !parts.some(({ type }) => type === "tool_result") &&
      (typeof message.content === "string"
        ? !!message.content
        : parts.some(({ type, text }) => type === "image" || (type === "text" && typeof text === "string" && !!text)));
    const answer =
      type === "assistant" && parts.some(({ type, text }) => type === "text" && typeof text === "string" && !!text);
    if (humanContent || answer) role = type;
  }
  return { uuid, node: { parent, role } };
}

/** Derive private branch evidence only when both paths share a recorded parent. */
export function claudeBranchEvidence(nodes: ReadonlyMap<string, Node>, excluded: ReadonlySet<string>) {
  const liveChildren = new Map<string, string>();
  const forks = new Set<string>();
  const walked = new Set<string>();
  for (const [id, node] of nodes) {
    if (!node.role || excluded.has(id)) continue;
    for (let child: string | undefined = id; child && !walked.has(child);) {
      walked.add(child);
      const parent: string | undefined = nodes.get(child)?.parent;
      if (!parent || !nodes.has(parent)) break;
      const seen = liveChildren.get(parent);
      if (seen && seen !== child) forks.add(parent);
      else liveChildren.set(parent, child);
      child = parent;
    }
  }
  if (!forks.size) return [];

  const forked = new Map<string, boolean>();
  const onBranch = (id: string) => {
    const path = new Set<string>();
    let result = false;
    for (let current: string | undefined = id; current && !path.has(current); current = nodes.get(current)?.parent) {
      const parent = nodes.get(current)?.parent;
      if (parent && forks.has(parent)) {
        result = true;
        break;
      }
      const known = forked.get(current);
      if (known !== undefined) {
        result = known;
        break;
      }
      path.add(current);
    }
    for (const step of path) forked.set(step, result);
    return result;
  };
  const owners = new Map<string, string | undefined>();
  const owner = (id: string) => {
    const path = new Set<string>();
    let result: string | undefined;
    for (let current: string | undefined = id; current && !path.has(current); current = nodes.get(current)?.parent) {
      if (nodes.get(current)?.role === "user" && !excluded.has(current)) {
        result = current;
        break;
      }
      if (owners.has(current)) {
        result = owners.get(current);
        break;
      }
      path.add(current);
    }
    for (const step of path) owners.set(step, result);
    return result;
  };
  const evidence = [];
  for (const [id, node] of nodes) {
    if (!node.role || excluded.has(id) || !onBranch(id)) continue;
    const user = owner(id);
    if (user)
      evidence.push({
        id: user,
        digest: createHash("sha256")
          .update(JSON.stringify([id, node.parent, node.role]))
          .digest("hex"),
      });
  }
  return evidence;
}
