# 代码结构与前端设计调整建议（2026-11-21）

本文是对当前仓库（基于 `0eb3401`）的架构/前端审查结论与改进任务书，供后续编码 Agent
按批次实施。审查范围：`apps/web/src/workbench`、`apps/server/src/runtime`、
`packages/workbench-host`、各 feature client、样式组织与构建产物。

这是**结构性重构**，不是功能开发。所有产品行为、协议语义和既有验收结论必须保持不变。

## 总体约束（每一批都适用）

- 遵守根 `AGENTS.md` 全部规则。小而独立的绿色检查点逐个提交；不提交半成品。
- 不改变任何产品规则与运行语义：意图/回执/未知核对门禁、CAS revision、严格生命周期、
  同 Agent 串行、浏览器租约与原生视图边界（rail+sidebar 共 246px 契约）、凭据不进 renderer。
- 重构批次不顺带加功能、不顺带改文案或交互，除非该批明确要求。
- 每批完成后：相关 `pnpm -r test` 范围、`pnpm -r typecheck`、`pnpm format:check` 通过；
  涉及界面的批次另做真实浏览器（Chromium fixture 或 Dashboard）浅/深主题与窄屏核对，
  确认无横向溢出、无 console error。验收方式参考 `docs/implementation/trial-refinement.md` 的既有标准。
- 不引入新的运行时依赖，除非本文明确允许；本仓库对依赖有固定 hash 审查纪律。

## 现状诊断摘要

| 问题                                                                                                                                                                                      | 位置与证据                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 导航是 19 值字符串 `mode` useState，无 URL 路由；刷新回 welcome、后退无效、无深链                                                                                                         | `apps/web/src/workbench/Workbench.tsx:137`                                                                                    |
| `setMode` 里混入浏览器面板 `leave()` 与 epoch 守卫，导航与浏览器生命周期耦合                                                                                                              | `Workbench.tsx:157` 附近                                                                                                      |
| Workbench.tsx 1128 行，顶层手工 `new XxxClient(bridge)` 约 20 个并逐层传 props                                                                                                            | `Workbench.tsx` 整体                                                                                                          |
| 各 feature client 重复实现同一套 store/草稿/CAS/未知回执门禁                                                                                                                              | `features/resources/client.ts`(593 行)、`features/browser/client.ts`(550)、`features/engine-configurations/client.ts`(472) 等 |
| 选型为 shadcn/ui + Tailwind（已装 Tailwind 4），但实际 `components/ui` 只有 5 个组件，feature 零 utility class，样式集中在单个 3847 行 `workbench.css`，颜色/尺寸为字面量                 | `apps/web/src/workbench/workbench.css`、`components/ui/`                                                                      |
| 大 feature 组件：`features/devices/workspace.tsx` 1035 行 27 个 useState、`features/groups-page.tsx` 878、`features/engine-configurations.tsx` 765；构建有大 chunk 警告，无路由级代码分割 | 对应文件                                                                                                                      |
| 服务端中枢过大：`apps/server/src/runtime/service.ts` 2282 行、`runtime/remotes/service.ts` 1859、`runtime/api.ts` 804；`packages/workbench-host/src/api-client.ts` 1090                   | 对应文件                                                                                                                      |
| `apps/web/src/demo/Demo.tsx` 2664 行参考代码住在生产 src 树内                                                                                                                             | `apps/web/src/demo/`                                                                                                          |

## 批次 R1：样式体系定向（优先级最高，先于前端精调推进）

决定已选 shadcn/ui 方向，本批把它落实为可执行约定：

1. 建立 token 层：把 `docs/design/dashboard-layout-2026-11-19.md` 中的颜色
   （`#faf9f6`、`#f3f4f6`、`#e5e7eb` 等）与尺寸常量（50px rail、260px sidebar、246px
   原生浏览器边界、760px 阅读宽度）收敛为 CSS custom properties，并接入 Tailwind 4
   theme。`workbench.css` 中对应字面量替换为 token 引用；深色沿用现有主题体系，不改变
   最终渲染值（可用浅/深截图对比核对）。
