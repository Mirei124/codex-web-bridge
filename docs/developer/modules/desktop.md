# 桌面窗口与工作台

> 状态：现行 | 最后核对：2026-12-30
>
> 对应代码：`scripts/desktop/brand.mjs`, `scripts/desktop/package-dmg.mjs`, `scripts/desktop/build-appimage.mjs`, `apps/desktop/src/packaged-resources.ts`, `apps/web/src/workbench/components/ui/workbench-frame.tsx`, `apps/web/src/workbench/components/multi-filter-bar.tsx`, `apps/web/src/workbench/components/ui/dropdown-menu.tsx`, `apps/web/src/workbench/components/ui/management.tsx`, `apps/web/src/workbench/components/ui/detail-split.tsx`, `apps/web/src/workbench/components/ui/status.tsx`, `apps/web/src/workbench/components/ui/source-picker.tsx`, `apps/web/src/workbench/features/primary-sources.tsx`, `packages/workbench-host/src/primary-sources.ts`, `apps/web/src/workbench/components/ui/field.tsx`, `apps/web/src/workbench/components/ui/switch.tsx`, `apps/web/src/workbench/components/ui/native-select.tsx`, `apps/web/src/workbench/features/preferences/page.tsx`, `apps/web/src/workbench/features/notifications/preferences.tsx`, `apps/web/src/workbench/features/notifications/use-notifications.ts`, `apps/web/src/workbench/features/notifications/group-completions.ts`, `apps/web/src/workbench/components/ui/panel.tsx`, `apps/web/src/workbench/components/ui/back-button.tsx`, `apps/web/src/workbench/workbench-sidebar.tsx`, `apps/web/src/workbench/navigation/filter-bar.tsx`, `apps/web/src/workbench/components/multi-filter-bar.tsx`, `apps/web/src/workbench/navigation/quick-navigation.tsx`, `apps/web/src/workbench/navigation/quick-navigation-shortcut.ts`, `apps/web/src/workbench/components/ui/dialog.tsx`, `apps/desktop/src/launch-path.ts`, `apps/web/src/workbench/workbench-rail.tsx`, `apps/web/src/workbench/layout/conversation-dock-view.tsx`, `apps/web/src/workbench/layout/flexlayout.module.css`, `apps/desktop/src/client-settings.ts`, `apps/web/src/workbench/components/appearance.ts`, `apps/web/src/workbench/workbench-content.tsx`, `apps/web/src/workbench/layout`, `apps/desktop/src/main.ts`, `apps/desktop/src/preload.ts`, `apps/web/src/workbench/features/preferences/client.ts`, `apps/web/src/workbench/features/local-server`, `apps/desktop/src/local-server`, `apps/desktop/src/runtime-session.ts`, `apps/desktop/src/primary-session.ts`, `apps/desktop/src/window-theme.ts`, `apps/desktop/src/workbench-window.ts`, `apps/desktop/src/dock-windows.ts`, `apps/web/src/workbench/components/design-provider.tsx`
>
> 历史记录：[desktop-runtime.md](../archive/implementation/desktop-runtime.md)

## 职责与行为

桌面应用、主窗默认标题及关于页使用「栖台 Qitai」。独立窗口仍跟随当前标签显示具体标题。升级沿用 `com.cwb.workbench`、系统应用数据目录下的 `cwb_workbench` 和原有命令行入口，避免改名后创建一套空配置。

[图标原稿](../../../assets/brand/qitai.png)用于 Linux 启动器和 macOS 应用、挂载卷。开发时 macOS 直接设置 Dock 图标。Linux 发行版窗口使用校验后的工作台 PNG。更新图标时一并更新[网页小图](../../../assets/brand/web/qitai.png)，按[发布指南](../release/desktop.md)分别核实两端。

主窗口的普通工作台贴合视口，中央面板在宽窄布局均以直角边缘紧贴导航，内部卡片与表单保留各自的圆角。原生浏览器沿用窗口坐标，避免装饰边距导致网页与操作区域错位。默认设置沿用管理页布局，导航与表单按可用宽度排列。图标操作使用基于 `Button` 的 `IconButton`，同时提供可访问名称和悬停提示。

[主窗口](../../../apps/desktop/src/main.ts)配置的最小尺寸为 720 × 560，[独立工作区窗口](../../../apps/desktop/src/dock-windows.ts)为 400 × 320，均按 Electron 窗口尺寸设置。窗口边框和页面缩放会影响实际可用区域。[网页端](dashboard.md)的 360 像素限制指页面宽度。

