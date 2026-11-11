import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { skillResourceInput, mcpResourceInput, resourceSelectionInput } from "./resource-policy.js";
it("requires the dedicated directory capability for source changes while an omitted source retains its registration", () => {
  const id = randomUUID(),
    selected = new Set(["/selected skill"]);
  expect(skillResourceInput({ id, name: "Skill", sourceRoot: "/selected skill" }, selected)).toMatchObject({
    sourceRoot: "/selected skill",
  });
  expect(() => skillResourceInput({ id, name: "Skill", sourceRoot: "/workspace-only" }, selected)).toThrow("专用目录");
  expect(skillResourceInput({ id, name: "Rename", expectedRevision: 1 }, selected, true)).not.toHaveProperty(
    "sourceRoot",
  );
  expect(() => skillResourceInput({ id, name: "Skill", sourceRoot: "/selected skill", hooks: {} }, selected)).toThrow();
});
it("preserves private omission/null deletion, multiline native arguments and headers without accepting unsupported fields", () => {
  const id = randomUUID();
  expect(
    mcpResourceInput({
      id,
      name: "MCP",
      transport: "stdio",
      command: "node",
      args: ["-e", "line1\nline2"],
      env: { TOKEN: "private-key", FOO: "upper", foo: "lower" },
    }),
  ).toMatchObject({ args: ["-e", "line1\nline2"] });
  const update = mcpResourceInput({ id, name: "MCP", expectedRevision: 2, headers: { Authorization: null } }, true);
  expect(
    mcpResourceInput({ id, name: "MCP", expectedRevision: 2, env: { FOO: "upper", foo: "lower" } }, true).env,
  ).toEqual({ FOO: "upper", foo: "lower" });
  expect(update.headers).toEqual({ Authorization: null });
  expect(update).not.toHaveProperty("url");
  for (const extra of [
    { transport: "http" },
    { cwd: "/other" },
    { url: "http://localhost", headers: { Authorization: "a\r\nb" } },
    { env: { TOKEN: 4 } },
  ])
    expect(() => mcpResourceInput({ id, name: "MCP", expectedRevision: 2, ...extra }, true)).toThrow();
});
it("validates exact Agent resource CAS inputs and preserves known 400 rejection classification", () => {
  const id = randomUUID();
  expect(resourceSelectionInput({ agentId: "a", expectedRevision: 0, resourceIds: [id] })).toMatchObject({
    expectedRevision: 0,
    resourceIds: [id],
  });
  for (const input of [
    { agentId: "../a", expectedRevision: 0, resourceIds: [id] },
    { agentId: "a", expectedRevision: 1, resourceIds: [id, id] },
  ]) {
    try {
      resourceSelectionInput(input);
      throw new Error("Expected invalid request");
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 400 });
    }
  }
});