2. 补齐当前 UI 实际需要的 shadcn/ui 组件：Dialog、Tabs、Select、Tooltip、DropdownMenu、
   ScrollArea（按现有 `components/ui/button.tsx` 的引入方式，radix 原语按需加入
   `apps/web/package.json`；这是本文唯一允许的新依赖类别，版本固定）。本批只引入组件，
   替换现有自绘实现可分散到后续触碰相应页面的批次。
3. 定下并写入 `docs/engineering-conventions.md`：新前端代码使用 Tailwind utilities 与
   shadcn 组件；`workbench.css` 冻结为只删不增；feature 迁移时将其样式就近拆分或改为
   utilities。不要求一次性迁移 3847 行。
4. 禁止回归项：原生浏览器模式的预留宽度/坐标与 browser 模式排除圆角边距的现状不动。

验收：浅/深主题、1440×960 与 360px 窄屏实际截图与现状一致（token 替换不改变视觉）；
axe 扫描不低于现状（0 违规）。

## 批次 R2：导航路由化与导航控制器

1. 把 `mode` + `selectedProject`/`selectedGroup`/会话选择等并列 useState 收敛为一个
   discriminated union 路由状态（如 `{kind:"conversation", conversationId}`、
   `{kind:"project", projectId}`…），消灭非法组合。
2. 做 hash 路由双向映射（自实现即可，不引入 react-router）：路由状态 ↔ `location.hash`，
   支持刷新回到原页面、浏览器前进/后退、可复制的深链。Electron 与 Dashboard 共用；
   Dashboard 的单资产服务与 SEA 内嵌不受影响（hash 不参与服务端路由）。
   深链落在已不存在的实体时回落 welcome 并提示，不自动创建任何东西。
3. 抽出导航控制器：浏览器面板 `leave()` 与 epoch 守卫从 `setMode` 移入控制器的
   "导航守卫"钩子；守卫失败保持现页并显示现有 `navigationError` 行为。窄屏自动收起
   sidebar 的行为保留。
4. 路由状态里只放标识符，绝不放草稿内容、凭据或回执正文。

验收：既有 Web 测试全绿；新增路由映射单测（每个 kind 往返、非法 hash 回落）；真实浏览器
核对刷新/后退/深链三件事，以及浏览器面板打开时切换页面仍先 `leave()` 成功再切换。

## 批次 R3：客户端装配容器（composition root 收缩）

1. 新建 `WorkbenchClients` 容器：一次性构造现有约 20 个 `XxxClient`，通过 React Context
   提供；bridge 变更时整体重建（语义与现在逐个 `useMemo([bridge])` 等价）。
2. 各 feature 页面改为从 context 取自己的 client；`Workbench.tsx` 收缩为壳层（rail、
   sidebar、路由分发），目标 300 行以内。props 只保留真正的跨 feature 协调参数。
3. `clientKind`（electron/dashboard）与能力差异（如 Dashboard 无"本机服务"入口、浏览器
   只读状态）保持显式传递，不在 context 里做隐式探测。
4. 本批不改任何 client 内部实现，纯搬装配位置。

验收：Web 全量测试与两类构建通过；真实浏览器抽查每个页面可达、草稿跨页面保留行为不变。

## 批次 R4：意图-回执 store 基类去重

这是产品核心纪律的收口，收益最大也最需谨慎：

1. 从现有 client 中提炼共享基础设施（建议放 `apps/web/src/workbench/store/` 或
   `packages/workbench-host`）：订阅/快照 store、草稿保留、CAS revision 提交、
   未知回执（unknown-intent）只读核对与显式放弃门禁、错误态。形如
   `IntentStore<TDraft, TReceipt>`。
2. 对基类单独编写完备单测：丢 ACK 保持 pending 不重放、重复提交拒绝、未知只读核对、
   显式放弃产生新 identity 而保留原意图、CAS 旧版本冲突。以现有各 client 测试中的
   同类断言为蓝本。
3. 逐个迁移 client（每个一个检查点）：resources、engine-configurations、browser、
   quick-conversation、preferences……迁移时保留该 client 的既有测试原样通过，
   作为行为未变的证据；只删被基类覆盖的重复实现。
4. 任一 client 行为与基类有真实差异时，在子类显式覆盖并注明，不为了去重改语义。