[管理页容器](../../../apps/web/src/workbench/components/ui/management.tsx)根据所在面板的可用宽度安排导航与正文。资源库、引擎配置和默认设置等页面在空间充足时左右排列，狭窄时导航移到上方并限制高度，正文仍可单独滚动。Radix 标签页通过 `asChild` 直接复用容器，保留原标签关系和键盘行为。知识库全屏编辑通过 `ManagementContent` 的 `fullWidth` 展开正文，退出后恢复管理页宽度。嵌套的[折叠区](../../../apps/web/src/workbench/components/ui/confirmation.tsx)各自根据自身开合状态显示箭头方向。

[默认设置](../../../apps/web/src/workbench/features/preferences/page.tsx)保留设置分类。[引擎配置](engines.md)作为右侧的第二层管理页，外层和内层分别根据容器宽度布局。经 Agent、设备或新建向导直达时，继续使用所属入口的独立导航和返回目标。

[面板标题](../../../apps/web/src/workbench/components/ui/panel.tsx)保留各入口原有的标题层级。`actions` 承载按钮、标签或菜单，`back` 将[返回操作](../../../apps/web/src/workbench/components/ui/back-button.tsx)放在标题上方。调用方提供返回目标及禁用条件，保证新建 Agent 从引擎配置返回时仍能继续原来的草稿。

[计划](cron.md)和[设备](remote-worker.md)使用[共享详情布局](../../../apps/web/src/workbench/components/ui/detail-split.tsx)。列表和详情同处页面内。普通详情留在右边，设备工作区打开时给正文更多宽度。容器不足时，详情排在列表下方。内嵌计划独立判断自己的可用空间，外层显示左右两栏时，内层也可能需要上下排列。收起详情后列表占满可用宽度。

打开详情时，先让面板直属的页头可见，再把焦点移到面板。面板的键盘焦点环在边界内绘制，避免被滚动容器裁切。这样即使详情比视口高，标题和关闭操作也能一起出现。没有直属页头时定位到面板自身，以免跳到内嵌工作区的标题。关闭时还原列表的滚动位置，焦点优先返回原条目。筛选导致原条目不再可用时，回到可用的列表入口。窗口大小改变时保持已聚焦的详情控件可见。表格列多时可聚焦表格滚动区域，用方向键横向查看其余列。

[管理表单](../../../apps/web/src/workbench/components/ui/field.tsx)按面板可用宽度排列标签与控件。双列时，说明和字段错误跟随控件列；窄面板改用单列。原生选择框保留空值、不可选项、键盘操作和表单提交语义。头像上传失败时，上传按钮关联错误提示，改选有效头像后清除提示。服务读取或保存失败仍由表单单独报告。

「保存默认设置」由[设置客户端](../../../apps/web/src/workbench/features/preferences/client.ts)携带原修订提交。默认 Agent 与目录随执行服务保存，仅供新会话使用。读取期间有编辑则保留草稿。「采用已读取设置」才会用已读取的值替换草稿。保存结果未知时先锁定写入，对照原提交和重新读取的值，显式结束核对后才可再保存。核对不撤销提交。切换服务实例会清除原实例的编辑状态。

「系统通知」和「执行完成时也提醒」由[当前客户端](../../../apps/web/src/workbench/features/notifications/preferences.tsx)即时处理，Dashboard 还要核对浏览器通知权限。修改通知偏好不会提交未保存的默认值。这两项及受支持的「登录时启动工作台」使用 Switch，点击文字或按空格均可切换。需要随表单提交的选项保留 Checkbox。

