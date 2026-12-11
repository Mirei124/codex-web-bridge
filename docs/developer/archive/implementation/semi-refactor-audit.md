# Semi 迁移：S0 审计与 S1 方案

日期：2026-11-21。范围：生产 Electron/Dashboard 共用 UI；reference Demo 不替代生产改造。状态：交主 agent 审查，未实际验收。

## 原始十条需求核查

以下“已有”指源码路径已存在，并不以静态阅读代替真实验收。本次以界面迁移为主，不重做后端。

| 原条目                             | 现有生产行为与证据                                                                                                                                                         | 缺口/迁移边界                                                                                                                                                                                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 默认 config 路径                 | create-forms.tsx 创建 Agent 并绑定应用自有引擎配置；engine-configurations/source-picker.tsx 与 Server engine-configuration/sources.ts 提供原生来源选择；路径由执行设备决定 | 不把 Agent 配置改成持续读取 ~/.codex。已确认缺口：apps/desktop/src/main.ts 的 showOpenDialog 没有 defaultPath，Server source-files.ts 默认 homedir() 而非按用途的 ~/.codex 或 ~/.claude；S2/S4 应补用途默认位置并保留缺失目录可恢复，避免 renderer 假定本机 home；不应将用户旧文“地址填充”机械恢复为旧执行路径 |
| 2 首启导入与默认 Agent             | workbench-content.tsx 首次提示明确预览确认/不连续同步；preferences/page.tsx 与 Server workbench-preferences.ts 持久默认 Agent/目录；create-forms.tsx 可设默认 Agent        | 已有，不新增静默导入或自动创建 Agent。迁移 Banner/Form/Select，保留 revision/unknown 门禁                                                                                                                                                                                                                      |
| 3 直接输入、名称、默认目录         | quick-conversation/page.tsx 首消息直接提交，Agent/目录折叠；quick-conversation/client.ts 保留未知首消息；titles.tsx 与 Server conversation-titles.ts 自动名称和人工名称    | 已有。保留第一条消息草稿、原请求核对、人工名称覆盖保护及 Agent 固定；项目默认目录不批量改旧会话                                                                                                                                                                                                                |
| 4 复制、引用、推理工具、等级、轨迹 | conversation.tsx 对话/轨迹页签；traces/message-actions.tsx 复制与引用草稿；traces/view.tsx 默认 details 折叠、已解析等级、轮次/尝试/工具时间轴；traces/client.ts 分页      | 已有。Semi Tabs/Collapse/Tooltip/Button/Tag/Table 可复用，时间轴保留现有领域数据。公开推理之外不推导隐藏思维；复制仍支持真实普通 HTTP                                                                                                                                                                          |
| 5 资源首次不留空                   | resources-page.tsx 显示原生来源发现与各项结果；Server bootstrap.ts initializeNative；resources/native-discovery.ts 首次读取 Codex/Claude MCP、持续 Skill 发现              | 重要差异：MCP 在 Server 启动首次 refresh 自动保存，现 UI 首次打开才展示结果；root 已裁定按原条目5保留首次自动发现导入及 UI 报告，不增加确认或改变时机；引擎/auth 敏感账号仍走现有显式导入。当前不会自动启用到 Agent 或启动 MCP                                                                                 |
| 6 远端探测/安装                    | devices/bootstrap-probe.tsx + host-form.tsx 探测、指纹挑战、迟到结果隔离；devices/install-page.tsx/install-client.ts 预览确认正式包上传；Server remotes 对应模块           | 已有，不增加自动下载安装。正式 SEA 内含 Node；发现独立 Server 时不强制 Node。只支持已验证 Linux 目标，保留缺程序手填和 unsupported 反馈                                                                                                                                                                        |
| 7 浏览器新 tab 与交接              | browser/page.tsx 新建标签、地址、标签选择及接管；browser/client.ts 与 desktop native presenter 协同                                                                        | 已有。后续决定限制可信同机 Electron 提供者；Dashboard/远端只读，不能重建远程控制。保留每 Agent 串行、取消不续行与未知核对                                                                                                                                                                                      |
| 8 Skill 原目录/MCP 导入            | resources-page.tsx 标明 ~/.agents/skills 原目录持续发现；Server resources/native-discovery.ts/skill-stage.ts；resources/native-imports.ts 另有显式 MCP 预览确认            | 已有。禁止改成独立副本或所有 Agent 默认启用；MCP 私密值不得因 UI 迁移泄露；首次自动发现与显式重导入需清晰区别                                                                                                                                                                                                  |
| 9 启动提示词管理                   | resources/agent-prompts.tsx 共用 AgentDocumentsClient 和 agent-configuration.tsx 编辑器，管理各 Agent prompt.md                                                            | 已有。不是另造模板系统；新会话生效，已有会话不偷偷重置；CAS/共享草稿/远端上下文保留                                                                                                                                                                                                                            |
| 10 desktop 安装/启停与远端控制     | local-server/page.tsx owned 管理；independent-page.tsx 五文件预览复制、启动/停止/核对；devices/install-page.tsx、devices-page.tsx 与远端服务管理                           | 已有。保留 owned/独立区别、严格停止确认、unknown 原记录、离线本机管理、同机 IPC 绑定。UI 不自动执行 PATH 找到的 Server                                                                                                                                                                                         |

