# Workspace dock B1 验证

状态：实现与子 agent 验证完成，root 审查/独立实际验收 pending。仅本机只读 workspace dock 中间批次；不是完整 U3。native OS 遮挡仍 pending。

## 独立入口

隔离数据 `/tmp/cwb-semi-s1`，未使用用户账户或外部引擎。Server `http://127.0.0.1:18971`，Dashboard `http://127.0.0.1:18979`。口令只在私有 `/tmp/cwb-semi-s1/dashboard-dock-password`；刷新登录后点击 `Workspace dock fixture`。root 的浏览器会话不由实现者操作。

最终构建 `/tmp/cwb-semi-s1/dock-final/dashboard-ui`，provenance 同目录上级。`collect-notices.mjs` 可再次收集22个实际打包依赖，结果 `/tmp/cwb-semi-s1/UI-THIRD-PARTY-NOTICES.txt` 与 `ui-dependencies.json`。559 个 source、31 个 asset。Semi 三包2.105.0、FlexLayout0.11.2，保留原始许可/声明。构建没有复用 dist，也没有继承用户 VITE 变量。

进入文件标签并打开 alpha.txt，再把历史标签拖到文件内容左侧边缘，生成左右两组；两侧应同时显示真实 Git 提交与文件内容，文件预览保留。第三组的边缘拖移被 action 策略拒绝；选中 tab 后 Ctrl+Delete 关闭标签。逐个聚焦关闭四标签后应显示“没有打开的工作区标签”，加号菜单可重开，不能自动重开已关闭标签。

这些服务曾发生前台 exec 会话退出（返回0，原因未确认），现改为 detached 子进程、私有 PID/log 文件保留。恢复仅任务 fixture：确认端口已退出后依次执行 `node /tmp/cwb-semi-s1/launch-background.mjs server` 与 `node /tmp/cwb-semi-s1/launch-background.mjs dashboard`。不要操作未知进程或用户服务；仅 Dashboard 重启不会停止 Server。重启会换 Dashboard 临时口令，需要刷新重新登录。此脚本和数据保留至 root 验收结束。

## 验证证据

- `/tmp/cwb-semi-s1/web-dock-final-tests.json`：完整 Web391通过。随后新增翻译回退用例，dock4通过，Web typecheck通过。
- root 命令：`cd apps/web && node node_modules/vitest/vitest.mjs run src/workbench/features/workspace/dock.test.tsx src/workbench/layout/dock-model.test.ts src/workbench/layout/session-layouts.test.ts --maxWorkers=2`。
- private provenance/notices：仓库根执行 `node --test --test-isolation=none scripts/sea/dashboard-ui.test.mjs scripts/sea/notices.test.mjs`，11通过。不要与普通 Vite build 并行（测试会检测 dist 不变）。
- `/tmp/cwb-semi-s1/workspace-final-dark.png`：实际双 pane 深色截图，已目视检查。
- `/tmp/cwb-semi-s1/workspace-final-a11y.json`：dock axe0 violations/28passes；1个关闭态 Semi Dropdown aria-describedby incomplete，不宣称整个页面无问题。浏览器 errors为空。FindBorderBarSize 属官方测量节点，实际 top:-30000px；翻译仅覆盖中文已知 key，其余用公开 I18nLabelDefaults，普通标题保留字面值。
- `/tmp/cwb-semi-live/server.mjs` 是独立 `/tmp` fixture：真实 RuntimeService/SQLite/API，注入受控挂起 adapter，不调用模型或用户账户。Dashboard18981执行关闭四标签→空→重开活动→关闭工作区。`live-before.json`、`live-after.json` 在 `/tmp/cwb-semi-s1`，均 status=running/cancelCalls=0，mutation 列表仅启动时 POST /executions。这不是只靠 React mock 的 cancel0 推断。该受控任务与数据仅供验收，清理使用 fixture SIGINT 正常完成任务，不强杀业务。

## 范围限制

布局仅每 bridge/generation 内存缓存；refresh 持久恢复待中央统一 dock 的稳定身份方案。`primary` 不能作为跨 Server 持久作用域，origin 相同不证明同一账户或数据。未新增 DesktopState/跨包协议。多 conversation、中央统一 dock、rail/三区 resize、native 实际 bounds 同步、U1/U4/U5/U6 和其他页面 Semi 迁移都待后续授权。Agent/engine 创建后固定，composer 首发前才选 Agent/引擎的边界未改变。

## 文件行对比度修正

官方 Semi Button 的 type=tertiary 避免 primary 蓝字与浅色选中背景只有4.37对比度；保留 aria-pressed=true、既有背景与轮廓。相关 sidebar/dock9测试、Web typecheck通过。独立生产 Dashboard18982，口令 `/tmp/cwb-semi-s1/dashboard-contrast-password`，构建 `file-contrast-final/dashboard-ui`。真实选中 alpha.txt 后浅深 axe均0 violations/28passes，原Dropdown 1 incomplete；`file-contrast-{light,dark}-a11y.json`、`file-contrast-{light,dark}.png` 保存在同一私有fixture目录，截图已目视。18979保持root原验收构建，未重启。此修正待root审查。
