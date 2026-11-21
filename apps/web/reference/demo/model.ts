export type Page = "assistant" | "project" | "group" | "cron" | "devices" | "library" | "agents" | "settings";
export type Agent = {
  id: string;
  name: string;
  role: string;
  projectId: string;
  readonly engine: string;
  model: string;
  color: string;
  initials: string;
  prompt: string;
  memory: string;
  skills?: string[];
  mcpServers?: string[];
};
export type Project = { id: string; name: string; device: string; directory: string; archived?: boolean };
export type Message = { id: string; author: string; text: string; time: string; tool?: string };
export type Conversation = {
  id: string;
  title: string;
  projectId: string;
  readonly agentId: string;
  readonly engine?: string;
  requiresNewSession?: boolean;
  mode: string;
  messages: Message[];
};
export type Job = {
  id: string;
  agentId: string;
  conversationId: string;
  text: string;
  status: "running" | "queued" | "done" | "cancelled";
  source: string;
};
export type Schedule = {
  id: string;
  name: string;
  expression: string;
  agentId: string;
  enabled: boolean;
  lastRun: string;
  history: string[];
};
export type DemoState = {
  version: 1;
  projects: Project[];
  agents: Agent[];
  conversations: Conversation[];
  jobs: Job[];
  schedules: Schedule[];
  groupMode: "mention" | "assistant";
  theme: "light" | "dark";
  approval: "pending" | "approved" | "declined";
  deviceOnline: boolean;
};
export const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
export const time = () => new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
export const message = (author: string, text: string, tool?: string): Message => ({
  id: uid(),
  author,
  text,
  time: time(),
  tool,
});
export const initialState: DemoState = {
  version: 1,
  projects: [
    { id: "website", name: "个人网站重构", device: "MacBook Pro", directory: "~/Projects/personal-site" },
    { id: "bridge", name: "Agent 工作台", device: "Dev Server", directory: "/home/dev/agent-workspace" },
    { id: "research", name: "产品灵感研究", device: "MacBook Pro", directory: "~/Documents/research" },
  ],
  agents: [
    {
      id: "assistant",
      name: "个人助理",
      role: "协调、分派与汇总",
      projectId: "global",
      engine: "Claude",
      model: "默认模型",
      color: "violet",
      initials: "✳",
      prompt: "你是我的个人助理。了解各项目进展，协调合适的 Agent，汇总结果；不直接承担具体业务执行。",
      memory:
        "# 长期记忆\n\n- 用户主要通过项目管理多个设备上的 Agent。\n- 沟通使用中文，汇报时优先说明结果和待确认事项。\n- 同一 Agent 串行处理调用。",
    },
    {
      id: "lin",
      name: "小林",
      role: "前端工程师",
      projectId: "website",
      engine: "Codex",
      model: "默认模型",
      color: "blue",
      initials: "林",
      prompt: "你是一名前端工程师，负责个人网站的页面结构、组件和可访问性。先理解现有设计，再做最小且完整的改动。",
      memory: "# 长期记忆\n\n- 网站采用简洁的内容布局。\n- 桌面与移动端保持内容一致。\n- 组件需要支持键盘操作。",
    },
    {
      id: "chen",
      name: "阿辰",
      role: "产品设计师",
      projectId: "website",
      engine: "Claude",
      model: "默认模型",
      color: "amber",
      initials: "辰",
      prompt: "你是一名产品设计师，关注信息层级、内容表达和交互一致性。提出方案时解释用户价值。",
      memory: "# 长期记忆\n\n- 避免不必要的视觉装饰。\n- 主要展示项目案例与个人经历。",
    },
    {
      id: "xu",
      name: "小许",
      role: "后端工程师",
      projectId: "bridge",
      engine: "Codex",
      model: "默认模型",
      color: "green",
      initials: "许",
      prompt: "你是后端工程师，负责远端运行服务与可靠的数据协议。明确错误和恢复语义。",
      memory: "# 长期记忆\n\n- 远端连接断开不等于执行已停止。\n- 定时能力统一接入 cron。",
    },
  ],
  conversations: [
    {
      id: "home",
      title: "今天的工作安排",
      projectId: "global",
      agentId: "assistant",
      mode: "结构化",
      messages: [
        message("user", "帮我看看各个项目的进展，整理一下接下来需要我确认的事。"),
        message(
          "assistant",
          "你的几个项目都在有序推进。小林正在完善个人网站，阿辰已经准备好首页的布局建议。\n\n目前有一项需要你确认：是否允许小林运行网站的构建检查？确认后，他会继续验证页面。\n\nAgent 工作台的接口方案已由小许完成初步梳理，你可以稍后到项目里查看。",
          "读取 3 个项目 · 汇总 3 位 Agent 状态",
        ),
      ],
    },
    {
      id: "site-chat",
      title: "首页布局与组件整理",
      projectId: "website",
      agentId: "lin",
      mode: "结构化",
      messages: [
        message("user", "整理首页的内容层级，先把最近的项目案例放到更明显的位置。"),
        message(
          "lin",
          "我会先检查现有页面结构，再调整项目案例区的布局。阿辰提供的设计建议会作为参考。",
          "read_file · src/pages/home.tsx",
        ),
      ],
    },
    {
      id: "design-chat",
      title: "首页设计方向",
      projectId: "website",
      agentId: "chen",
      mode: "结构化",
      messages: [
        message("chen", "建议用内容引导阅读：个人介绍保持简短，项目案例直接展示结果。我们可以在群聊里和小林一起确认。"),
      ],
    },
    {
      id: "bridge-chat",
      title: "远端服务接口讨论",
      projectId: "bridge",
      agentId: "xu",
      mode: "结构化",
      messages: [
        message(
          "xu",
          "已经整理出设备连接、会话恢复和串行队列的接口边界。下一步需要确认断连后的展示方式。",
          "write_file · docs/remote-api.md",
        ),
      ],
    },
    {
      id: "group",
      title: "网站协作讨论",
      projectId: "website",
      agentId: "lin",
      mode: "群聊",
      messages: [
        message("user", "我们一起把首页方案对齐一下，优先让访客看懂我做过的项目。"),
        message("chen", "我建议把项目案例放在简介之后。每个案例展示背景、我的职责和最终结果，先让内容建立可信度。"),
        message(
          "lin",
          "可以，我会按这个结构调整组件。先保留两列案例布局，窄屏自然变成一列。",
          "方案已对齐 · 等待用户确认",
        ),
      ],
    },
  ],
  jobs: [],
  schedules: [
    {
      id: "memory",
      name: "整理 Agent 长期记忆",
      expression: "0 22 * * *",
      agentId: "assistant",
      enabled: true,
      lastRun: "昨天 22:00",
      history: ["昨天 22:00 · 已完成 · 整理长期记忆"],
    },
    {
      id: "report",
      name: "每日项目进展汇报",
      expression: "0 9 * * 1-5",
      agentId: "assistant",
      enabled: true,
      lastRun: "今天 09:00",
      history: ["今天 09:00 · 已完成 · 汇总项目进展"],
    },
    {
      id: "review",
      name: "每周代码检查",
      expression: "0 16 * * 5",
      agentId: "xu",
      enabled: false,
      lastRun: "尚未运行",
      history: [],
    },
  ],
  groupMode: "mention",
  theme: "light",
  approval: "pending",
  deviceOnline: true,
};
export function enqueue(state: DemoState, job: Omit<Job, "status">, priority = false): DemoState {
  const busy = state.jobs.some((item) => item.agentId === job.agentId && item.status === "running");
  const next: Job = { ...job, status: busy ? "queued" : "running" };
  const jobs = [...state.jobs];
  const firstWaiting = priority
    ? jobs.findIndex((item) => item.agentId === job.agentId && item.status === "queued")
    : -1;
  if (firstWaiting >= 0) jobs.splice(firstWaiting, 0, next);
  else jobs.push(next);
  return { ...state, jobs };
}
export function finishJob(state: DemoState, id: string, cancelled = false): DemoState {
  const job = state.jobs.find((item) => item.id === id);
  if (!job || !["running", "queued"].includes(job.status)) return state;
  let jobs = state.jobs.map((item) =>
    item.id === id ? { ...item, status: cancelled ? ("cancelled" as const) : ("done" as const) } : item,
  );
  if (job.status === "running") {
    const next = jobs.find((item) => item.agentId === job.agentId && item.status === "queued");
    if (next) jobs = jobs.map((item) => (item.id === next.id ? { ...item, status: "running" as const } : item));
  }
  return { ...state, jobs };
}