## 全部生产表面与 Semi 映射

路径相对于 apps/web/src。入口为 workbench/main.tsx、dashboard/main.tsx；路由权威是 workbench/navigation/routes.ts 与 workbench-content.tsx。嵌套远端页也属于迁移范围。

| 页面/表面                                          | 文件/目录（workbench/ 下，另注明除外）                                                                                                              | 优先 Semi 组件                                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 工作台 shell、rail/sidebar、welcome、连接/错误提示 | Workbench.tsx、workbench-rail.tsx、workbench-sidebar.tsx、welcome-route.tsx、workbench-content.tsx                                                  | Layout、Nav、Tree、Button、Dropdown、Tooltip、Banner、Empty、Spin                                      |
| 主 Server 选择与来源授权                           | features/primary-sources.tsx                                                                                                                        | Modal、List、Radio、Form、Banner；不得将私有 descriptor/key/socket 放 renderer                         |
| Agent 创建/配置、默认设置、引擎配置                | features/create-forms.tsx、agent-configuration.tsx、preferences/、engine-configurations.tsx、engine-configurations/（含 remote-page/source-picker） | Form、Input、TextArea、Select、RadioGroup、Checkbox、Tabs、Collapse、Table、Modal                      |
| 会话与新会话                                       | conversation-route.tsx、features/conversation.tsx、quick-conversation/（含远端）、traces/、requests.tsx                                             | Tabs、Typography、Collapse、Button、Tooltip、Tag、Banner、Input/TextArea；保留现有消息渲染与队列客户端 |
| 项目列表/编辑/项目会话                             | features/projects/、projects/remote-page.tsx                                                                                                        | Table/List、Form、Select、Dropdown、Modal、Tag；保留归档与目录归属                                     |
| 资源库、Agent 资源与提示词                         | features/resources-page.tsx、resources/、resources/remote-page.tsx、agent-resources.tsx、agent-documents/                                           | Tabs、Table、Tree、Form、Descriptions、Collapse、Modal、Banner                                         |
| 设备/SSH/profile/安装/工作区/Git/来源目录          | features/devices-page.tsx、devices/（host-form、profile-form、bootstrap-probe、install-page、directory-picker、workspace）                          | Table、Steps、Form、Tree、Tabs、Descriptions、Progress、Banner、Modal；Git raw/partial 语义保留        |
| owned/独立本机 Server                              | features/local-server/                                                                                                                              | Card、Descriptions、Steps、Button、Banner、Table；不能用 Toast 代替持久 unknown                        |
| 浏览器 tab/native 占位/人工交接                    | features/browser/                                                                                                                                   | Tabs、Input、Select、Button、Tag、Banner；原生网页继续 Electron 所有，不用 iframe 重写                 |
| 群聊/远端成员                                      | features/groups-page.tsx、group-remote-member.tsx                                                                                                   | List/Table、Form、Select、Tag、Tabs、Banner                                                            |
| Cron 本地/远端                                     | features/cron-page.tsx、cron/remote-page.tsx                                                                                                        | Table、Form、Select、DatePicker（仅合适字段）、Switch、Tag、Modal                                      |
| 知识库本地/远端                                    | features/knowledge-page.tsx、knowledge/remote-page.tsx                                                                                              | Tree、List、Typography、Form、Modal；不扩展上下文注入                                                  |
| 授权列表/审批/输入请求                             | features/authorization-page.tsx、requests.tsx                                                                                                       | Table、Descriptions、Form、RadioGroup、Banner、Modal                                                   |
| Dashboard 登录/过期/退出                           | dashboard/app.tsx                                                                                                                                   | Form、Input password、Button、Banner、Spin；保留 Cookie/CSRF/临时口令与失效边界                        |

所有页面的 loading/error/empty/offline/unknown/revision-conflict 状态均需同批迁移；不能只改正常态截图。resident 页隐藏策略和草稿权威维持现状。

## S1 依赖与工程调查

