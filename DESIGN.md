# CWB 界面规范

Electron 和 Dashboard 共用一套 shadcn/ui。改界面前先查[设计变量](apps/web/src/workbench/tokens.css)和[组件定义](apps/web/src/workbench/components/ui)，按下表选择。现有 variant 无法表达需求时，先向用户说明差异并取得确认，禁止在页面上补样式。

## 场景与样板

| 场景     | 组件和现有 variant                                                                                                                                                                                                                                                                        | 样板代码                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主操作   | [Button](apps/web/src/workbench/components/ui/button.tsx) 的 `default`，可省略。突出当前任务的提交动作                                                                                                                                                                                    | [会话发送](apps/web/src/workbench/features/conversation.tsx)                                                                                       |
| 次操作   | `Button` 用 `outline`，弱化的取消或辅助入口用 `ghost`                                                                                                                                                                                                                                     | [模型设置](apps/web/src/workbench/features/execution-preferences/popover.tsx)                                                                      |
| 危险操作 | `Button` 用 `destructive`，文案明确动作及对象                                                                                                                                                                                                                                             | [确认删除登记](apps/web/src/workbench/features/resources/editor.tsx)                                                                               |
| 工具按钮 | [IconButton](apps/web/src/workbench/components/ui/icon-button.tsx) 默认 `ghost` 和 `size="icon"`，传入可读的 `label`。有切换状态时保留对应的 ARIA 属性                                                                                                                                    | [会话更多操作](apps/web/src/workbench/features/quick-conversation/titles.tsx)                                                                      |
| 输入框   | 单行 [Input](apps/web/src/workbench/components/ui/input.tsx)、多行 [Textarea](apps/web/src/workbench/components/ui/textarea.tsx) 默认沿用表单字体。Markdown 原文编辑与版本对照用 `Textarea variant="mono"`。枚举用 [NativeSelect](apps/web/src/workbench/components/ui/native-select.tsx) | [消息输入](apps/web/src/workbench/components/message-composer.tsx) · [模型输入](apps/web/src/workbench/features/execution-preferences/popover.tsx) |

样板展示调用方式。菜单用 [DropdownMenu](apps/web/src/workbench/components/ui/dropdown-menu.tsx)，操作项和表单选值分开处理。「归档 Agent」这样需要突出风险的菜单项使用 `DropdownMenuItem` 的 `destructive`，恢复操作仍用默认项。 多选筛选用 `DropdownMenuContent size="compact"`，让长选项折行并按可用空间滚动。宽高上限在设计变量中统一维护，普通操作菜单保留默认规格。

[功能栏](apps/web/src/workbench/workbench-rail.tsx)用 [NavigationAction](apps/web/src/workbench/components/ui/navigation-action.tsx) 组合已有的 `IconButton` 和侧栏选中态。图标模式保留操作全名，展开后可传入简短文字。当前页用 `aria-current`，显隐开关用 `aria-expanded`。搜索结果用 [ItemButton](apps/web/src/workbench/components/ui/item.tsx) 分行显示名称与来源，参见[快速导航](apps/web/src/workbench/navigation/quick-navigation.tsx)。

[工作台主区](apps/web/src/workbench/components/ui/workbench-frame.tsx)在所有宽度下都用直角外框贴合导航。内部卡片、菜单和控件沿用各自的圆角。

用 [PanelHeader](apps/web/src/workbench/components/ui/panel.tsx) 组合标题、说明和右侧操作区。用语义标题保留文档层级，传入 `back` 在左上方返回。独立返回入口沿用 [BackButton](apps/web/src/workbench/components/ui/back-button.tsx)。[管理页](apps/web/src/workbench/components/ui/management.tsx)用 ManagementLayout、ManagementNavigation 和 ManagementContent 组织导航与正文，独立表单可用 ManagementBody。由容器可用宽度决定分栏，页面不再覆盖标题或按钮外观。

同页展示列表与详情时用 [DetailSplit 和 DetailPane](apps/web/src/workbench/components/ui/detail-split.tsx)。详情打开后给列表留出空间，按当前容器宽度切换左右或上下排列。嵌入远端工作区的列表也按自身空间排列。页面只负责选中项、编辑内容和关闭条件。