验收：每个迁移检查点上，该 feature 原测试零修改通过（测试若必须改，说明行为变了，退回）。

## 批次 R5：大组件拆分与路由级代码分割

1. 对 R2 的每个路由页面做 `React.lazy` + Suspense 分割；确认构建大 chunk 警告消除或
   显著缓解。Dashboard 内嵌 SEA 的资产图（`apps/dashboard/src/assets.ts` 的校验）需要
   同步支持多 chunk，不得为绕过校验而内联。
2. 拆分三个最大 feature 组件：`devices/workspace.tsx`、`groups-page.tsx`、
   `engine-configurations.tsx`，按容器（client 接线）/展示（纯 props）分层，页面级
   useState 下放到就近子组件。
3. 顺带把被触碰组件的样式按 R1 约定迁出 `workbench.css`。

验收：构建产物 chunk 列表记录在提交信息或本文件附注；界面真实核对涉及页面交互不变。

## 批次 R6：服务端与共享包的增量拆分规则

不做激进重写，定规则并做首批搬迁：

1. 在 `docs/engineering-conventions.md` 增加规则：`runtime/service.ts`、
   `runtime/remotes/service.ts`、`runtime/api.ts`、`workbench-host/api-client.ts`
   四个文件**只减不增**——新 feature 一律独立模块 + 装配处注册（现有范例：
   `conversation-titles.ts`、`remotes/api.ts`、`browser/`、`cron/` 目录）。
2. 首批搬迁各选 1–2 个内聚片段（例如 service.ts 中的 Agent 文件编排、api.ts 中某组
   路由、api-client.ts 中某个 feature 的方法群）作为样板，验证搬迁手法与测试覆盖方式；
   后续在触碰相应区域时按规则持续搬。
3. 搬迁不改导出契约与错误类型；`RuntimeServiceEvent` 路由继续走
   `runtimeServiceEventConversationId`（AGENTS.md 规则）。

## 批次 R7：Demo 参考代码隔离

1. 确认 `apps/web/src/demo`（含 2664 行 `Demo.tsx`）不进入生产 bundle 后，将其移出
   `src`（建议 `references/demo-ui/` 或 `apps/web/reference/`），保留 `dev:demo` 入口
   可运行；相应调整 vite mode 配置与 tsconfig include。
2. `docs/README.md` / `docs/product/demo-implementation.md` 中的路径引用同步更新。
3. 若移动成本高于收益，可降级为：从默认 typecheck/测试范围排除并在目录 README 标注
   仅参考。二选一，说明理由。

## 低优先：契约校验样板收敛

`packages/runtime-core` 各 `*-contracts.ts` 的手写严格校验（多余字段 400）保留手写路线，
**不引入 zod 等 schema 依赖**（SEA 体积与依赖审查成本）。可在 runtime-core 内抽一个小的
仓库自有校验工具（必填/类型/多余字段拒绝），新契约使用，旧契约触碰时迁移。

## 明确不做

- 不合并 monorepo 分层；apps 薄、packages 承载契约与运行时的结构保留。
- 不引入全局状态库（redux/zustand 等）；现有 client+`useSyncExternalStore` 模式保留。
- 不动浏览器原生视图契约、人工接管门禁、Dashboard 只读浏览器边界。
- 不重打包装产物；本计划完成不代表 AppImage/SEA 已含新代码（按既有规则需重新构建）。
- Memory 整理/上下文注入、子话题等后置项不因重构顺带启动。

## 实施顺序与交接

建议顺序 R1 → R2 → R3 → R4 → R5 → R6 → R7；R6 的"只减不增"规则可在 R1 时先写入
conventions 立即生效。每批一个或多个独立提交，完成后在本文件追加该批的检查点哈希与
验收摘要（格式参考 `trial-refinement.md`），不改写上文诊断。

## R1 验收记录（2026-11-21）

完成检查点：`5dfdd2e`（theme/layout tokens）、`c445c0a`（六种 shadcn 原语与增量结构规则）。

