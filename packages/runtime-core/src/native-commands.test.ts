import { expect, it } from "vitest";
import { parseNativeCommand } from "./native-commands.js";

it("recognizes only complete known commands at the beginning of the first line", () => {
  expect(parseNativeCommand("/status")).toEqual({ kind: "control", command: { type: "status" } });
  expect(parseNativeCommand("/model claude-sonnet-4-6 high")).toEqual({
    kind: "control",
    command: { type: "model", choice: { model: "claude-sonnet-4-6", effort: "high" } },
  });
  for (const raw of ["/status/now", "/status.sh", " /status", "hello\n/status", "/unknown", "Use /model here"])
    expect(parseNativeCommand(raw)).toEqual({ kind: "message" });
  expect(parseNativeCommand("/permission constructor")).toEqual({ kind: "invalid", name: "permission" });
  expect(parseNativeCommand("/status\nSend this instead")).toEqual({ kind: "invalid", name: "status" });
});

it("keeps a control and an exact native Skill collision as two explicit choices", () => {
  const skill = { id: "native-id", name: "status" };
  expect(parseNativeCommand("/status", [skill])).toEqual({
    kind: "choice",
    name: "status",
    args: "",
    entries: [
      { type: "control", name: "status" },
      { type: "skill", skillId: "native-id", name: "status" },
    ],
  });
  expect(parseNativeCommand("/status argument", [skill]).kind).toBe("choice");
  expect(parseNativeCommand("/different arg", [{ id: "native-id", name: "different" }])).toEqual({
    kind: "skill",
    skillId: "native-id",
    args: "arg",
  });
});
