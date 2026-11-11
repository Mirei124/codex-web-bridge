import { it, expect } from "vitest";
import { redactRemotePayload } from "./redaction.js";
it("filters reflected bearer text without rewriting DTO keys, IDs, enums, paths or native question targets", () => {
  const secret = "controlled-bearer-token",
    value = {
      agents: [{ id: secret, engine: "claude", name: secret }],
      path: "/" + secret,
      executions: [{ id: secret, input: "body " + secret, output: secret, error: secret }],
      pending: [
        {
          requestId: secret,
          params: {
            questions: [{ id: secret, question: secret }],
            availableDecisions: ["accept"],
            command: "echo " + secret,
            path: "/" + secret,
          },
        },
      ],
    },
    result = redactRemotePayload(value, [secret]) as typeof value;
  expect(Object.keys(result)).toEqual(Object.keys(value));
  expect(result.agents).toEqual(value.agents);
  expect(result.path).toBe(value.path);
  expect(result.executions[0]).toEqual({ id: secret, input: "body [已隐藏]", output: "[已隐藏]", error: "[已隐藏]" });
  expect(result.pending[0].requestId).toBe(secret);
  expect(result.pending[0].params).toMatchObject({
    questions: [{ id: secret, question: "[已隐藏]" }],
    availableDecisions: ["accept"],
    command: "echo [已隐藏]",
    path: "/" + secret,
  });
});
