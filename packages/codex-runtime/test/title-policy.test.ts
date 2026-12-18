import { expect, it } from "vitest";
import { codexTitleArguments, isolatedTitleConfiguration, isolatedTitleThread } from "../src/title-policy.js";

const config = {
  features: { shell_tool: false },
  project_doc_max_bytes: 0,
  web_search: "disabled",
};

it("requires effective isolation and tolerates omitted or new optional feature fields", () => {
  expect(isolatedTitleConfiguration({ config })).toBe(true);
  expect(isolatedTitleConfiguration({ config: { ...config, features: { ...config.features, future: true } } })).toBe(
    true,
  );
  for (const value of [
    undefined,
    {},
    { config: {} },
    { config: { ...config, project_doc_max_bytes: 64 } },
    { config: { ...config, features: {} } },
    { config: { ...config, features: { shell_tool: false, unified_exec: true } } },
    { config: { ...config, web_search: "live" } },
    { config: { ...config, tools: { web_search: "live" } } },
    { config: { ...config, tools: { experimental_request_user_input: { enabled: true } } } },
    { config: { ...config, mcp_servers: { leaked: { command: "fixture" } } } },
  ])
    expect(isolatedTitleConfiguration(value)).toBe(false);
  expect(codexTitleArguments).toEqual(
    expect.arrayContaining([
      "project_doc_max_bytes=0",
      "features.shell_tool=false",
      "features.unified_exec=false",
      'web_search="disabled"',
      "tools.experimental_request_user_input.enabled=false",
      "app-server",
    ]),
  );
});

it("rejects explicit native acknowledgement downgrades", () => {
  expect(isolatedTitleThread({ thread: { id: "native" } })).toBe(true);
  expect(
    isolatedTitleThread({
      thread: { id: "native", ephemeral: true },
      sandbox: { type: "readOnly", networkAccess: false },
      approvalPolicy: "never",
    }),
  ).toBe(true);
  expect(isolatedTitleThread({ thread: { ephemeral: false } })).toBe(false);
  expect(isolatedTitleThread({ thread: {}, sandbox: { type: "workspaceWrite" } })).toBe(false);
  expect(isolatedTitleThread({ thread: {}, sandbox: { type: "readOnly", networkAccess: true } })).toBe(false);
  expect(isolatedTitleThread({ thread: {}, approvalPolicy: "on-request" })).toBe(false);
});
