# 浏览器工作台网关

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/web/dashboard.html`, `apps/dashboard/src/assets.ts`, `scripts/sea/dashboard-ui.mjs`, `apps/web/src/dashboard/app.tsx`, `apps/web/src/dashboard/bridge.ts`, `apps/dashboard/src/gateway.ts`, `apps/dashboard/src/options.ts`, `apps/web/src/dashboard/main.tsx`, `apps/web/src/workbench/components/design-provider.tsx`, `apps/web/tailwind.css`, `packages/runtime-core/src/knowledge-contracts.ts`
>
> 历史记录：[zero-argument-startup.md](../archive/implementation/zero-argument-startup.md)

## 职责与行为

浏览器标签显示「栖台 Qitai」。网站图标和工作台使用同一份[小图](../../../assets/brand/web/qitai.png)。网关验证图标路径、资源清单和 PNG 文件头，通过 `image/png` 返回。登录页只需访问本机网关，无需外部图标服务。命令仍为 `cwb-dashboard`。

每个 Dashboard 实例连接一个主 Server。网关生成启动口令，维护浏览器会话、CSRF、固定 RPC 和事件流。工作台渲染共享客户端页面，凭据和服务连接由网关持有。

[共享样式入口](../../../apps/web/tailwind.css)用[工作台变量](../../../apps/web/src/workbench/tokens.css)设置页面最小宽度为 360 CSS 像素，登录和进入工作台后都适用。以浏览器缩放后的页面可用宽度为准。320 像素视口存在横向滚动，不要求在一屏内展示所有操作。

[登录入口](../../../apps/web/src/dashboard/main.tsx)在工作台挂载前就使用[全局配色](desktop.md)，初次渲染读取此客户端的明暗偏好。登录卡片复用工作台输入框和图标按钮。通过「显示临时口令」和「隐藏临时口令」切换输入框可见性，登录仍经 Dashboard 网关处理。

[共享主题提供器](../../../apps/web/src/workbench/components/design-provider.tsx)包住登录页和工作台，选择「跟随系统」时两者都监听颜色偏好，手动选择浅色或深色后不再跟随。两个客户端从[同一个 Tailwind 入口](../../../apps/web/tailwind.css)引入样式，显式扫描 Dashboard 目录。验证正式构建时应检查登录页独有的选择器，工作台使用同名工具类可能掩盖遗漏。

[登录表单](../../../apps/web/src/dashboard/app.tsx)检查 `GET /api/session` 后才开放提交，显隐按钮不提交表单。登录期间阻止重复提交，失败显示固定提示并将焦点还给口令框。网关每次启动生成临时口令，登录会话有效期为 8 小时。退出或过期都会卸载工作台、清空口令并恢复隐藏。

群图片通过[网页桥](../../../apps/web/src/dashboard/bridge.ts)的 `POST /api/rpc/upload-group-image` 逐张提交。[网关](../../../apps/dashboard/src/gateway.ts)核对操作名并单独使用 `groupImageRequestBodyLimit`，普通 RPC 沿用原限制。群消息通过图片标识关联已上传内容，预览通过 `group-image-thumbnail` 读取。

[原生 CLI 会话](native-sessions.md#原生会话协议)通过 `POST /api/rpc` 的 `native-session` 操作进入[共用处理器](../../../packages/workbench-host/src/broker.ts)。沿用登录、控制权和 CSRF 校验。浏览器不直连 Worker 或 CLI。事件通过同一操作分批读取，不在工作台通用事件流广播原生会话正文。[浏览器桥](../../../apps/web/src/dashboard/bridge.ts)按内部操作区分读取失败和写入结果未知，失联后不能自动重发。

## 边界与故障处理

本机默认发现使用私有连接文件。开放网络访问需显式配置对外 origin；反代负责 HTTPS。浏览器里的目录选择、任务和资料属于执行设备；网页人工接管需要同机 Electron。

[浏览器通信层](../../../apps/web/src/dashboard/bridge.ts)在事件流中断后核对会话，仍有效时按原游标重新连接。登录失效和暂时断线要分别处理。401 先按状态码处理，不能依赖错误正文能否解析为 JSON。主动退出期间，网关可能先关闭事件流、再返回退出结果。此时等退出请求完成，成功回到普通登录页。已确认登录失效才显示过期提示。退出结果不确定且没有失效证据时允许用户重试退出。

读取失败提示覆盖初始化状态和快照、来源目录、设备、引擎配置、资源、项目、计划、默认设置以及下列两组。只读和写入都经固定 RPC，不能按 HTTP 方法区分。网络中断后允许重新读取。写入丢失回执时保留核对提示，不自动重发。

- 工作区范围、事件、文件树、路径查找、文件预览和 Git 状态、历史、提交详情、差异共用[同一组操作](../../../packages/workbench-host/src/api-client.ts)，Worker 由请求中的远端目标区分。提交详情仅读取原提交。
- 知识库列表、正文和 Worker 历史查询是读取。主服务 `knowledge-history` 按[请求校验和读写判定](../../../packages/runtime-core/src/knowledge-contracts.ts)区分，只将 `history`、`version`、`trash` 归为读取。移动、删除、恢复、清理和独立的 Worker 历史写入仍可能已经生效。处理见[知识库](knowledge-base.md)。

Dashboard 将 [首发路径搜索](conversations.md#首发目录授权)作为[只读操作](../../../apps/web/src/dashboard/bridge.ts)处理。Electron 和浏览器共享[目录选择校验](../../../packages/workbench-host/src/broker.ts)。主服务允许已登记的工作目录、设备默认目录和未归档项目目录。Worker 通过所选设备的目录回执查找。

主服务与 Worker 的项目列表、单个项目和按请求 ID 查询操作记录都属于读取。查询原操作失败时，[项目客户端](../../../apps/web/src/workbench/features/projects/client.ts)保留待核对请求，并禁止重复保存。创建、更新、归档和移动会话丢失回执时仍按结果未知处理。回归见[传输测试](../../../apps/web/src/dashboard/bridge.test.ts)与[项目状态测试](../../../apps/web/src/workbench/features/projects/client.test.ts)。

## 接口与验证

主要实现及注册入口按调用职责分别见[gateway.ts](../../../apps/dashboard/src/gateway.ts)、[options.ts](../../../apps/dashboard/src/options.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

前端验证见[登录与口令](../../../apps/web/src/dashboard/app.test.tsx)、[失败分类、退出与重连](../../../apps/web/src/dashboard/bridge.test.ts)和[主题切换](../../../apps/web/src/workbench/components/design-provider.test.tsx)。规格 01、47 的回归入口包括[gateway.test.ts](../../../apps/dashboard/src/gateway.test.ts)、[events.test.ts](../../../apps/dashboard/src/events.test.ts)。

发行入口 `pnpm package:dashboard` 默认构建本机平台，可使用 `--platform` 明确选择构建目标。构建缓存、双平台工作流和显式输入的边界见[发布指南](../release/README.md)。

默认包目录直接包含可执行程序或安装包、校验和及清单。第三方声明写入清单中的 thirdPartyNotices。