- `tokens.css` 收口原有浅/深语义色、剩余固定状态色/阴影，以及 rail 50px、普通 sidebar
  260px、原生浏览器边界 246px、会话阅读宽度 760px；Tailwind 4 使用同一 token 映射。
  设计参考的 `#f3f4f6` / `#e5e7eb` 单独保留，未将现有 `#eef0f3` / `#e3e5e9`
  表面或线条改色。`workbench.css` 只做变量搬迁与等值替换，选择器和断点不变。
- 按现有 Button 的 Radix + forwardRef + `cn` 方式引入 Dialog、Tabs、Select、Tooltip、
  DropdownMenu、ScrollArea；来源与本地适配记在 components README。本批不替换现有控件。
  仅新增六个精确版本的 Radix 直接依赖；旧 lockfile packages/snapshots 零修改、零删除，
  新增各 43 项，重复 YAML key、snapshot 引用闭包与 frozen install 均通过。
- 新前端 Tailwind/shadcn、`workbench.css` 只删不增，以及 R6 四个服务/共享中枢只减不增
  已写入 engineering conventions；R6 的首批代码搬迁仍待后续批次。
- Node `24.22.3` 下 Web 全量 **294/294**、全仓 `pnpm -r typecheck`、
  `pnpm format:check`、Web 生产构建通过。构建仍有既有大 chunk 警告，留待 R5；本批未处理分包。
- 独立 `/tmp/cwb-r1-fixture` 加载真实 Workbench 与内存 bridge，不连接用户 Server 或实际数据。
  基线取自改前 Git CSS，截图等待主题与颜色 transition 稳定；最终 **1440×960、360×960
  的浅/深四张截图均逐像素一致**。四种 axe WCAG A/AA 均 **0 违规**，document 宽度分别
  为 1440px / 360px，无横向溢出，最终 console 无 error，未捕获异常为空。
- 浏览器状态页实测 rail **50px**、sidebar **196px**、main left **246px**，main margin /
  border-radius 均 **0px**；该页 axe 同为 0 违规。未修改原生坐标契约或 browser 排除规则。
- 临时原语展示页实际核对 Dialog 焦点陷阱与 Escape 焦点返回、Tabs 方向键激活、Select 选择、
  DropdownMenu 回调、Tooltip 展示和 ScrollArea PageDown 滚动。实际 axe 发现官方 ScrollArea
  viewport 缺少键盘焦点，补 `tabIndex=0` 后滚动可用且最终原语页 axe **0 违规**。
- 本机临时截图、axe JSON、布局值和汇总留在 `/tmp/cwb-r1-fixture/verification-summary.json`
  及同目录供本次复核；它们不属于持久发布资产。独立 fixture 服务与浏览器会话已关闭。
  未重打包 SEA/AppImage，未重跑 Electron 原生合成或 OS 输入隔离验收。

## R2 验收记录（2026-11-21）

完成检查点：`1d88988`（标识符路由与导航守卫）、`c7f1072`（Workbench 接入、hash history 与恢复验证）。

- 顶层 `mode` 与 Agent / project / conversation / group / browser 选择收口为
  `WorkbenchRoute` discriminated union；会话由 conversationId 推导固定 Agent 与项目，
  browserAgentId 与导航 Agent 分开，保留原选择语义。项目编辑与首消息草稿继续归原 client，
  hash 仅含实体标识符，不含目录、凭据、草稿或回执正文。
- 自实现严格 hash 双向映射，无 router 新依赖；覆盖全部 18 个 kind，拒绝未知/重复字段、
  空标识符与非法编码。刷新、复制链接、Back/Forward 与直接修改 hash 共用解析和守卫。
  初始实体路由等待 snapshot；成功只读查询证明目标不存在才回 welcome 并提示，查询失败
  保留 URL 与读取错误，绝不创建实体或隐式连接设备。Dashboard 仍无本机服务入口或原生控制。
- 浏览器 leave 与 epoch 从 Workbench 抽入 controller，所有竞争导航共享未决 leave，
  不能因 hasPanel 在途中变化而绕过。历史项保存导航 index；Back/Forward 先补偿回当前项，
  leave 成功再回目标项，失败保留原页、原 hash、原 index 与现有 navigationError，
  不通过覆盖历史项假装恢复。Agent 创建后的异步读取与完成回调有 epoch 门禁。
