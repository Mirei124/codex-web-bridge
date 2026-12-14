export type Kind = "user" | "reply" | "tool" | "interaction";

export interface Event {
  id: string;
  turn: number;
  kind: Kind;
  at: number;
  text: string;
  duration?: number;
  command?: string;
  result?: string;
  exitCode?: number;
}

export interface Chat {
  id: string;
  title: string;
  group?: string;
  agent?: string;
  cwd: string;
  events: Event[];
}

export const copyText = (text: string) => navigator.clipboard.writeText(text);
export const defaultChatId = "redirect";
export const label: Record<Kind, string> = { user: "用户输入", reply: "模型回答", tool: "工具", interaction: "交互" };
export const toolCode = 'redirect(withLocale("/help", locale));';
export const chats: Chat[] = [
  {
    id: defaultChatId,
    title: "那条被重定向的链接",
    group: "文档站改版",
    cwd: "~/work/docs-site",
    events: [
      {
        id: "u1",
        kind: "user",
        turn: 1,
        at: 38574,
        text: "旧版帮助中心跳到了首页。帮我找出重定向在哪儿改的，先别提交。",
      },
      {
        id: "t1",
        kind: "tool",
        turn: 1,
        at: 38582,
        duration: 5,
        text: "搜索帮助中心入口",
        command: "rg -n /help src/",
        result: "src/routes.ts:24",
      },
      { id: "t2", kind: "tool", turn: 1, at: 38587, duration: 5, text: "读取路由规则", result: toolCode },
      {
        id: "t3",
        kind: "tool",
        turn: 1,
        at: 38592,
        duration: 2,
        text: "检查 Git 工作树",
        command: "git status --short -- src/routes.ts",
        result: " M src/routes.ts",
        exitCode: 0,
      },
      {
        id: "r1",
        kind: "reply",
        turn: 1,
        at: 38594,
        duration: 3,
        text: "找到原因了。旧入口使用同一条规则，缺省语言会把它带回首页。\n\n我把改动限制在 `src/routes.ts`。现在旧入口会进入帮助中心，并**保留已有语言参数**。\n\n`pnpm test routes` 通过 3 项，未提交改动。",
      },
      { id: "u2", kind: "user", turn: 2, at: 38702, text: "看看旧链接没有语言参数时会怎样。" },
      { id: "r2", kind: "reply", turn: 2, at: 38714, text: "旧链接仍会打开帮助中心。没有语言参数时使用站点默认语言。" },
    ],
  },
  { id: "navigation", title: "整理首页导航文案", group: "文档站改版", cwd: "~/work/docs-site", events: [] },
  { id: "release", title: "核对发布清单", cwd: "~/work/release", events: [] },
  { id: "test", title: "测试环境初始化", cwd: "~/work/tests", events: [] },
];

export const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19);
