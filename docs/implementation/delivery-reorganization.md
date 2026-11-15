# 三种交付物的结构整理与旧版清理

2026-11-15 用户确认目标为 Electron（Linux/macOS）、可在远端安装的 Server CLI、启动
浏览器工作台的 Dashboard CLI。用户随后要求先组织必要目录与打包脚本骨架，清理旧版
无用代码，最后讨论细节再开始实际功能实现。本批只落实这一准备阶段。

## 交付边界

- `apps/desktop`：Electron 宿主，Linux/macOS 为交付目标；保留当前已实现的新版桌面功能。
- `apps/server`：现有新版 runtime 的 Server CLI，执行、持久化、队列、cron、SSH 和模块 API
  继续由服务端承担；不将旧 Bridge/tmux 路径包装成新版 Server。
- `apps/dashboard`：新增 Dashboard CLI 工作区和明确的帮助/占位入口。后续提供 WebUI
  托管、浏览器认证与受控服务器连接；本批不监听端口、不发起连接、不伪装这些能力已可用。
- `apps/web`：新版工作台 UI，供 Electron 和未来 Dashboard 共用；Web transport 与文件选择、
  浏览器画面/接管等差异本批不实现，不把原 Electron preload 直接当 Web API。
- `packaging/{desktop,server,dashboard}` 与统一构建/打包脚本：定义产物边界、构建入口和
  后续接入位置。可运行构建保持真实；安装器尚未实现时须明确失败或仅在显式 plan 模式
  输出方案，不能生成假安装包或静默成功。输出目录与源码/用户数据分开。

不提前确定安装包格式、CPU 架构矩阵、最低系统版本、Node/浏览器驱动随包策略、签名或
公证；不增加自动更新、远端守护重启或公共应用 API 端口。

## 清理方法

以新版实际 import/构建/测试依赖闭包决定，分完整检查点提交：

1. 提供三产物目录、CLI/构建/打包骨架及相应说明，保持现有新版构建可用。
2. 删除旧版 Bridge CLI/daemon/API/Web 页面及只服务它们的脚本、测试与依赖；移除废弃
   构建入口和旧 pkg 打包链路。纯界面 Demo 不再作为实际功能入口，按引用边界清理。
3. 更新 README、架构、源码导航与当前产品规则，保留历史产品决定/实施证据，不重写历史。

已发现需保留/拆出的共享依赖：

- 新远端管理器引用 `apps/server/src/host-key.ts`，后者使用 `@cwb/config`。
- `RuntimeStorage` 当前借助 `packages/storage/src/index.ts` 的 SQLite 基础连接。
- 新版工作台复用 `apps/web/src/MessageContent.tsx` 与相关样式。
- `packages/codex-client` 和 `packages/remote-runtime` 仍为新版引擎/SSH 提供能力。

不能因目录较旧直接删除这些共享部分；必要时先提取共享层，再移除旧业务。不得删除用户
原生配置、应用运行数据或本地参考仓库；用户细节优化 TODO 不读取、不修改、不暂存。

## 不属于本批的行为变化

新 Dashboard 的认证/连接方案、浏览器宿主与接管传输、多客户端控制权、独立 Server 与
Electron 自有服务的关闭语义尚需下一轮细化。本批不改变现有运行时生命周期。
之前“不提供最终浏览器产品”的范围由用户本次新交付目标替换；既定 Memory 后置、
子话题后置和 Agent 跨设备调用浏览器不做等范围不自动扩大。

## 验证

编码由一个子 Agent 串行进行，Root 审查与独立检查。各完整检查点先通过相关检查再提交。

- 三入口真实构建、CLI 帮助与明确未实现的非零退出、打包 plan 和边界参数检查。
- 被删除文件的引用审计，保留新版 Server/desktop/Web 的相关回归及全仓类型/格式检查。
- 涉及依赖删除时同步锁文件；检查 YAML 无重复键、冻结安装及依赖引用闭包。
- 在无旧 dist 的隔离输出/干净构建中核对产物，避免残留旧入口造成假通过。
- 本批不冒称 Linux/macOS 安装包、完整 Dashboard 或远端安装功能已验收。

## 进展

方案已记录，待结构整理和清理。完成后提交下一轮需要讨论的细节清单。
