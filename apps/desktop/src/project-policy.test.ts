import { expect, it } from "vitest";
import { createProjectInput, updateProjectInput } from "./project-policy.js";
import { conversationInput } from "./bridge-policy.js";
it("restricts project directory changes to native-picked paths with known rejection classification", () => {
  const selected = new Set(["/tmp/chosen"]);
  expect(createProjectInput({ id: "p", requestId: "r", name: "Project", cwd: "/tmp/chosen" }, selected)).toMatchObject({
    id: "p",
    cwd: "/tmp/chosen",
  });
  for (const input of [
    { id: "p", requestId: "r", name: "Project", cwd: "/private" },
    { id: "p", requestId: "r", name: "Project", cwd: "/tmp/chosen", deviceId: "remote" },
  ]) {
    try {
      createProjectInput(input, selected);
      throw Error("accepted invalid request");
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 400 });
    }
  }
  expect(updateProjectInput({ id: "p", requestId: "r", expectedRevision: 1, archived: true }, new Set())).toMatchObject(
    { archived: true },
  );
  expect(() =>
    updateProjectInput({ id: "p", requestId: "r", expectedRevision: 0, archived: true }, selected),
  ).toThrow();
  expect(() =>
    updateProjectInput({ id: "p", requestId: "r", expectedRevision: 1, cwd: "/private" }, selected),
  ).toThrow();
});
it("allows a project default by ID but rejects arbitrary cwd or group purpose", () => {
  expect(conversationInput({ id: "c", agentId: "a", projectId: "p" }, new Set())).toEqual({
    id: "c",
    agentId: "a",
    projectId: "p",
  });
  expect(() => conversationInput({ id: "c", agentId: "a" }, new Set())).toThrow();
  expect(() => conversationInput({ id: "c", agentId: "a", projectId: "p", cwd: "/private" }, new Set())).toThrow();
  expect(() =>
    conversationInput({ id: "c", agentId: "a", projectId: "p", purpose: { kind: "group-worker" } }, new Set()),
  ).toThrow();
});