- group 选择、浏览器 Agent、设备 host 与远端会话标识同步到路由；远端标识受 host 作用域约束，
  群成员会话不会作为普通私聊打开。设备选择保持原有显式打开/连接门禁，远端路由只应用一次，
  后续 snapshot 轮询不切走用户已选的子面板。窄屏选择目标后自动收起导航的行为保留。
- Node `24.22.3` 下 Web 全量 **351/351**，全仓 `pnpm -r typecheck`、
  `pnpm format:check` 与 Web 生产 build 通过。新增覆盖各 kind 往返/非法 hash、初始延迟加载、
  缺失实体与读取失败、重挂载恢复、history index、拒绝后重试、竞争导航与远端轮询保页。
  测试 setup 每例重置文档 URL，避免新增 history 持久行为跨 case 泄漏；既有业务断言保留。
- 独立 Chromium fixture 加载真实 Workbench + 内存 bridge，无用户 Server/SSH/数据访问。
  实际核对会话刷新、Back/Forward、复制的延迟项目会话深链选中正确项目/Agent/会话、项目刷新、
  已删除会话回 welcome、直接改 hash、窄屏自动收起。原生接口 fixture 中 leave 未 ACK 时
  hash 保持 browser，ACK 后才到 resources；Back 拒绝时 hash 与 index **3→3** 不变，
  重试 Back 后到 resources，Forward 再回 browser。
- **1440×960、360×800 浅/深四张截图**均已查看，布局无横向溢出；console 仅有 Vite/React
  开发提示，未观察到 console error 或未捕获异常。未修改 CSS、246px 原生边界、未知回执/CAS
  门禁或凭据边界。截图与具体证据边界在 `/tmp/cwb-r2-fixture/verification-summary.json`；
  临时浏览器已关闭，fixture 服务已结束。
- 验证边界：原生 browser ACK 通过内存接口 fixture，未重跑真实 Electron 原生合成/OS 输入；
  远端作用域由单测验证，未连接真实 SSH。未打包 SEA/AppImage，未做 R3+；build 的既有大 chunk
  警告保持，留待 R5。

## R3 实施记录（2026-11-21）

- 实现检查点：`9839474`（`refactor(web): compose workbench clients through context`）。
  `WorkbenchClients` 统一装配现有 **14 个** feature client；Provider 使用 `useMemo([bridge])`，
  页面切换共享同一代 stores/草稿，bridge identity 变化时完整重建。未修改 client 内部实现。
- 各 feature 增加从 context 取 client 的 Connected 生产入口，原注入式展示组件保留为独立测试
  接口；生产路由不再传递 client。`clientKind`、browser native capability 与跨页面协调回调仍
  显式传递，不通过 context 猜测运行环境。
- `Workbench.tsx` 从 1163 行收缩为 **49 行**，只负责 primary source、Provider 与壳布局。
  rail、sidebar、页面分发、conversation 与 welcome 分别独立；连接/实例生命周期与 Agent
  binding 核对放入 `use-workbench-session.ts`，共享导航与草稿协调 hook 为 230 行。保留原来
  常驻 feature 的 active 生命周期、R2 history/guard/epoch、远端请求与能力边界。
- Node `24.22.3` 下 Web 全量 **353/353**（原 351 条业务测试不改，新增两条装配生命周期
  回归），全仓 `pnpm -r typecheck`、`pnpm format:check`、`pnpm build:desktop` 与
  `pnpm build:dashboard` 通过。新增覆盖页面重挂载保留完整 client 集与草稿、bridge 更换
  替换所有 client 且调用新 bridge、旧订阅清理与最终卸载清理；StrictMode 下同样保留身份语义。
- 独立 Chromium 内存 fixture 实际核对 Dashboard 全部 17 个 route kind 可达，以及 Electron
  的本机 Server 管理入口；Dashboard 无本机服务入口。原生键盘录入会话草稿，切资源库再返回
  后仍保留；替换真实 Workbench 的 bridge identity 后不复用上一代草稿。未连接用户 Server、
  SSH 或数据。
