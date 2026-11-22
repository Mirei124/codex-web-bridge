# U1 与 S2 下一批实施范围

状态：U1两批已完成并经root验收；真实远端新流程与原生OS窗口仍列独立实测边界。S2尚未授权编码。Semi技能已读，无可调用Semi MCP时使用官方已安装2.105.0源码与类型；不引入新组件库。

## U1：默认路径与正常流程授权

现状：`features/engine-configurations.tsx` 有三处“建议路径+授权按钮”（配置导入、可选auth、既有ChatGPT登录重导入）；路径只读且初始空。`engine-configurations-model.ts` 接收 primary 的 nativeDefaults/authorizeSource。`remote-page.tsx` 尚未传这两项；remote adapter要求同设备/instance/kind/有效期的selectionId，不能只把默认绝对路径传给preview。primary默认来源由主Server执行用户的 `nativeConfigurationDefaults()` 返回，远端已有 `remoteWorkbenchPreferences` 同构能力，不需要新增协议。

拟分两次小提交：

1. 来源默认目录：`apps/server/src/runtime/engine-configuration/sources.ts` 仅在未传directory时按kind选择执行用户默认目录（Codex config/auth/mcp→`.codex`，Claude config→`.claude`，Claude MCP通常为home的`.claude.json`→home）；保留显式路径、cursor失效、常规UTF-8与禁符号链接规则。Dashboard primary picker和远端picker都复用此Server API。`apps/desktop/src/main.ts` 原生Electron picker为对应purpose设置执行本机的defaultPath与隐藏文件可见性；cwd/skill/server-package/ssh不套用引擎目录。隐式默认目录不存在/不是目录时退回同一执行用户home并展示实际路径；显式路径错误仍报错，可编辑后重开，不创建目录、不改为其他设备home。
2. 导入表单：共享 `engine-configurations.tsx`/model/client 用Semi Input/Button呈现可编辑路径，输入值与placeholder均来自对应执行设备默认路径，移除三处额外建议说明/授权按钮。手动更改、引擎切换、清空可选auth都使旧preview失效；用户主动清空后不被effect自动填回。默认值只是输入，不授予读取权限；mount/打开页面/切换引擎不授权、不preview、不导入。

正常点击“选择配置文件”继续原picker选择+授权；点击“预览导入”先对当前非空输入走现有purpose授权，再读取preview。Primary使用selectPrimarySource，并保留broker的来源范围检查；remote使用selectRemoteEngineSource→adapter.select→内部grant检查→previewRemoteEngineImport(selectionId)。补一个内部 `authorizeImportSource(kind,path)` adapter方法或UI回调，不能把remote grants伪装成PrimarySourceSelection，也不能暴露原始配置或凭据。授权完成到preview之间若断连/代次变化，拒绝并保留错误，不自动重试。

Codex auth仍为可选，默认路径可见；用户可正常清空或“不使用认证文件”，此时不申请auth授权也不传authSelectionId。若非空路径不存在，明确报错，不能悄悄跳过其认证。Claude不读取任何登录认证文件。既有ChatGPT重导入正常选择或预览入口包含同样授权，confirm依然独立显式步骤，CAS/原previewId/unknown确认不重放全部保留。

Remote默认路径由 `remote-page.tsx`/adapter通过已存在remoteWorkbenchPreferences读取，受workspaceRead与target/generation约束；未读到前显示加载，不借用primary默认值。断连或换代清除已授权来源与旧preview，未核对的确认回执按现有unknown流程保留；local原生choose与attached-primary/Dashboard picker按现有归属路由。

验证：扩现有 `preferences/page.test.tsx`（从额外授权按钮变为正常预览先授权，mount无动作）；primary-sources/broker测试确认授权顺序与purpose；remote.test/remote-page.test/source-picker测试覆盖default属于remote、过期grant/换代拒绝、选择取消无preview、auth为空不授权、非空失效不静默降级；sources.test覆盖各kind默认与显式路径/cursor。实际隔离Server临时HOME文件验证Dashboard导入预览和确认分离，Electron默认目录需真实native选择器验证，不能用DOM截图替代。首次MCP自动发现/报告保留，UI重构不改变启用/敏感认证时机。

