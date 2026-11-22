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

### U6 远端列表验收（2026-11-22）

- 实现提交 cb8fc7e、a11ea50：主 agent 审查共享筛选摘要、远端会话与项目接线、按设备/实例/连接代次隔离的筛选状态；隐藏驻留页面仅卸载弹层，不清除工作区草稿或未知回执。首次项目读取失败后手动刷新成功的状态遗漏已退回修正。
- 主 agent 独立执行 4 文件 14 项回归通过，覆盖弹层清理、主导航、跨设备同 ID、断连后未知发送保留、远端项目筛选和刷新。实现者完整 Web 426 项、provenance 5 项、13 workspace 类型检查通过。
- 实际 Dashboard18993 → primary18990 → worker18991/18992：主 agent 确认未选择 Agent 时显示该设备全部普通会话；筛选隐藏 running 会话后 hash、页面标题与未发送草稿保留。第二台设备相同会话 ID 的草稿为空，返回第一台重开会话仍保留原草稿。
- 主 agent 实测无分组与实际名“未分组”分开；筛选隐藏当前项目后详情保持打开，浅深截图已目视，1280px 无横向溢出、浏览器 errors 为空。截图 /tmp/cwb-semi-u6c/root-project-{light,dark}.png。
- 主 agent 独立读取只读 SQLite 与 HTTP 请求日志：两 worker 均 running，各仅原始 POST /executions，cancelRequests=0，无筛选导致的任务写入。此环境使用真实 RuntimeService/SQLite/HTTP 路由及受控执行 adapter；SSH 管理响应是模拟，不作为 SSH 主机或真实模型验收。
- U6 功能验收完成；原生 OS 遮挡/物理命中仍待 S7。下一批实施会话独立 model/effort 偏好协议，再接共享输入栏；发送仅固定正文，启动读取最新偏好并保存有效配置，安全重试沿原值。U2/U3、消息/轨迹与其余页面迁移继续待办。
