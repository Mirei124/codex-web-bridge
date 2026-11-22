# U6b 主 Server 导航与列表验证

状态：root已独立验证主Server功能、焦点和双行条目布局；最后summary role语义修正通过相关检查，等待root记录最终验收。远端U6c及native OS真实遮挡未完成，不宣称整个U6/U2/U3完成。

## 实现范围

- 主Server默认显示当前已授权snapshot中的全部普通会话，不再受selectedAgent/selectedProject导航上下文暗筛；project.route仍保留本身项目内容，侧栏筛选不改route或执行。
- 显式Agent/会话所属项目/共享标题搜索；项目列表独立group/status筛选，默认隐藏归档项目，归档项目内普通会话仍在all会话可找到。undefined分组与真实名“未分组”用不同tuple key与不同标签显示。
- Semi Button/Input/Tag/Select/Modal及官方icons替换此次导航/列表/Welcome控件。顶部持续显示当前条件、单项Tag清除及重置。项目loading/error独立显示；列表使用Workbench当前instance已fence的snapshot.projects，刷新项目同时更新其独立client及当前snapshot，不混入旧设备catalog。
- 筛选Modal在await既有BrowserClient.coverPresentation确认后才挂载。Select portal放在Modal子容器，motion=false；正常afterClose才释放展示，卸载/迟到hide有清理；焦点在afterClose后RAF返回触发按钮，且防止旧回调抢用户新焦点。未新建owner/nonce、未改native246边界、未发业务stop/resume。
- 当前会话被过滤隐藏时仍保持页面/消息/任务，显示明确提示；reset恢复all列表，不导航、不cancel、不切目录。旧workbench.css仅删除38行旧input/direct-child样式，新feature CSS对齐Semi content slot的头像/双行条目/欢迎卡片和长摘要；rail/sidebar宽度不变。

## 可复跑检查

Web目录运行：

```sh
node node_modules/vitest/vitest.mjs run src/workbench/navigation/filters.test.ts src/workbench/navigation/filter-dialog.test.tsx src/workbench/navigation/filter-integration.test.tsx --maxWorkers=2
node node_modules/typescript/bin/tsc --noEmit
```

3文件10测试通过。Modal回归覆盖hide未确认不显示、hide失败不显示、迟到cover卸载释放、Select真实portal DOM收起后release与焦点恢复；集成回归覆盖多Agent多Project、群专属隔离、导航不暗筛、隐藏当前running会话不改route/cancel、reset恢复。root独立重跑10通过。完整Web420/0报告 `/tmp/cwb-semi-u1/u6-web-tests.json`（随后仅feature布局/afterClose焦点及summary role修正，相关10与typecheck再通过，未重复全量）。

fresh最终构建 `/tmp/cwb-semi-s1/u6-primary-final/dashboard-ui`，631 source/31 asset/25实际bundled dependency，真实notices保留原始声明/许可；没有改依赖声明或锁文件。最终真实入口18989已切到此构建。

## 真实隔离入口与证据

Dashboard `http://127.0.0.1:18989`，私有口令 `/tmp/cwb-semi-u6/dashboard-password`；Server18988。root与实现者使用不同session，不操作对方会话。最后role修正更换gateway临时口令，需要刷新重新登录；Server不重启，运行任务保留。

Server使用真实RuntimeService/SQLite/HTTP，只有adapter被受控挂起，不调用用户模型/账号。数据为2个Agent、3个项目（无分组/真实“未分组”/归档）、4个普通会话、1个权威group专属会话；Alpha有1项实际running执行。`/fixture-metrics`需私有token，只投影状态/cancel计数/请求method+URL，不输出凭据。root独立两次确认cancel0/running、仅原POST /executions；实现者最终同值保存在 `/tmp/cwb-semi-u6/metrics-after-filters.json`。filter操作无新增业务写入。

root独立18989确认：默认4普通会话、归档项目隐藏、两种分组区分；Alpha页面用Beta筛选后URL/可见Alpha标题/运行任务不变；reset恢复4条；完成关闭焦点回筛选按钮；浅深头像/双行列表已目视，scrollWidth=viewport1280，errors为空。

实现者真实Select键盘检查：开着下拉第1次Escape只收listbox，焦点留combobox；第2次Escape关闭Modal并回筛选按钮。最终浅深截图 `/tmp/cwb-semi-s1/u6-sidebar-top-{light,dark}.png`、`u6-reviewed-light.png` 已目视。侧栏axe0 violations；incomplete里滚出可视区的color-contrast需要按实际滚动检查，不宣称全页无缺陷。原summary无语义aria-label项已通过role=group修正。

长中文+78字母摘要，1280与360宽均document.scrollWidth=viewport、sidebar client/scroll=259/259、summary=227/227，无横向溢出；Tag可换行，清除/重置可见。截图 `/tmp/cwb-semi-s1/u6-long-filter-wide.png`、`u6-long-filter-narrow.png` 已目视；原始度量 `/tmp/cwb-semi-u6/long-summary-evidence.json`。窄屏侧栏展开时主体按既有响应式隐藏，route/驻留conversation仍保留，不误称为所有pane同时可见。

保留fixture到root验收完成。Server脚本拒绝对已有runtime.sqlite再次播种，防止误重放原任务；不要为了重启随意删除该proof。正常清理只对本fixture已知PID发SIGINT/SIGTERM，由脚本正常完成受控任务、stopOwnedExecutions与app.close；不强杀用户进程。Dashboard可独立关闭，不停止Server。早先startup参数错误在监听/提交任务前结束的数据库另存failed-before-listen.sqlite，未重放任何原执行。