需要横向比较多列数据时，使用 [Table](apps/web/src/workbench/components/ui/table.tsx) 和配套表头、行、单元格。用 `regionLabel` 命名可聚焦的横滚区，表格本身另给可访问名称。组件已包含滚动容器，页面不要再包一层。选中行使用 `data-state="selected"`，行内操作保留键盘入口。见[计划列表](apps/web/src/workbench/features/cron-page.tsx)。

[文件与 Git 工作区](apps/web/src/workbench/features/workspace/content.tsx)的条目用紧凑 `ItemButton`，行内「引用」是同级按钮，避免在可点击条目内部嵌套按钮。文件原文和差异用 [TextPreview](apps/web/src/workbench/components/ui/text-preview.tsx)，为可聚焦的滚动区域提供可读名称。消息中的代码块仍用 `CodeBlock`。

管理表单用 [Field](apps/web/src/workbench/components/ui/field.tsx) 组合 [Label](apps/web/src/workbench/components/ui/label.tsx) 和控件。一个字段有多项操作时用 FieldContent。需要保留原生选项、空值和键盘行为时用 [NativeSelect](apps/web/src/workbench/components/ui/native-select.tsx)。帮助文字用 [FieldDescription](apps/web/src/workbench/components/ui/field-description.tsx)，明确属于字段的错误用 FieldError。通过 `aria-describedby` 关联说明和当前错误，错误消失时移除对应引用。

二态设置按生效时机选择控件。点击即生效用 [Switch](apps/web/src/workbench/components/ui/switch.tsx)，见[客户端通知](apps/web/src/workbench/features/notifications/preferences.tsx)。随创建、保存或批量操作一起提交用 [Checkbox](apps/web/src/workbench/components/ui/checkbox.tsx)，见[新建 Agent](apps/web/src/workbench/features/create-forms.tsx)。[Agent 工具选择](apps/web/src/workbench/features/agent-resources.tsx)是例外。每行右侧用 Switch 编辑待保存清单，用户点「保存启用清单」后才写入。两者都要关联可点击的标签，切换控件不改变写入范围或权限。

已确认的配置保存成功使用[共享 Sonner](apps/web/src/workbench/components/ui/sonner.tsx)，由工作台统一在右上角显示。完成保存时通知一次，切换页面或重新渲染不重播。保存冲突、结果未确认和仍有未保存修改时，在表单中保留可操作的说明。

[状态提示](apps/web/src/workbench/components/ui/status.tsx)中，连接或只读提醒用 ConnectionNotice，整表错误用 FormError，列表读取状态用 ListStatus，整块空内容用 EmptyState。首次读取没有结论时不能显示「暂无」。选择执行设备上的目录或文件统一用 [SourcePickerDialog](apps/web/src/workbench/components/ui/source-picker.tsx)，复用 Dialog 与 ItemButton。业务层保留设备身份、授权、路径与回执校验。

主操作与范围菜单并排时，用 [ButtonGroup](apps/web/src/workbench/components/ui/button-group.tsx) 组合相同外观的 Button 和 IconButton。保持外侧圆角、内部直角和一条分隔线，两个操作各自聚焦和禁用。参见[模型设置](apps/web/src/workbench/features/execution-preferences/popover.tsx)。

单行输入框内需要尾部操作时，使用 [InputGroup](apps/web/src/workbench/components/ui/input-group.tsx) 的 `layout="single-line"`、InputGroupInput 和 `InputGroupAddon align="inline-end"`。允许显隐的新密钥使用 [PasswordInput](apps/web/src/workbench/components/ui/password-input.tsx)，分别提供显示与隐藏的可读名称。见[新建引擎配置](apps/web/src/workbench/features/engine-configurations.tsx)。