- 2026-11-21 npm 官方 registry 返回 @douyinfe/semi-ui 最新版本 2.105.0、MIT、React/react-dom peer >=16；没有 Node engines 声明。这不是 Node24 兼容认证。
- 版本策略：直接依赖 semi-ui 与 semi-icons 均固定 2.105.0，不写 ^/~；由 pnpm 解析并锁定传递依赖，不手拼锁文件。依赖变更前后比较既有 resolved 版本，校验重复 mapping key、引用闭包与 frozen install。
- [官方 Quick Start](https://semi.design/en-US/start/getting-started) 明确 React16–19 使用统一 semi-ui 包，React19 入口先导入 semi-ui/react19-adapter；不安装 semi-ui-19。已读取 2.105.0 官方包 lib/es/react19-adapter.js：适配器使用 react-dom/client createRoot 写入 semiGlobal.config.createRoot。
- 官方说明 ESM 与组件 CSS 按需、Vite 默认主题无需专用插件。首先用显式组件导入，保留路由 lazy 分块；不引入自动导入、整包 UMD 或 CDN 运行依赖。若实际需要 Tailwind layer 配置，再调查对应精确版本插件，不能先加不必要依赖。
- UI 依赖包含 lodash/date-fns、react-window、dnd-kit、tiptap/prosemirror、Semi foundation/animation/icons/theme 等。未采用 Chat/RichText 不等于这些包无分发责任；实际 emitted chunk 与原始声明按现有 packaging 管线核对。不可将所有传递依赖声明为 MIT。
- [ConfigProvider 官方文档](https://semi.design/en-US/other/configprovider) 提供统一公共 props；命令式 Modal/Notification/Toast 配置不能假定继承普通 React 树。默认使用受控实例和统一容器，已读取 2.105.0 lib/es/_portal/index.js：默认 document.body，可由 props/context getPopupContainer 指定容器，内部 createPortal；需按各弹层公开 API 使用，不依赖内部路径。
- 主题方案：复用现存 light/dark 状态和 tokens.css 语义层，接 Semi 的默认浅深主题；Portal 容器必须处于同一主题作用域。原 workbench.css 冻结只删；新增样式限布局/领域可视化并放旁置文件，不手写 Semi 已有组件交互。
- 当前 Electron CSP（apps/desktop/src/main.ts）与 Dashboard CSP（apps/dashboard/src/assets.ts）都允许 self CSS 和 inline style，但禁止任意脚本来源。Semi 不应要求放宽 script-src/eval；必须真实生产构建检查 console/CSP，不能仅靠依赖说明宣布兼容。
- Portal CSS z-index 无法盖住独立原生 WebContentsView。先查现有 native overlay/input shield 生命周期，再把 Semi 弹层开关接入既有通道；保留 browserPanelInsets/246px，不修改 browser 业务租约以迁就组件。
- Node24 需要在仓库指定运行时执行类型检查、Web 测试、fresh Dashboard build 与资产来源校验。React19 需要 StrictMode、受控 Select/Form、命令式组件创建销毁及焦点返回检查；这些尚未执行。
- 许可证声明已由官方 registry/package 元数据核实，已读取官方包 LICENSE 原文为 MIT License、Copyright (c) 2021 DouyinFE；完整传递依赖清单仍待 S1 安装后验证；不把当前调查写成分发审计已通过。

## 给主 agent 的范围裁定

1. 最新用户指令已解决 Semi/shadcn 冲突，可在 S1 同步更新 AGENTS/engineering-conventions 的现行选型，历史记录不机械改写。
2. 原条目1不能要求所有 Agent 持有原生配置路径；建议保留应用自有 configuration binding，只改善来源选择默认位置。已确认两个入口的默认位置缺口，建议仅补用途默认位置，不新增旧执行兼容分支。
3. 资源原生 MCP 首次自动保存目前发生在 Server bootstrap，原条目5希望首次不空，而后续知情规则要求清楚说明导入。root 已裁定按原条目5保留 bootstrap 首次自动导入和结果呈现，不增加确认或改变时机；敏感账号/凭据保持现有显式导入，外部安装仍保留确认。
4. 浏览器手动操作仅可信同机 Electron、远端安装保留既有预览确认和五文件拷贝，不是待重新确认的选项，不新增自动重放或跨客户端控制。

建议先批准 S1a–d 最小基础批：只引依赖/入口适配/主题及一组受控弹层集成/构建验证；通过后再逐页迁移。每个自洽小批提交，root 审查 diff 与实际验收后才更新主清单。

## 后续composer裁定（2026-11-21）

用户已确认：仅首次发送前选择Agent/engine。不同engine通过选择对应已有/新建Agent实现，不改变已有Agent engine；会话创建后Agent/engine固定，仅调整引擎支持的model/effort。该裁定替代新增TODO里“切换agent引擎”的歧义，不新增已有会话换engine路径。
