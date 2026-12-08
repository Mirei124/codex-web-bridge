import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { NativeResourceDiscoveryService, nativeResourceId } from "./native-discovery.js";
import { McpResourceStore } from "./mcp-store.js";
import { SkillResourceStore } from "./skill-store.js";
import { parseNativeMcp } from "./native-mcp.js";
import { isNativeResourceDiscovery } from "@cwb/runtime-core";

const roots: string[] = [];
afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "cwb-native-resources-"));
  roots.push(root);
  const home = join(root, "home"),
    directory = join(root, "resources");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(join(home, ".agents/skills"), { recursive: true });
  const skills = new SkillResourceStore(directory),
    mcp = new McpResourceStore(directory);
  return {
    root,
    home,
    directory,
    skills,
    mcp,
    service: () =>
      new NativeResourceDiscoveryService(directory, home, { API_TOKEN: "synthetic-private-token" }, skills, mcp),
  };
}
function skill(path: string, name: string) {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "SKILL.md"), `---\nname: ${name}\ndescription: Synthetic fixture\n---\nOriginal\n`);
}
it("populates first open from execution home without launching helpers and exposes only safe outcomes", () => {
  const f = fixture();
  skill(join(f.home, ".agents/skills/fixture"), "fixture-skill");
  writeFileSync(
    join(f.home, ".codex/config.toml"),
    '[mcp_servers.fixture]\ncommand="must-not-launch"\nargs=["literal;$(not-shell)"]\nenv={API_TOKEN="synthetic-private-token"}\n[mcp_servers.restricted]\ncommand="must-not-launch"\nenabled_tools=["selected"]\n',
  );
  writeFileSync(
    join(f.home, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        web: { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer ${API_TOKEN}" } },
        helper: { type: "http", url: "https://example.test", headersHelper: "must-not-launch" },
      },
    }),
  );
  const result = f.service().refresh();
  expect(isNativeResourceDiscovery(result)).toBe(true);
  expect(isNativeResourceDiscovery({ ...result, raw: "must-not-leak" })).toBe(false);
  expect(isNativeResourceDiscovery({ ...result, items: [{ ...result.items[0], secret: "must-not-leak" }] })).toBe(
    false,
  );
  expect(f.skills.list()).toHaveLength(1);
  expect(f.mcp.list()).toHaveLength(2);
  expect(result.items.map((item) => item.outcome)).toEqual([
    "registered",
    "registered",
    "unsupported",
    "registered",
    "unsupported",
  ]);
  expect(JSON.stringify(result)).not.toMatch(/synthetic-private-token|must-not-launch|Authorization|example\.test/);
  const web = f.mcp.list().find((item) => item.name === "web")!;
  expect(f.mcp.resolve(web.id, 1)).toMatchObject({ headers: { Authorization: "Bearer synthetic-private-token" } });
  expect(readFileSync(join(f.directory, "native-resource-discovery.json"), "utf8")).not.toContain(
    "synthetic-private-token",
  );
});
it("keeps managed MCP revisions after native edits/restarts and never resurrects deleted initial registrations", () => {
  const f = fixture(),
    path = join(f.home, ".codex/config.toml");
  writeFileSync(path, '[mcp_servers.fixture]\ncommand="first"\n');
  const service = f.service();
  service.refresh();
  const original = f.mcp.list()[0]!,
    value = f.mcp.resolve(original.id, 1);
  f.mcp.save({ ...value, revision: 2, name: "Managed edit" }, 1);
  writeFileSync(path, '[mcp_servers.fixture]\ncommand="changed"\n[mcp_servers.later]\ncommand="not-imported"\n');
  f.service().refresh();
  expect(f.mcp.list()).toEqual([expect.objectContaining({ name: "Managed edit", revision: 2 })]);
  f.mcp.remove(original.id, () => {});
  f.service().refresh();
  expect(f.mcp.list()).toEqual([]);
});
it("discovers new Skill references and top-level symlinks while enforcing the existing interior boundary", () => {
  const f = fixture(),
    outside = join(f.root, "original"),
    reference = join(f.home, ".agents/skills/link");
  skill(outside, "linked-skill");
  symlinkSync(outside, reference);
  const service = f.service();
  service.refresh();
  const original = f.skills.list()[0]!;
  expect(original.sourceRoot).toBe(reference);
  f.skills.remove(original.id, () => {});
  skill(join(f.home, ".agents/skills/new"), "new-skill");
  const invalid = join(f.home, ".agents/skills/escape");
  skill(invalid, "escape-skill");
  symlinkSync(join(outside, "SKILL.md"), join(invalid, "outside.md"));
  const status = f.service().refresh();
  expect(f.skills.list()).toEqual([expect.objectContaining({ name: "new-skill" })]);
  expect(status.items).toContainEqual(
    expect.objectContaining({
      id: nativeResourceId("skills", join(f.home, ".agents/skills"), "escape"),
      outcome: "unsupported",
    }),
  );
});
it("keeps deleted automatic sources ignored across restart and restores with a fresh identity", () => {
  const f = fixture();
  const path = join(f.home, ".agents/skills/fixture");
  skill(path, "fixture-skill");
  f.service().refresh();
  const original = f.skills.list()[0]!;
  f.skills.remove(original.id, () => {});
  expect(f.service().refresh().items).toContainEqual(expect.objectContaining({ id: original.id, outcome: "ignored" }));
  expect(f.skills.list()).toEqual([]);
  f.service().restoreSkill(original.id);
  const restored = f.skills.list()[0]!;
  expect(restored.id).not.toBe(original.id);
  expect(restored.sourceRoot).toBe(path);
  expect(f.skills.isDeleted(original.id)).toBe(true);
  expect(() => f.service().restoreSkill(original.id)).toThrow();
  f.skills.remove(restored.id, () => {});
  f.service().restoreSkill(restored.id);
  expect(f.skills.list()[0]?.id).not.toBe(restored.id);
  expect(readFileSync(join(path, "SKILL.md"), "utf8")).toContain("Original");
});
it("records absent and malformed sources without blocking startup or copying parser diagnostics", () => {
  const f = fixture();
  writeFileSync(join(f.home, ".codex/config.toml"), 'synthetic-secret = "unterminated');
  expect(f.service().refresh().sources).toEqual(
    expect.arrayContaining([
      { source: "codex", state: "unreadable" },
      { source: "claude", state: "missing" },
    ]),
  );
  expect(readFileSync(join(f.directory, "native-resource-discovery.json"), "utf8")).not.toContain("synthetic-secret");
  rmSync(f.home, { recursive: true });
  expect(() => f.service().refresh()).not.toThrow();
});
it("rejects unsupported transport/restrictions and missing variables; data defaults stay literal", () => {
  const id = (key: string) => nativeResourceId("claude", "/synthetic", key);
  const result = parseNativeMcp(
    JSON.stringify({
      mcpServers: {
        missing: { command: "runner", env: { KEY: "${ABSENT}" } },
        fallback: { command: "runner", args: ["${ABSENT:-literal;$(must-not-run)}"] },
        sse: { type: "sse", url: "https://example.test" },
      },
    }),
    "claude",
    id,
    {},
  );
  expect(result[0]?.reason).toBe("missing-variable");
  expect(result[1]?.value).toMatchObject({ args: ["literal;$(must-not-run)"] });
  expect(result[2]?.reason).toBe("unsupported");
  expect(
    parseNativeMcp(
      '[mcp_servers.restricted]\nurl="https://example.test"\ndisabled_tools=["hidden"]',
      "codex",
      id,
      {},
    )[0]?.reason,
  ).toBe("unsupported");
});
it("uses only own string environment values and never treats prototype properties as variables", () => {
  const env = Object.assign(Object.create({ PROTO_TOKEN: "inherited-marker" }), {
    OWN_TOKEN: "owned-marker",
  }) as NodeJS.ProcessEnv;
  const id = (key: string) => nativeResourceId("claude", "/synthetic", key);
  const claude = parseNativeMcp(
    JSON.stringify({
      mcpServers: {
        inherited: { command: "runner", args: ["${PROTO_TOKEN}"] },
        fallback: { command: "runner", args: ["${constructor:-literal-default}"] },
        owned: { command: "runner", env: { TOKEN: "${OWN_TOKEN}" } },
      },
    }),
    "claude",
    id,
    env,
  );
  expect(claude[0]?.reason).toBe("missing-variable");
  expect(claude[1]?.value).toMatchObject({ args: ["literal-default"] });
  expect(claude[2]?.value).toMatchObject({ env: { TOKEN: "owned-marker" } });
  const codex = parseNativeMcp(
    '[mcp_servers.inherited]\ncommand="runner"\nenv_vars=["PROTO_TOKEN"]\n[mcp_servers.web]\nurl="https://example.test"\nbearer_token_env_var="PROTO_TOKEN"',
    "codex",
    id,
    env,
  );
  expect(codex.map((item) => item.reason)).toEqual(["missing-variable", "missing-variable"]);
  const special = Object.create(null) as NodeJS.ProcessEnv;
  special.__proto__ = "own-value";
  expect(
    parseNativeMcp('[mcp_servers.guard]\ncommand="runner"\nenv_vars=["__proto__"]', "codex", id, special)[0]?.reason,
  ).toBe("invalid");
});
