import { expect, it } from "vitest";
import { traceExitCode, tracePublicToolText } from "./trace-tool-content.js";

it("projects bounded nested credentials, environment and schema without hiding ordinary values", () => {
  const output = tracePublicToolText({
    id_token: "CANARY",
    clientToken: "CANARY",
    auth_token: "CANARY",
    envVars: { DEMO: "CANARY" },
    nested: '{"idToken":"CANARY"}',
    headers: { "Proxy-Authorization": "CANARY" },
    input_schema: { arbitrary: "CANARY" },
    token_count: 13,
    status: "ok",
    content: [{ type: "image", data: "CANARY" }],
  })!;
  expect(output).not.toContain("CANARY");
  expect(output).toContain('"token_count": 13');
  expect(output).toContain('"status": "ok"');
  expect(tracePublicToolText('log\nheaders={"X-Secret":"CANARY"}')).not.toContain("CANARY");
  expect(tracePublicToolText('mixed {"idToken":"CANARY"}')).not.toContain("CANARY");
  expect(tracePublicToolText(String.raw`mixed {\"idToken\":\"CANARY\"}`)).not.toContain("CANARY");
  expect(tracePublicToolText({ text: "-".repeat(300_000) })).toBe("[oversized native detail omitted]");
});

it("only accepts integer native exit codes in the signed protocol range", () => {
  for (const value of [0, 7, -1, 2147483647]) expect(traceExitCode(value)).toBe(true);
  for (const value of ["7", null, undefined, 1.5, 2147483648, Infinity]) expect(traceExitCode(value)).toBe(false);
});
