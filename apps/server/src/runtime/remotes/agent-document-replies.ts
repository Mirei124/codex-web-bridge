import { agentDocumentLimit } from "../agent-files.js";
import { createHash } from "node:crypto";
import {
  isAgentMemoryUndoInput,
  type AgentDocument,
  type AgentDocumentField,
  type AgentFileWrite,
} from "@cwb/runtime-core";
import { record, uuid, RemoteError } from "./types.js";
const invalid = (): never => {
  throw new RemoteError("远端Agent文档回执无效。", 502);
};
const object = (v: unknown) => (record(v) ? v : invalid());
const hash = (v: unknown): string => (typeof v === "string" && /^[a-f0-9]{64}$/.test(v) ? v : invalid());
const path = (v: unknown): string =>
  typeof v === "string" && v.startsWith("/") && v.length <= 8192 && !v.includes("\0") ? v : invalid();
export function agentDocumentReply(value: unknown, field: AgentDocumentField): AgentDocument {
  const v = object(value);
  if (v.field !== field || typeof v.text !== "string" || Buffer.byteLength(v.text, "utf8") > 1000000) invalid();
  const text = v.text as string,
    digest = hash(v.hash);
  if (createHash("sha256").update(text).digest("hex") !== digest) invalid();
  return { field, text, hash: digest };
}
export function agentDocumentsReply(value: unknown, agentId: string) {
  const v = object(value),
    paths = object(v.paths);
  if (v.agentId !== agentId || !Array.isArray(v.writes) || v.writes.length > 10000) invalid();
  const writes = (v.writes as unknown[]).map((value): AgentFileWrite => {
    const w = object(value);
    if (
      !uuid(w.id) ||
      w.agentId !== agentId ||
      !["prompt", "memory"].includes(w.field as string) ||
      !["pending", "applied", "not_applied", "conflict"].includes(w.state as string)
    )
      invalid();
    return {
      id: w.id as string,
      agentId,
      field: w.field as AgentDocumentField,
      beforeHash: hash(w.beforeHash),
      afterHash: hash(w.afterHash),
      state: w.state as AgentFileWrite["state"],
    };
  });
  const memoryUndo =
    v.memoryUndo === undefined
      ? undefined
      : Array.isArray(v.memoryUndo) && v.memoryUndo.length <= 10000
        ? v.memoryUndo.map((item) => {
            const { id, key, previous } = object(item);
            const input = { id, key };
            if (
              !isAgentMemoryUndoInput(input) ||
              !(
                previous === null ||
                (typeof previous === "string" && Buffer.byteLength(previous, "utf8") <= agentDocumentLimit)
              )
            )
              return invalid();
            return { ...input, previous };
          })
        : invalid();
  return {
    agentId,
    prompt: agentDocumentReply(v.prompt, "prompt"),
    memory: agentDocumentReply(v.memory, "memory"),
    ...(v["memory-settings"] === undefined
      ? {}
      : { "memory-settings": agentDocumentReply(v["memory-settings"], "memory-settings") }),
    paths: { prompt: path(paths.prompt), memory: path(paths.memory) },
    writes,
    ...(memoryUndo === undefined ? {} : { memoryUndo }),
  };
}
