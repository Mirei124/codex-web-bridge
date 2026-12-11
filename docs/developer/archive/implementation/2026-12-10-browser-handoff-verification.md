# 2026-12-10 浏览器接管和归还复验

规格 19、50、57。依据[确认规格](../product/2026-11-24-confirmed-workbench.md)、[交付清单](2026-11-24-workbench-delivery.md)和[工程约定](../../engineering-conventions.md)。

- [x] 审计原任务接管、操作结果未知、切页、归还及取消路径。
- [x] 核对空闲归还、当前或最近会话、群私有投递、目标变化确认和无目标释放。
- [x] 用真实 Electron 与本地页面验证点击次数、最后标签和对话投递。验证 Dashboard 只读。
- [x] 定向回归及自审。
- [x] 用更新后的真实 Electron 复验慢导航接管。

## 修复

隔离的真实 Electron 中，Agent 正等待本地网页慢导航时接管。旧宿主立即收回原生自动化控制，导航结果转为未知，接管保持待确认。导航结束后再次核对仍没有取得人工控制。

宿主接受接管后立即阻止后续命令执行，并等待已派发的当前操作与命令回执队列收尾，再停止自动化控制和确认接管。每次操作继续使用已有执行时限。接管结束、浏览器归还与原任务续行沿用已有的回执与状态。定向用例使当前操作先返回未知，验证接管在此之前不切人工、也不接受新命令。

## 正常入口证据

- Linux 无头真实 Electron WebContentsView、独立主 Server、两个本地网页、合成 Codex App Server。人工接管后，实际点击第二页一次，离开浏览器视图再回来仍保留接管。切到第一页并实际点击一次，两页计数均为 1。填写备注后从“完成接管”归还，续行回执的来源会话为 `original`，位置保持最后选中的 `/one`，查询串和哈希已从回执净化。合成引擎在同一会话实际收到备注，续行完成。
- 独立运行中，Agent 经正式 MCP 主动请求。Electron 点击接管、取消原任务续行，填写备注并完成，回执 `suppressed-cancelled`，保留原会话与备注，合成引擎无新增续行。
- 更新后的真实 Electron 在 9 秒慢导航仍在途中时点击接管。Server 等待超时先显示待核对，使用“核对状态”后接管变为 `human`、请求为 `accepted`。原导航回执 `applied`，网页服务只收到一次慢请求，两页点击计数仍各为 1。取消续行后归还为 `suppressed-cancelled`，浏览器回到空闲。
- 同一 Server 的实际 Dashboard 使用临时登录。待处理列表可见原 Agent、原会话与请求原因。只读浏览器页显示原会话、原因和慢导航未知回执，页面无接管、手动浏览、完成接管或取消续行按钮。
- 群私有通知投原群、空闲当前/最近目标、填写备注后目标变化、无会话仅释放和未知归还不重放，使用现有 Server 与 Web 用例复验。另见[上轮空闲多标签与 Wayfire 验收](2026-12-08-electron-browser-return-acceptance.md)。本轮实际点击使用 CDP 驱动 Electron，未重复 Wayfire 实体输入，未调用线上引擎。

## 回归

- Server 浏览器服务、API、续行、空闲归还和手动会话 67 项。
- Web 浏览器页、浏览器客户端与 Dashboard 40 项。
- Desktop Host、命令、驱动、呈现、WebContentsView 与独立 Server 绑定 78 项。WebContentsView 测试的事件监听器数量警告未导致失败。
- Desktop 类型检查、本批文件 Prettier 与 `git diff --check` 通过。

隔离测试结束后已关闭 Electron、Dashboard、主 Server 与本地网页进程，并移除临时配置和凭据。