## 剩余与下一批具体范围（仅方案，未编码）

U6c远端先行：

1. `features/devices/workspace-model.ts`/`workspace.tsx`把现有remote-conversation按当前selectedAgent隐式过滤改为本target已加载普通会话默认全量，独立筛选状态使用hostId/instanceId/connectionGeneration。选另一Agent会话需明确更新导航Agent上下文，但不改会话Agent或筛选；专属群会话仍只经原group入口。
2. 复用deriveNavigationLists/useNavigationFilters/受控筛选Modal，明确设备别名与来源；外层未读snapshot显示尚未读取/加载/未连接，缓存离线标识清楚，不凭空聚合其他设备。保留remote resident消息/unknown send/steer和原回执，不自动重发或cancel。
3. `features/projects/remote-page.tsx`移除group??“未分组”合并，复用真实group key及独立status/search，默认active，已有选中project仍可在被筛选隐藏时保持打开；明确其独立异步catalog loading/error。相关remote adapter/source grant/CAS保持不变，不顺带重写lifecycle。
4. 增回归：两远端/同名ID不串源、未读不报无会话、筛选隐藏当前远端会话仍保留执行/草稿、跨Agent选择仍使用会话固定Agent、unknown不重发、真实无分组与同名字符串、归档显示/恢复。若无真实SSH执行设备，只能记录回归通过，不把mock fixture冒充远端端到端验收；由root安排对应真实验收入口。

然后再排已审的会话独立model/effort偏好协议、共享composer与U4消息/trace改造。用户已明确startDurable取最新本会话偏好/最新profile、启动保存本轮有效值、engine-default首次回合前解析并沿retry；模型目录失败仍允许显式手选自定义模型/等级，不能用目录白名单禁用。该协议尚未编码。

U2 rail拖动、U3统一中央dock/resize与native真实bounds同步、其他页面Semi迁移/旧样式清理、S7 Electron实际验收继续待实施；本批不把Dashboard截图当nativeOS遮挡证据。

## U6c 远端集成（已实现，root独立验收pending）

远端workspace复用同一selector/useNavigationFilters，scope为hostId/instanceId/connectionGeneration；未选Agent时默认当前已读取设备全部普通会话，导航Agent不暗筛。选另一Agent会话只同步导航上下文，不修改会话Agent。筛选隐藏当前会话时保留当前option/页面并提示。摘要抽为NavigationFilterSummary供主/远端共用，Modal增加conversation/project适用范围；生产ConnectedDevicesPage把同一个browserClient.coverPresentation传入，active/visible=false仅卸载弹层子树，处理迟到cover，不重建resident workspace。register隐藏路径亦纳入visible。

远端project复用真实group key、search、status，缺group与实际“未分组”分开；默认active。项目自己异步catalog的loading/error/成功读取状态独立，自动及人工刷新共用scope fence，失败后人工成功可正确显示已读空；已读零项目、筛选无匹配、未读取分别提示。选中项目被筛掉不切page。未改adapter/source grant/CAS/unknown查询、消息/steer发送、执行调度或native几何。

验证：

- 全Web83文件426测试通过；新workspace模型2项覆盖跨Agent、两个驻留设备同ID、断连代变化仅清filter而保留messages/unknown-send、不发送/取消、专属群会话拒绝。RemoteProjects5项包含分组/status/当前project保持、Select隐藏释放、读取失败→人工刷新成功；共享Modal6项（active清理两项已单独提交cb8fc7e）。
- fresh private production build `/tmp/cwb-semi-s1/u6c-remote/dashboard-ui`，632sources/31assets/25实际bundled dependencies，原始license/notices收集成功。无依赖声明/lockfile变更。
- 真实Dashboard `http://127.0.0.1:18993`，私有口令 `/tmp/cwb-semi-u6c/run2/dashboard-password`。primary18990到workerA18991/workerB18992经真实authenticated HTTP routing，两worker同Agent/conversation/project IDs、不同instance/名称/目录。SSH管理响应是受控fixture，不是真实SSH主机验收。`targets.json`/`ids.json`保存在run2。曾有fixture初始化/manager注册时序失败，旧数据保留；可运行上一代受控task正常finish并确认进程退出后才用新数据generation，未重放旧任务。
- 自身session semi-u6c实际A默认两普通会话；跨Agent选B同步导航Agent；A运行页筛Beta仍原hash/h2。B同ID只显示B内容且无A草稿，返回A重开原会话保留未发送草稿。真实Select两次Escape后焦点回launcher、0listbox/Modal。浅深截图已目视；360宽长summary doc/scroll均360、summary262/262，截图`/tmp/cwb-semi-u6c/remote-narrow-long-summary.png`；remote filter axe0violations/0incomplete，browser errors空。
- `/tmp/cwb-semi-u6c/metrics.mjs`只读SQLite与实际worker请求日志，证据run2/metrics-evidence.json：两个执行均running，每worker唯一mutation为初始化POST /executions，cancelRequests0。该证据是实际HTTP/数据库状态，不将模拟adapter计数冒充生产取消证明。root可复跑脚本；不需要读取Server凭据。

保留fixture到root验收结束，不自行停止其任务。nativeOS真实遮挡与真实SSH仍未验证；U2/U3、model协议及其他页面迁移不属于此批。