带工具栏的多行消息输入沿用 [Prompt Input 样板](apps/web/src/workbench/components/message-composer.tsx)，组合 [InputGroup 和 InputGroupAddon](apps/web/src/workbench/components/ui/input-group.tsx) 与[共享编辑器](apps/web/src/workbench/components/composer-editor.tsx)。输入组负责外框与焦点，表单只保留一个提交入口。独立多行字段继续用 Textarea。

[群聊](apps/web/src/workbench/features/groups-page.tsx)复用消息输入、发送按钮、气泡、正文和审批组件。额度等有上限的数值用 [Progress](apps/web/src/workbench/components/ui/progress.tsx)，传入实际用量和上限，提供可访问名称和可见计数。

消息输入区的圆形图标用 `IconButton` 的 `size="icon-sm"`，传 `label` 和 `tooltip`。普通工具用 `ghost`，发送用 `default`。首发、已建会话和欢迎页共用 `ComposerSendButton`。[追加到当前回合](apps/web/src/workbench/features/conversation.tsx)使用 `outline` 圆形弯箭头，与普通发送、排队的上箭头区分。图片重试保留文字。其他页面的默认尺寸不变。

输入浮层的外观沿用 [FloatingPanel](apps/web/src/workbench/components/ui/floating-panel.tsx)。可选的长文本用 [TruncatedButton](apps/web/src/workbench/components/ui/truncated-button.tsx) 单行省略，通过悬停和键盘聚焦提供完整内容。草稿引用和图片用 [Attachment](apps/web/src/workbench/components/ui/attachment.tsx)，附件栏独立滚动。

[群消息](apps/web/src/workbench/features/group-thread-message.tsx)使用 `Bubble variant="incoming"` 展示收到的消息，使用 `variant="outgoing"` 展示自己发出的消息。`BubbleContent` 跟随外层选择方向、底色和圆角，宽度由[主题变量](apps/web/src/workbench/tokens.css)控制。已有单聊继续用默认的 `muted`。

[群输入框](apps/web/src/workbench/features/group-composer.tsx)、单聊与首发统一使用 `MessageComposer` 和[共享编辑器](apps/web/src/workbench/components/composer-editor.tsx)。欢迎页、单聊和首发通过[纯文字适配层](apps/web/src/workbench/components/text-composer-editor.tsx)接入草稿，沿用共享附件区。Tiptap 生成的编辑区与行内节点由[编辑器模块样式](apps/web/src/workbench/components/composer-editor.module.css)引用现有设计变量。候选复用输入浮层和 TruncatedButton，长标签省略名字，保留移除按钮。

[共享输入表单](apps/web/src/workbench/components/message-composer.tsx)的可选 `activity` 使用[执行栏](apps/web/src/workbench/components/ui/composer-activity.tsx)。执行区独立于发送表单，与输入框共用宽度，底板用主题的 `muted`，按输入组圆角向下延伸并由输入框遮住下缘。展开的长列表在栏内滚动。空闲不留空白，进入或退出活动状态不能重建编辑器。业务页面只提供状态和操作。

[消息操作栏](apps/web/src/workbench/components/ui/message-action-bar.tsx)共用一份操作清单生成图标、更多菜单和右键菜单。工具提示使用 `TooltipContent side="bottom"`。悬停与键盘焦点只改变浮层可见性，不能推开相邻消息。整条消息的临时定位高亮由同一个组件处理。搜索摘要使用共享 [TextHighlight](apps/web/src/workbench/components/ui/text-highlight.tsx)，正文用同一模块的范围高亮，保留已有的 Markdown、复制和选区行为。引用摘要用紧凑的 [ItemButton](apps/web/src/workbench/components/ui/item.tsx)。

[消息样板](apps/web/src/workbench/features/messages/exchange.tsx)使用 [Message 和 Bubble](apps/web/src/workbench/components/ui/message.tsx) 区分来往消息。正文和字号预览共用 MessageText 的排版规则。回复用 [MessageMarkdown](apps/web/src/workbench/components/ui/message-markdown.tsx) 组合安全解析器和 [CodeBlock](apps/web/src/workbench/components/ui/code-block.tsx)。工具摘要用 [ToolDisclosure](apps/web/src/workbench/components/ui/tool-disclosure.tsx)，右键操作用 [ContextMenu](apps/web/src/workbench/components/ui/context-menu.tsx)。

