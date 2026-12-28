export type Person = {
  id: string;
  name: string;
  avatar: string;
  kind: "person" | "agent";
  assistant?: boolean;
  offline?: boolean;
};

export type Delivery = { member: string; status: "完成" | "等待审批" | "离线" | "执行中" };
export type ChatMessage = {
  id: string;
  from?: string;
  text: string;
  at: number;
  quote?: { id: string; author: string; text: string };
  deliveries?: Delivery[];
  recipients?: string[];
  pathCount?: number;
  knowledge?: string[];
  attachments?: string[];
};

export type Group = {
  id: string;
  name: string;
  members: Person[];
  messages: ChatMessage[];
  unread?: number;
  pinned?: boolean;
  muted?: boolean;
  paused?: boolean;
  archived?: boolean;
  activity?: Delivery[];
  routing?: "仅 @ 指派" | "助理分派";
};

export const self: Person = { id: "self", name: "我", kind: "person", avatar: "🐼" };
const documenter: Person = { id: "docs", name: "文档助手", kind: "agent", avatar: "🦊", assistant: true };
const testing: Person = { id: "test", name: "测试助手", kind: "agent", avatar: "🐱" };
const release: Person = { id: "release", name: "发布助手", kind: "agent", avatar: "🐧" };
const designer: Person = { id: "designer", name: "设计助手", kind: "agent", avatar: "🐨" };
const builder: Person = { id: "build", name: "构建助手", kind: "agent", avatar: "🐶", offline: true };

const date = (day: number, time: string) => new Date(`2026-12-${day}T${time}:00`).getTime();
const message = (id: string, from: Person | undefined, day: number, time: string, text: string): ChatMessage => ({
  id,
  from: from?.id,
  at: date(day, time),
  text,
});
const overview = message(
  "doc-plan",
  documenter,
  27,
  "10:43",
  "我会整理迁移清单。导航、登录和移动端各分一项，先核对能直接复用的页面。",
);
const longReply = `本轮核对了 **12 条链接**，有 2 条仍需确认。

| 区域 | 结果 |
| --- | --- |
| 导航与登录 | 通过 |
| 灰度说明 | 待补两处交叉链接 |

### 需要补充

1. 发布页缺少回滚入口说明。
2. 首页的“配置示例”仍指向旧目录。

可以先复用当前资源索引，并对短窗进行一次独立复查。

\`\`\`text
docs/guide/release-checklist.md
docs/guide/rollback.md
\`\`\`

### 下一轮建议

- 核对目录和正文标题在浅色、深色下是否一致。
- 用未登录状态打开引导入口，确认提示可理解。
- 检查旧跳转的锚点，在帮助页保留一条清晰的回退路径。
- 提交前补齐变更记录，确认待处理事项已分派给负责人。
- 将短窗检查拆成输入焦点、引用跳转和群成员三个项目，各自留一份简短证据。
- 收尾时重新核对两处交叉链接，记录能够人工回退到上一版本的路径。`;

export const groupsFixture: Group[] = [
  {
    id: "docs",
    name: "文档站协作",
    members: [self, documenter, testing, designer, release],
    pinned: true,
    routing: "助理分派",
    messages: [
      message("doc-request", self, 27, "10:42", "先把迁移清单理一下。文档站上线前，导航、登录和移动端都需要复查。"),
      overview,
      message("doc-detail", documenter, 27, "10:44", "我把核对项放进了发布清单，测试助手可以直接对照。"),
      message("doc-system", undefined, 28, "09:04", "测试助手已加入群聊"),
      {
        ...message("doc-quote", self, 28, "09:10", "@测试助手 按这份清单再查一遍旧链接，重点看发布说明和移动端。"),
        quote: { id: overview.id, author: documenter.name, text: overview.text },
      },
      {
        ...message(
          "doc-result",
          testing,
          28,
          "09:13",
          "核对了 **12 条旧链接**。导航和登录都正常，发布说明还有两处交叉链接需要补充。",
        ),
        deliveries: [{ member: "test", status: "完成" }],
      },
      {
        ...message("doc-next", documenter, 28, "09:18", "@发布助手 请核对回滚说明里的链接。我会同时补齐发布清单。"),
        recipients: ["release"],
      },
    ],
    activity: [
      { member: "docs", status: "执行中" },
      { member: "release", status: "执行中" },
    ],
  },
  {
    id: "release",
    name: "客户端发布复查",
    members: [self, release, testing, builder],
    unread: 3,
    routing: "仅 @ 指派",
    messages: [
      message("release-open", self, 28, "08:51", "@发布助手 核对安装包和更新清单。"),
      {
        ...message("release-approval", release, 28, "09:05", "校验清单已准备好，发布步骤正在等待审批。"),
        deliveries: [
          { member: "release", status: "等待审批" },
          { member: "build", status: "离线" },
          { member: "test", status: "完成" },
        ],
      },
    ],
    activity: [
      { member: "release", status: "等待审批" },
      { member: "build", status: "离线" },
    ],
  },
  {
    id: "design",
    name: "设计交接与短窗口及键盘路径的上线前联合复查",
    members: [self, designer, documenter],
    muted: true,
    paused: true,
    unread: 2,
    routing: "仅 @ 指派",
    messages: [
      message("design-open", designer, 27, "16:22", "反馈已经整理，明天再核对紧凑布局。"),
      message("design-end", documenter, 27, "16:26", "收到，窄窗和键盘路径会一起检查。"),
    ],
  },
  {
    id: "long",
    name: "发布手册校核",
    members: [self, testing, documenter],
    routing: "仅 @ 指派",
    messages: [
      message("long-ask", self, 27, "15:05", "把发布说明的核对结果整理成一份检查记录。"),
      message("long-answer", testing, 27, "15:14", longReply),
    ],
  },
  {
    id: "empty",
    name: "新项目筹备",
    members: [self, testing],
    routing: "仅 @ 指派",
    messages: [],
  },
];

export const privatePaths = ["docs/guide/release-checklist.md", "docs/guide/rollback.md", "src/workbench/groups"];
export const knowledgeFixture = ["发布检查清单", "工作台迁移指南", "短窗验收记录"];

export function personFor(group: Group, id?: string) {
  return group.members.find((member) => member.id === id);
}

export function clock(at: number) {
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
}
