import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { agentDocumentReply, agentDocumentsReply } from "./agent-document-replies.js";
const doc = (field: "prompt" | "memory", text = "word") => ({
  field,
  text,
  hash: createHash("sha256").update(text).digest("hex"),
});
it("strictly rebuilds Agent documents and their write metadata without altering file content", () => {
  const result = agentDocumentsReply(
    {
      agentId: "agent",
      prompt: { ...doc("prompt"), token: "private" },
      memory: doc("memory"),
      paths: { prompt: "/agent/prompt.md", memory: "/agent/memory.md", token: "private" },
      writes: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          agentId: "agent",
          field: "memory",
          beforeHash: "a".repeat(64),
          afterHash: "b".repeat(64),
          state: "pending",
          body: "private",
        },
      ],
      token: "private",
    },
    "agent",
  );
  expect(result.prompt.text).toBe("word");
  expect(JSON.stringify(result)).not.toContain("private");
  expect(() => agentDocumentReply({ ...doc("prompt"), text: "changed" }, "prompt")).toThrow();
  expect(() => agentDocumentReply(doc("memory"), "prompt")).toThrow();
  expect(() => agentDocumentsReply({ ...result, agentId: "other" }, "agent")).toThrow();
  expect(() =>
    agentDocumentsReply({ ...result, writes: [{ ...result.writes[0], agentId: "other" }] }, "agent"),
  ).toThrow();
});