知识库阅读、草稿预览和 Skill 正文用 [DocumentMarkdown](apps/web/src/workbench/components/ui/document-markdown.tsx)。它复用安全解析器，按 [shadcn Typeset](https://ui.shadcn.com/docs/typeset) 排版，用[局部样式](apps/web/src/workbench/components/ui/typeset.module.css)处理标题、列表、代码、表格和命中高亮。业务页面负责分栏与滚动区域的布局。

[审批与提问](apps/web/src/workbench/features/requests.tsx)用 [Confirmation](apps/web/src/workbench/components/ui/confirmation.tsx) 组合详情与明确的决策按钮。需保留表单内置校验的单选用 [NativeSelect](apps/web/src/workbench/components/ui/native-select.tsx)，多选用 [Checkbox](apps/web/src/workbench/components/ui/checkbox.tsx)。[待处理中心](apps/web/src/workbench/features/pending/center.tsx)用 [ItemButton](apps/web/src/workbench/components/ui/item.tsx) 展示可换行的多行条目，整行定位到来源。单行候选仍用 TruncatedButton。

[轨迹样板](apps/web/src/workbench/features/traces/waterfall.tsx)用[共享 Trace 组件](apps/web/src/workbench/components/ui/trace.tsx)排列事件和整轮详情。时间图用 TimelineMarker 区分时点、时长和观察窗口。顺序标记和列表行沿用 Button 的 `ghost` 选中态。长命令、参数和结果通过 TraceTextBlock 显示原文。

[切换同一视图的内容](apps/web/src/workbench/features/conversation.tsx)用 [Tabs](apps/web/src/workbench/components/ui/tabs.tsx)，更多操作放在标签组外。纯文字选择框沿用默认规格。管理页需要按容器宽度改变导航方向时，组合 [ManagementTabs](apps/web/src/workbench/components/ui/management.tsx) 与 `TabsList`、`TabsTrigger` 的 `navigation` 规格。键盘方向和排列必须一致。

头像选择沿用 [Agent 资料表单](apps/web/src/workbench/features/agent-profile.tsx)。用 [AvatarPreview](apps/web/src/workbench/components/ui/avatar-preview.tsx) 单独预览当前图片或首字，下方用紧凑 IconButton 表示候选，通过 `aria-pressed` 标记选择。预览尺寸独立于会话列表和消息头像。列表与标题使用 [AvatarDisplay](apps/web/src/workbench/components/ui/avatar-preview.tsx)，通过 `size` 指定场景。

需要平铺候选时，按[首发选择器](apps/web/src/workbench/features/quick-conversation/agent-selector.tsx)用 [RadioGroup](apps/web/src/workbench/components/ui/radio-group.tsx) 管理单选和键盘焦点，紧凑 Item 展示头像与名称。离散等级用 [Slider](apps/web/src/workbench/components/ui/slider.tsx)，显示当前档位并提供可读名称。

[侧栏条目](apps/web/src/workbench/navigation/row.tsx)用 [ItemButton](apps/web/src/workbench/components/ui/item.tsx) 的 `size="compact"`，图标、两行文字和状态分别占位。名称过长时优先保留操作和状态。分组的新建、刷新等操作放在标题右侧，使用带提示的 IconButton。待处理中心仍用可换行的默认 Item。

## 对话组件优先复用

已有公共组件继续复用。补齐能力前依次查下列来源，能直接组合就不另写同类控件。以下是选型顺序，项目未整套安装这些库。

1. [shadcn AI Elements](https://ui.shadcn.com/docs/ai-elements) 首选 Radix 示例。输入与附件看 [Prompt Input](https://ui.shadcn.com/docs/ai-elements/radix/prompt-input)，消息和气泡看 [Message](https://ui.shadcn.com/docs/ai-elements/radix/message)，工具过程和审批看 [Tool](https://ui.shadcn.com/docs/ai-elements/radix/tool) 与 [Confirmation](https://ui.shadcn.com/docs/ai-elements/radix/confirmation)。
2. [Prompt Kit](https://github.com/ibelick/prompt-kit/tree/main/components/prompt-kit) 补充文件上传、代码块、引用来源和系统消息。[回到底部](https://github.com/ibelick/prompt-kit/blob/main/components/prompt-kit/scroll-button.tsx) 依赖滚动上下文，先核对与现有阅读位置恢复的兼容性。接入时复用本仓库的 shadcn、变量及浮层挂载点。
3. [assistant-ui](https://github.com/assistant-ui/assistant-ui) 适合需要联动的会话列表、消息操作和选区工具栏。其 [Primitives](https://www.assistant-ui.com/docs/primitives) 依赖运行时上下文，采用前先核对 [ExternalStoreRuntime](https://www.assistant-ui.com/docs/runtimes/custom/external-store) 与当前状态的映射。

上游示例只提供界面能力。保留现有草稿、滚动位置、排队、插话、停止和审批语义，执行与历史仍归 Server。引入前核对依赖和许可，保留来源。不得直接覆盖本地组件或额外建立发送链路。

## 统一配色

全局配色选用 [TweakCN · Claude +](https://tweakcn.com/themes/cmdght103000n04lh3e2ae93r) 的原始浅色和深色主题。主操作、焦点、危险操作均跟随原主题，取代此前为发送、聚焦和归档单独指定的颜色。图片和 Tarobird 继续用于参考形状、密度和交互。

Electron、Dashboard 登录及全部工作台页面共用 [tokens.css](apps/web/src/workbench/tokens.css) 的文档根配色。离线不访问主题网站，[原色快照](docs/developer/archive/design/2026-12-21-claude-plus-colors.json)仅用于校验。分别使用 `card`、`popover`、`muted`、`accent`、`secondary`、`sidebar` 等及各自的前景色。深色主题的 `secondary` 是浅底，须配 `secondary-foreground`。列表选中和悬停使用对应的强调色对。页面和浮层不得自建色板。

## 样式写在哪

- 默认使用 Tailwind。沿用现有组件和主题的值。新增或统一颜色、尺寸、圆角、字阶和阴影时，在 `tokens.css` 定义共享变量。按控件用途和状态命名，例如 `--control-height`（命名示例，尚未定义），不用 `--chat-button-height`。variant 同样按语义命名，禁止按页面、引擎或设备另建一套。
- 公共控件外观及悬停、聚焦、按下、选中、禁用状态只在 `components/ui` 的默认样式和 variant 中定义。业务传入的 `className` 只做布局与定位，例如 `flex-1`、`ml-auto`。禁止改变颜色、边框、圆角、阴影、字号、字重、高度或内边距，也不能通过父选择器、内联样式或任意值绕过。
- 不新增全局业务样式。仅复杂动画、伪元素或第三方内容样式可以使用 `*.module.css`。文件开头用注释写明原因，数值引用设计变量。禁止硬编码颜色、尺寸和任意像素值。
- 业务代码不用原生 `button`、`select`、`input`、`textarea`。基础控件由 `components/ui` 封装。界面只显示用户需要的结果、操作和阻塞原因，开发者说明、内部状态流转与诊断写入脱敏日志。

## 跨窗口和组件推广

1. 浮层与嵌套菜单挂到触发元素所属窗口，直接继承该文档的全局主题。保留[独立窗口的主题与挂载点](apps/web/src/workbench/components/design-provider.tsx)和[输入浮层的窗口选择](apps/web/src/workbench/components/composer-floating.tsx)。禁止依赖会话专属主题标记。
2. 组件试用只在需要的入口显式选择经确认的通用 variant，浮层同步使用。核对主窗口、独立窗口和浮层的明暗模式。确认推广后，把已验收的 variant 设为组件默认值，移除冗余调用参数和旧覆盖。复查其他页面，禁止复制变量或新建平行组件。

提交前运行 `pnpm design:check`，全量复验用 `pnpm design:check --all`。基线、暂存检查与人工复核范围见[开发环境](docs/developer/development.md#检查与文档)。
