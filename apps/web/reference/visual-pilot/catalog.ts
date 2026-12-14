export type Engine = "Codex" | "Claude";
export type EngineStatus = "可用" | "登录过期" | "配置异常" | "未验证";
export interface Profile {
  id: string;
  engine: Engine;
  name: string;
  model: string;
  effort: string;
  address: string;
  auth: string;
  keyConfigured: boolean;
  status: EngineStatus;
}
export const engines: Engine[] = ["Codex", "Claude"];
export const engineDefaults = {
  Codex: {
    model: "GPT-6.2 Astra",
    address: "https://codex.example.invalid/v1",
    auth: ["API Key", "无认证", "ChatGPT 登录"],
  },
  Claude: { model: "Claude Sonnet", address: "https://claude.example.invalid", auth: ["API Key", "静态 Bearer"] },
};
export const chatgptAddress = "https://chatgpt.com/backend-api/codex";
export function profileDraft(engine: Engine): Profile {
  const preset = engineDefaults[engine];
  return {
    id: "",
    name: "",
    engine,
    model: preset.model,
    address: preset.address,
    auth: preset.auth[0],
    effort: "引擎默认",
    status: "未验证",
    keyConfigured: false,
  };
}
export const exampleProfiles: Profile[] = [
  { ...profileDraft("Codex"), id: "team", name: "团队开发", status: "可用", keyConfigured: true },
  {
    ...profileDraft("Codex"),
    id: "local",
    name: "本地开发",
    status: "登录过期",
    auth: "ChatGPT 登录",
    address: chatgptAddress,
  },
  { ...profileDraft("Claude"), id: "claude", name: "文档协作", status: "配置异常" },
  { ...profileDraft("Claude"), id: "claude-test", name: "开发试用", status: "未验证" },
];

export type ResourceKind = "Skills" | "MCP";
export interface Resource {
  id: string;
  kind: ResourceKind;
  name: string;
  detail: string;
  path?: string;
  config?: Record<string, unknown>;
}
export const resourcesFixture: Resource[] = [
  { id: "route", kind: "Skills", name: "路由检查", detail: "核对重定向和语言参数", path: "~/work/skills/routes" },
  { id: "release", kind: "Skills", name: "发布核对", detail: "记录测试和发布步骤", path: "~/work/skills/release" },
  { id: "review", kind: "Skills", name: "文案审阅", detail: "统一面向使用者的措辞", path: "~/work/skills/wording" },
  {
    id: "docs",
    kind: "MCP",
    name: "文档索引",
    detail: "查找文档站索引",
    config: { command: "example-docs", args: ["--stdio"] },
  },
  {
    id: "tasks",
    kind: "MCP",
    name: "任务面板",
    detail: "读取示例任务",
    config: { url: "https://tasks.example.invalid/mcp" },
  },
];

export function parseMcp(raw: string) {
  const parsed: unknown = JSON.parse(raw);
  const object = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  if (!object(parsed)) throw new Error("请输入一个配置对象。");
  const definitions = object(parsed.mcpServers) ? parsed.mcpServers : parsed;
  const entries = Object.entries(definitions);
  if (
    !entries.length ||
    entries.some(([name, config]) => !name.trim() || !object(config) || (!config.command && !config.url))
  ) {
    throw new Error("每项 MCP 配置需要名称及 command 或 url。");
  }
  return entries as [string, Record<string, unknown>][];
}

export function localId() {
  return crypto.randomUUID();
}