- **1440×960、360×800 浅/深四张截图**均已查看，无横向溢出；Electron browser fixture
  测得 rail 50px + sidebar 196px = **246px**，console 只有 Vite/React 开发提示，无 console
  error 或未捕获异常。CSS 未修改。证据在 `/tmp/cwb-r3-fixture/verification-summary.json`；
  任务浏览器已关闭、fixture 服务已停止。
- 验证边界：Electron browser API 使用内存 fixture，未重跑 OS 原生视图合成/输入；未连接
  真实 SSH，未打包 SEA/AppImage。两类 source build 保留既有大 chunk 警告，留待 R5。

### R4 完成记录（2026-11-21）

- 共享基础 `57127dd`；resources `57807f9`、engine-configurations `2fab455`、
  browser `9ef0b21`、quick-conversation `d05f2d5`、preferences `3e99a90` 分别迁移。
  保留各 feature 原测试零修改；基础覆盖快照订阅、丢 ACK、重复提交、只读核对、显式归档
  与 CAS。browser 不增加通用 abandon；preferences 无 request identity/receipt，继续用其
  显式读取后结束核对策略。各 client 保留自身世代、接受回执校验与草稿内容策略。
- Node 24.22.3：Web 全量 **358/358** 通过；最后 preferences 原 client/page **6/6**
  通过。各提交 hook 的全仓 typecheck 与 format:check 通过。
- 独立 Chromium + 内存 bridge（`127.0.0.1:4196`）核对首消息草稿跨资源页保留；
  丢 ACK 后同 identity 只读核对，原 write 计数仍为 1。设置丢 ACK 后写入保持禁用，
  完成只读读取才可结束核对，设置 write 计数仍为 1。未连接用户 Server、SSH 或数据。
- 查看 `/tmp/cwb-r4-fixture/r4-{light,dark}-{1440,360}.png`：1440×960、360×800
  浅深主题均无 document 横向溢出；360px 设置页原 action 行局部按钮裁切仍存在，本批
  无 CSS 修改。console 只有 Vite/React 开发提示，无 console error 或未捕获异常。
  验收未覆盖 OS 原生 Electron 视图、真实 SSH 或打包。

### R5 路由分割检查点（2026-11-21）

- 每个页面模块采用 React.lazy 与独立 Suspense；devices/groups/engine-configurations/cron
  仍从启动挂载并保留原 active 门控与后续常驻生命周期，未增加首次访问门禁。6 个 UI 测试
  文件仅将首次异步渲染/读取后的同步查询改为等待，业务断言不变；client 测试均不改。
- Web **358/358**；Dashboard assets **20/20**，覆盖动态 route/CSS 的闭合图、嵌入 hash
  校验与缺失/篡改拒绝。真实 private production 双构建/provenance **5/5**；仅将 Vite
  7.3.6 真实生成的 `vite/preload-helper.js` 加入精确 allowlist，继续记录 code hash 与
  原 generatedPackages 归属；无新增依赖或放宽阈值。desktop/dashboard source build 通过。
- 实际 Web build：最大共享 workbench **379.72 kB / gzip 112.02 kB**；devices
  **83.02 / 22.35 kB**，groups **21.56 / 7.09 kB**，engine-configurations
  **16.21 / 5.20 kB**，cron **9.50 / 3.36 kB**；其他路由约 2.97–21.36 kB。
  原大 chunk 警告消除；未打包 SEA/AppImage。
- 独立 Chromium fixture 实际跨引擎页往返保留群聊创建草稿，无横向溢出、无浏览器异常。
  组件分拆与样式迁移是本批下一检查点，尚未宣称整批完成。

### R5 组件拆分完成记录（2026-11-21）

- 引擎 `f4533d4`、群聊 `e8bc4b0`、远端工作区 `4269494` 分别拆为 client model hook
  与 props view；群聊滚动/未读提示、远端工作区 drawer 展开状态下放 view，保留原常驻
  挂载身份。引擎编辑状态继续由原 client 持有。专属样式迁到邻近 CSS，根样式只减；
  原媒体条件、选择器和值保持。原相关测试分别 **19/19、12/12、20/20**。