[通知投递](../../../apps/web/src/workbench/features/notifications/use-notifications.ts)同时服务 Electron 和 Dashboard。执行完成提醒先看本客户端的开关，再对群专用会话核对[主服务的免打扰偏好](group.md#群列表与已读位置)。审批、提问和浏览器接管沿用各自的待办与通知规则。群归档只影响常用列表。

会话侧栏的「原生」提供[导入终端历史](native-sessions.md#在工作台导入和查看)和[新建原生会话](native-sessions.md#新建与导航)两个入口。两者都使用执行设备的原生环境，无需先创建 Agent。

### 选择执行设备上的来源

[主服务选择器](../../../apps/web/src/workbench/features/primary-sources.tsx)先检查服务归属。Electron 自有服务走系统选择窗口。附加主服务与 Dashboard 经 [来源协议](../../../packages/desktop-contracts/src/primary-sources.ts)浏览服务端目录。工作目录、Skill 和安装包选择当前目录，配置、认证、MCP 与 SSH 身份文件需要明确选中文件。[宿主校验](../../../packages/workbench-host/src/primary-sources.ts)将授权按用途隔离，连接失效时清空。原生网页正在呈现时，先等待遮挡确认，失败则不显示选择窗口。Worker 有[独立的设备与连接检查](remote-worker.md)。

[共享选择窗口](../../../apps/web/src/workbench/components/ui/source-picker.tsx)负责路径、目录列表、分页和确认操作。输入路径与已读取目录不一致时不能确认。确认后由原调用方消费选择结果，关闭后到达的旧回复不能改写新选择。从独立会话窗口的「在其他目录新建会话」进入时，选择器使用发起按钮所属的文档。按 Esc 取消后焦点回到「会话更多操作」，直接关闭独立窗口也会结束本次选择。

### 工作区与窗口

[主工作区](../../../apps/web/src/workbench/primary-dock.tsx)在同一套标签中呈现会话、项目、群聊、知识库、浏览器、计划任务、资源库、Agent 设置、设备和默认设置。项目、会话、群聊和文档行支持中键及右键菜单打开标签。功能页从左栏再次进入时复用已有标签。[标签视图](../../../apps/web/src/workbench/layout/conversation-dock-view.tsx)在取消导航时恢复之前的选中项，关闭设置页时先经过未保存检查。切回已打开的功能标签时，用当前实例内的路由找回目标，服务实例变化时重建工作区。标签节点使用不含资料路径的独立标识，避免把业务标识当成 DOM 选择器。

[工作区分栏](workspace.md)由 FlexLayout 负责拖动和标签位置。它使用视口坐标计算尺寸，因此[第三方样式适配](../../../apps/web/src/workbench/layout/flexlayout.module.css)在测量区域抵消外层缩放，再分别缩放标签、内容和工具栏。修改缩放、标签高度或浮层时，同时验证主窗口和独立窗口的指针命中、菜单归属、隐藏的自动标签和拖动分隔线。

[快速导航](../../../apps/web/src/workbench/navigation/quick-navigation.tsx)由会话列表的「搜索工作区」或 ⌘K（其他平台 Ctrl+K）打开。普通检索按项目、会话、Agent、知识库文档和功能页面分组。范围默认是当前设备，选「全部设备」时仍按来源路由同名结果。文档按页查询，离线设备不自动重连。输入 `>` 切换到操作模式。焦点从输入框进入结果后可用上下方向键跨组移动，回车打开，Esc 取消。输入法选词时不触发回车跳转。

Linux [主窗口](../../../apps/desktop/src/main.ts)先安装应用菜单并隐藏菜单栏，再显示窗口并同步网页区域。主窗与独立窗口均启用菜单自动隐藏。保留「编辑」菜单命令、Ctrl+K 快速导航和 Ctrl+Q 退出确认。macOS 继续使用系统菜单。

[快捷键处理](../../../apps/web/src/workbench/navigation/quick-navigation-shortcut.ts)在主窗口和[独立窗口](../../../apps/web/src/workbench/components/design-provider.tsx)分别监听键盘事件。Electron 应用菜单经 `workbench:quick-navigation` 通知主渲染进程，工作台按最近获得焦点的窗口挂载弹层。菜单和键盘同时命中只打开一次。弹窗显示前先遮挡原生网页，若来源窗口在等待期间关闭，迟到的遮挡回执仍须释放。

快速导航的主窗口使用 Radix，独立窗口通过[共享弹窗组件](../../../apps/web/src/workbench/components/ui/dialog.tsx)的原生 `showModal()` 打开。两者共用搜索内容和外观。这里的窗口区别影响键盘操作。当前 Radix FocusScope 检查结果节点删除和 Tab 时读取主文档的焦点，跨窗口检索会让输入框丢失焦点。升级后应在独立窗口逐字输入、切换范围、按方向键和 Tab，再检查 Esc 后草稿与光标。

工作区搜索单独占一行。各分类的筛选按钮紧挨标题行加号左侧，项目刷新按钮位于筛选左侧。筛选与加号共用无框图标按钮，展开筛选后也不保留背景色。筛选项和已选条件在标题与结果列表之间展示，仅作用于当前设备的列表。同一栏多选取并集，多栏同时设置取交集。项目设备、项目分组、归档状态都由 `MultiFilterBar` 呈现。设备维度单选，选择远端会打开对应设备的项目工作区。其余维度保留多选。

用键盘移除[已选条件](../../../apps/web/src/workbench/navigation/filter-summary.tsx)时，焦点依次优先落到下一项、上一项、同一列表的筛选按钮。按钮标识按工作区区分，在所属窗口查找。外部刷新条件或焦点已经移走时不重新聚焦。

[功能栏](../../../apps/web/src/workbench/workbench-rail.tsx)的展开状态由工作台实际可用宽度决定。左侧主入口从「会话」「群聊」开始，之后依次为「浏览器」「计划任务」「知识库」「资源库」「Agent 设置」「设备」「默认设置」。左栏的排列独立于快速导航检索顺序。[NavigationAction](../../../apps/web/src/workbench/components/ui/navigation-action.tsx) 在图标和带文字两种显示下共用操作与可访问名称。图标模式隐藏会挤占按钮宽度的滚动条，上方入口仍可用滚轮或键盘纵向滚动，底部的导航开关常驻主题按钮上方，Electron 另有退出确认。导航开关只控制当前页面的导航，页面没有可用导航时禁用。「Agent 设置」提供 Agent 管理和引擎配置入口。

[分隔线](../../../apps/web/src/workbench/layout/resizable-navigation.tsx)可拖动，也支持左右方向键与 Home、End。各页面都可直接拖动。分隔线在按下时捕获指针，原生网页需要让出显示区域时，[布局客户端](../../../apps/web/src/workbench/layout/chrome-client.ts)先等待遮挡确认。等待期间只记录最后的目标宽度，松手后自动提交并恢复展示，取消时放弃未提交的宽度。原生布局的保存回执不确定时，网页继续隐藏。仅出错时显示「读取当前布局」操作，从主进程重新核对，不重放原写入。[主进程布局对象](../../../apps/desktop/src/browser/chrome-layout.ts)在当前展示周期内保存宽度，重启时从默认值开始。消息菜单在打开时按触发元素所属文档定位，避免移出标签后菜单仍留在主窗口。

「项目」「对话」「Agent」「原生」切换同一侧栏的结果列表。各视图共用标题、数量、右侧操作与[双行条目](../../../apps/web/src/workbench/navigation/row.tsx)。标题数量分别统计筛选后的项目、两类会话的合计、Agent 组或原生会话。项目数不包含「未指定项目」里的会话。加号对应新建项目、普通会话、Agent 或原生会话。

普通会话按消息活动序号排序。混排时用普通会话最近一次执行开始时间与[原生目录的更新时间](native-sessions.md#新建与导航)比较。这个时间用于决定插入位置，可能早于实际回复时间。

筛选条件按视图与执行服务实例隔离，同一视图收起筛选或切换分类后仍保留选择。「对话」和「Agent」使用相同的 Agent、所属项目维度，重置只影响当前列表。已打开会话和正在执行的任务不依赖筛选结果。「Agent」按最近活动排列成员及其普通会话，无筛选时没有会话的 Agent 排在最后。指定筛选条件后只显示包含匹配会话的组。内部群成员会话不参与普通列表。

首次创建 Agent 的向导不作为「会话」的返回位置。返回时恢复同一服务的工作台，未保存的修改仍经过离开检查。

主进程拥有窗口、浏览器视图、选择框和系统通知。会话工作台与其他页面共享 React 界面；会话、文件和文档可以分栏或独立成窗。计划任务、资源库、Agent 设置、设备、默认设置和承载原生网页的浏览器标签留在主窗口。原生网页和工作台渲染器分别管理，呈现前必须验证窗口与来源。

主窗口和独立窗口使用 FlexLayout。Electron 按主服务和执行设备隔离保存布局。
`cwb-formal-dock-v1:` 下的布局用分组索引树保留分栏方向和比例，仍可读取没有树的旧布局。恢复前检查会话和 Agent 是否匹配，并验证文件相对路径。群聊和文档等标签保存类型和实体标识，恢复时校验标识并重新请求内容。独立窗口通过「标签导航」选择当前窗口的标签。Dashboard 不读取桌面布局。保存混排分栏时按过滤后的标签重新计算选中位置。

#### 原生会话标签恢复

[布局保存与恢复](../../../apps/web/src/workbench/layout/persisted-conversation-dock.ts)为已关联的原生会话保留标签位置。主服务布局由 [Electron 宿主](../../../apps/desktop/src/runtime-host.ts)按数据来源隔离。单个原生标签只记录 `nativeDeviceId`、`associationId`，Worker 另有配对的 `hostId` 和 `remoteInstanceId`。布局不保存会话标题、首句、工作目录、正文、文件、草稿、临时权限或执行回执。未关联的新建页和导入预览不在恢复范围内。

恢复时先使用通用标题「原生会话」。保存的运行实例仅用于定位旧标签，不能代表当前设备或连接授权。按原登记、设备和关联去重，避免同一服务重启后产生重复标签。核对和离线规则见[原生会话标签](native-sessions.md#会话标签与轨迹)，实窗验证见 [NS22](../requirements/NS22.md)。

#### 独立窗口与布局写回

[独立窗口](../../../apps/web/src/workbench/layout/conversation-dock-view.tsx)用当前窗口活动分组的选中标签决定标题、标签导航的选中项和工作区工具的目标。重启恢复时可能还没有活动分组，此时读取该窗口第一组的选中标签。切换或改名时更新标题，无标题时显示应用名。主窗口仍沿用自己的活动组和标题。

[布局视图](../../../apps/web/src/workbench/layout/conversation-dock-view.tsx)在开始读取原布局前禁止写回，并要求保存时所属数据源仍就绪。主窗口需要连接就绪且存在会话快照，Worker 按该设备的可用状态判断。退出时服务可能先清空快照，随后独立窗口才关闭。如果此时保存，无法核实所属 Agent 的会话标签会被过滤，覆盖上一次有效布局。正常使用时主动关闭标签或独立窗口仍会更新布局。见[关闭和恢复回归测试](../../../apps/web/src/workbench/layout/conversation-dock-view.test.tsx)。

Electron 和 Dashboard 共享 [Claude + 全局配色](../../../apps/web/src/workbench/tokens.css)。浅色定义在 `:root`，深色在 `:root.dark`。客户端本地的 `cwb-workbench-theme` 保存 `light`、`dark` 或 `system`，未设置时使用浅色。工作台和 Dashboard 登录页跟随系统时共用颜色偏好监听。[独立窗口](../../../apps/web/src/workbench/components/design-provider.tsx)使用自己的文档根元素及弹层容器。页面和浮层不再单独启用主题。

浅色主操作的小字、深色归档菜单和登录错误仍受原色对比度限制。发送操作使用箭头图标。实测色对与禁用态合成结果见 [R23](../requirements/R23.md)，不在业务页面单独覆盖颜色。

两个正式入口都加载 [Tailwind 基础层](../../../apps/web/tailwind.css)。基础层统一文档文字、原生颜色方案、最小窗口内容宽度与减少动态效果偏好。按钮和表单字体由[共享控件](../../../apps/web/src/workbench/components/ui)决定，避免文档级重置覆盖输入框字号。原生网页的内容由网站自己排版。

[工作台外壳](../../../apps/web/src/workbench/components/ui/workbench-frame.tsx)按[导航布局](../../../packages/desktop-contracts/src/browser-chrome.ts)的 `effective.workspaceHidden` 决定是否隐藏主区，避免侧栏仍有剩余空间时右侧出现空白。[可拖动导航](../../../apps/web/src/workbench/layout/resizable-navigation.tsx)将视口宽度换算为缩放前的布局宽度，保持拖动边缘与实际显示一致。窄窗选择会话后的自动收起由[导航行为](../../../apps/web/src/workbench/use-workbench-shell.ts)负责。

[多选筛选](../../../apps/web/src/workbench/components/multi-filter-bar.tsx)使用[下拉菜单](../../../apps/web/src/workbench/components/ui/dropdown-menu.tsx)的紧凑规格。宽高上限与 Radix 可用空间取较小值，长名称可折行。收起条件后，[已选摘要](../../../apps/web/src/workbench/navigation/filter-summary.tsx)和结果分别滚动，短窗给结果保留可点击区域。普通操作菜单沿用默认高度。

[桌面原生启动底色](../../../apps/desktop/src/window-theme.ts)用于主窗口、工作台视图和独立窗口。创建时渲染进程还没读取本地偏好，因此先使用默认浅色。已选深色的客户端可能短暂看到浅色底。文档挂载后由主题提供器应用偏好。[底色测试](../../../apps/desktop/src/window-theme.test.ts)将原生值和浅色背景变量对照。无桌面桥时[工作台入口](../../../apps/web/src/workbench/Workbench.tsx)仅显示打开方式，不初始化执行客户端。

`cwb-workbench-appearance` 在客户端保存界面缩放和聊天字号。FlexLayout 按视口像素计算分栏，主窗口在测量层抵消外层缩放，标签和正文再按客户端偏好缩放一次。独立窗口直接缩放内容和控件。外观随窗口上下文更新，不能通过修改这些值给原生视图授予输入权限。主窗口关闭动作在桌面数据目录的 `window-close-v1` 保存，默认最小化，也可进入正常退出流程。登录启动开关只在已打包的 macOS 发行版提供。

读取与修改桌面设置的 IPC 仅供 Electron，Dashboard 不得转发。打开目录使用本机应用数据目录，打开项目主页使用主进程固定的地址，渲染层不能指定任意路径或链接。

### 本机服务管理

[本机服务页](../../../apps/web/src/workbench/features/local-server/page.tsx)通过桌面桥读取本机状态，主服务离线时仍能使用。Dashboard 没有该入口。排查启停操作时先区分三个对象。

- **当前工作台连接**由 [PrimarySession](../../../apps/desktop/src/primary-session.ts) 选择。切换时关闭独立窗口并清空未发草稿。附加独立服务不会自动停止原自有进程，连接描述文件由主进程选择和读取。
- **Electron 自有服务**由[独立的状态与命令入口](../../../apps/desktop/src/runtime-session.ts)管理。即使工作台已连接其他主服务，这一栏仍可显示原自有进程。命令携带预期修订和请求标识。停止后保留管理界面，确认停止后才允许启动。
- **独立本机服务**仅在 Linux x64 支持安装和启停。[安装列表](../../../apps/web/src/workbench/features/local-server/independent-page.tsx)区分读取中、读取失败和确认空列表。包复制不会启动或切换工作台。选中安装记录后，[客户端](../../../apps/web/src/workbench/features/local-server/independent-client.ts)清除先前的状态和文件核对结果。读取当前状态才允许启停，停止绑定最近读取的实例。原回执只说明那次命令的结果，不能替代下一次状态读取。

## 边界与故障处理

关闭视图、退出 Electron 和停止独立 Server 分别处理。自有 Server 可在管理窗口停止并重启。退出前确认自有服务停止结果，连接到独立主服务的客户端退出不停止该服务。

独立本机服务的[操作记录](../../../apps/desktop/src/local-server/ledger.ts)按目录在同一桌面主进程中排队读写。独占创建文件后到同步完成前，查询单条回执和枚举列表都要等待写入结束。读取已落盘结果优先，否则按查询完成时当前管理器实际持有的请求判断是否仍在进行。不同目录各自处理。该队列不跨进程，重启后仍须严格校验文件身份、权限与内容。未收到结果的完整意图保留为未知，损坏记录拒绝读取，不重放原命令。回归见[并发与中断测试](../../../apps/desktop/src/local-server/ledger.test.ts)。

本机启停和复制的应答可能晚于轮询。只有同一请求的确认结果能解除对应的「结果待核对」错误，查询其他记录不会清掉它。独立服务从记录列表重新读到同一确认也有效。先收到确认、后收到原调用失败时，保留确认结果。核对不重发命令，状态读取另行报告。回归见[自有服务回执](../../../apps/web/src/workbench/features/local-server/client.test.ts)和[独立服务记录](../../../apps/web/src/workbench/features/local-server/independent.test.tsx)。

## 接口与验证

主要实现及注册入口按调用职责分别见[main.ts](../../../apps/desktop/src/main.ts)、[preload.ts](../../../apps/desktop/src/preload.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 01、23、47 的回归入口包括[quit-controller.test.ts](../../../apps/desktop/src/quit-controller.test.ts)、[workbench-window.test.ts](../../../apps/desktop/src/workbench-window.test.ts)。

发行入口 `pnpm package:desktop` 默认构建本机平台，可使用 `--platform` 明确选择构建目标。构建缓存、双平台工作流和显式输入的边界见[发布指南](../release/README.md)。

默认包目录直接包含可执行程序或安装包、校验和及清单。Linux AppImage 只保留简体中文、繁体中文和美式英语语言包，第三方声明随外部 `manifest.json` 分发。macOS 安装包继续内置声明。