## S2：导航与新会话分批边界

S2a先做导航语义与Semi组件：`workbench-rail.tsx`、`workbench-sidebar.tsx`、`welcome-route.tsx`、`use-workbench-shell.ts`。原SVG图标换Semi icons；Semi Navigation/Button/Tooltip/Input/Badge/Select负责成熟行为。U6当前conversations被selectedProject/selectedAgent隐式限制，要改为默认全部并显式项目/Agent筛选，导航到会话不暗中固定列表过滤条件；标题搜索、归档开关、pending数与offline入口保留。空/无匹配/离线分别呈现。项目创建U5目录自动名称单列小批：用户已确认默认目录basename、允许人工覆盖，不调用模型总结项目名称；复用现有改名与Server校验，不在视觉替换中额外扩协议。

U2拖动rail展开与sidebar宽度采用Semi Resizable，不自造pointer拖拽。这个几何变化需要native边界协调，不能在S2a仅视觉换组件时直接放开browser路由。S2a先保持原宽度/固定browser边界；随后U2/U3专批统一主进程bounds后才开放该路由resize。不是认定U2已完成。

S2b新会话用共享composer呈现：`features/quick-conversation/page.tsx`与`features/conversation.tsx`提取只负责输入/目录/工具菜单的公共组件，复用QuickConversationClient和现有send/receipt逻辑，保留draftKey、IME Enter、unknown原请求核对、断连禁发、输入草稿驻留。目录置于输入上方可选择；发送左侧Semi Dropdown/Popover菜单承载Agent/engine以及真实支持的model/effort。仅首次发送前选Agent或创建对应引擎的新Agent；已有Agent engine不改，pending首消息立即锁Agent，回执后固定会话Agent/engine。取消界面或关闭panel不取消执行。

当前QuickConversationClient的首消息协议没有model/effort字段，已有ConversationView也没有统一的逐会话配置入口。实施前核查真正的Server能力与配置作用域，不能把保存Agent全局配置伪装成“仅此会话模型”，不能硬编码未经引擎支持的model/effort选项。若现有协议不足，先由root审查最小能力设计，再接菜单。消息简化/可展开trace是后续U4独立小批，复用traces客户端与安全正文渲染，不把它塞进U1。

## native硬边界

当前BrowserPage测量真实viewport；main `browser/presenter.ts` 将其与窗口/zoom匹配、sequence/nonce检查后再按browserPanelInsets夹取，left=246是当前受信契约。U1不改变任何几何边界，primary受控Modal继续coverPresentation，原生Electron选择器继续invalidate；不做业务stop/resume。

后续rail/sidebar resize需要把可变的受信UI保留区域与renderer实际pane rect共同交给main验证并原子setBounds，不能只改CSS或放宽left常量。拖动期间native页面必须由既有presentation屏蔽机制遮挡，直到最新sequence的有效bounds生效，失败保持fenced/遮挡，不重放命令。专批实测OS截图/边缘hit testing、缩放/窗口resize、Modal嵌套、迟到layout与拖动结束恢复。原生页面不放入FlexLayout iframe；Dashboard依旧只能看Server状态。相关门禁未通过前不宣称U3完整完成。

S2协议只读调查已细化为[执行选项最小方案](semi-s2-execution-options-plan.md)：明确当前启动时冻结profile、Claude effort缺应用通路、独立会话偏好保存、启动时读取最新选择并冻结本轮，及已裁定engine-default启动解析，不把菜单接到Agent全局配置。仅方案，待root审查。

用户最新执行裁定：排队只固定消息正文，model/effort/profile在实际startDurable取最新，开始后的安全retry沿本轮已保存有效快照；engine-default具体effort首次回合前解析并保存、后续retry沿用。菜单偏好必须独立保存，不能等发送才生效。详见执行选项方案，尚未编码。