- 终验 Web **358/358**、全仓 typecheck/format 与 Web noUnused 检查通过；desktop
  source build、真实 private Dashboard 双构建/provenance **5/5** 通过。并行构建时
  两个原一秒 UI 等待曾超时，停止构建并单独重跑全 Web 后通过，未加长测试阈值。
- 最终共享 chunk **379.85 kB / gzip 112.07 kB**，devices **85.35 / 23.16 kB**，
  groups **22.82 / 7.51 kB**，engine **17.47 / 5.58 kB**；无大 chunk 警告。
  样式已按 feature 独立产出，private provenance 校验实际动态 CSS/chunk 字节。
- 独立 Chromium 内存 fixture 查看群聊浅/深 1440×960、360×800 四图；无横向溢出。
  原生表单录入群聊草稿跨引擎页保留；远端会话录入草稿、关闭工作区，跨全局引擎页返回后
  草稿与 drawer 关闭状态均保留。远端 360px 截图已查看，无横向溢出。console 无 error
  或未捕获异常。证据 `/tmp/cwb-r4-fixture/r5-*.png`；未使用真实 Server/SSH 或打包。

### R6 完成记录（2026-11-21）

- 四中枢只减规则已在 R1 写入 engineering-conventions。首批搬迁 Agent 文档完整启动恢复、
  read/CAS save/持久化故障编排到 `agent-document-service.ts`，service 公共入口不变；
  remote conversation 展示文本过滤回归现有 `remotes/redaction.ts`，不改身份/路径字段。
- Cron HTTP 注册迁到 `cron/api.ts`；共享认证、严格 raw preValidation 门禁保持原 API
  边界，全部 schema/返回值不变。local/remote trace fixed endpoint 与 query encoding
  迁到 `trace-api-client.ts`，主 client 保持原 EventEmitter 行为与公开方法。
- 原 Server service/files/remotes/cron **69/69**，额外 cron HTTP/FIFO、Claude、Agent
  setup、首消息与轨迹契约 **16/16**；workbench-host **10/10**。测试零修改，Server
  typecheck 通过。事件路由、strict lifecycle 和错误分类未改；本批无界面修改。

### R7 完成记录（2026-11-21）

- Demo 全树从 `apps/web/src/demo` 原样迁到 `apps/web/reference/demo`，保留 `/demo.html`
  与 `dev:demo`、`build:demo`，新增显式 `test:demo`；普通 Web test/typecheck 仍覆盖
  reference。HTML 入口与 tsconfig include、当前架构/source map/产品 Demo/文档索引已同步。
  本计划上文原始诊断路径保留作历史记录。
- 原 Demo **6/6**、独立 `build:demo` 通过，输出仅 `dist-reference/`。真实 private
  production 双构建/provenance **5/5**，实际 module/generated-module 图没有 reference
  Demo；保留 Tailwind 全仓保守 CSS watch-input 记录（watch 不代表产物字节贡献），未过滤
  或削弱 hash/provenance。无新增依赖。
- 用 reference-demo Vite mode 的独立 loopback 服务实际打开 `/demo.html`，查看
  1440×960 与 360×800 浅深四图，无横向溢出、未捕获浏览器异常。移动未改 Demo 源码。
  截图 `/tmp/cwb-r4-fixture/r7-demo-*.png`；不代表任何生产运行能力或安装包已验证。

- 最终 native-browser 内存 fixture 复核：1440×960 下 rail **50px** + sidebar
  **196px** = **246px**，无横向溢出；原生 OS 视图合成/输入仍未在本轮重验。

### 最终检查点索引

| 批次 | 已验证实现提交                                                   |
| ---- | ---------------------------------------------------------------- |
| R4   | `57127dd`、`57807f9`、`2fab455`、`9ef0b21`、`d05f2d5`、`3e99a90` |
| R5   | `34294f7`、`f4533d4`、`e8bc4b0`、`4269494`；终验记录 `1cbac38`   |
| R6   | `1f41f05`                                                        |
| R7   | `f7a0a0c`                                                        |

R4–R7 各实现提交的 hook 全仓 typecheck 与 format:check 均通过。任务专用浏览器和
4196/4197 fixture 服务已关闭；用户既有服务、数据与未跟踪文件未更改。
