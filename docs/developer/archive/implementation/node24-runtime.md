# Node 24 runtime migration

2026-11-19：用户要求将项目整体切换到 Node 24。开发、测试、外部 Server、Dashboard、
SEA 和 macOS source-preflight CI 统一使用 Node 24；`.node-version` 固定 24.22.3，
root `engines.node` 限定 24.x。原有 Node 22 验收记录和原始许可证保留为历史证据。

## Dependencies and Electron

`better-sqlite3` 精确升级到 12.0.0；这是其官方发布说明中首次将 Node 24 纳入构建矩阵的版本：
[upstream v12.0.0](https://github.com/WiseLibs/better-sqlite3/releases/tag/v12.0.0)。
没有引入 13.x 的 N-API 加载路径变更。两处 `@types/node` 均为 24.19.2。
锁文件通过重复键检查和离线 frozen install；其他 resolved package 版本未升级，
Node 类型更新引起的 peer snapshot 变体由 pnpm 11.3.0 生成。

本机 Node 24.22.3 / ABI 137 已完成原生 SQLite 重建。当前 registry/prebuild 下载没有
取得可用预编译文件，因此通过 node-gyp、Python 和 C/C++ 编译器构建；内存 SQL 通过。
正式 Linux SEA 的 SQLite 则在离线 `rust:bookworm` 编译容器中，使用同一官方 Node 24
和已验证 Node headers 重新构建；通过原有 Debian 12 ELF/ABI 门禁后才用于打包。
不要在高版本发行版重建原生模块后绕过 glibc/GLIBCXX 检查。

Electron 依旧使用原有 45.2.3 发布资源，不更改其 ABI、不把 SQLite 编译为 Electron 模块。
[Electron 45](https://www.electronjs.org/blog/electron-45-0) 本身已经使用 Node 24；
本机系统 Electron 44.11.2 实测内置 Node 24.22.2 / Electron ABI 149。
所有 Node bundle 的 esbuild target 已统一为 `node24`；独立 Server 使用系统 Node ABI 137。
Desktop 的 Node test-runner 脚本继续独立执行，Vitest 显式只扫描 `src`。

## Reviewed official SEA base

使用 [Node 官方 24.22.3 归档](https://nodejs.org/dist/v24.22.3/)和该目录的
`SHASUMS256.txt`，没有把 `/usr/bin/node` 作为官方 SEA 输入。当前精确审计记录在
[scripts/sea/reviewed-bases.json](../../../../scripts/sea/reviewed-bases.json)：

- Archive SHA256: `4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb`
- Executable SHA256: `a7ec1b37e6ff9d187e4198c5b6df9a4eb1c74dd31804fb3bac55cc4ceca1ac01`
- Original LICENSE SHA256: `5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace`
- Node version `v24.22.3`, modules ABI `137`；原有 glibc 2.36 / GLIBCXX 3.4.30 / CXXABI 1.3.13 上限不变。

保留执行前固定哈希、私有副本、原生 SQL 实测、ELF 检查、原始 notices、生产 UI provenance、
输出不覆盖和 manifest 最后发布流程。技术原型也要求 Node 24 / ABI 137；正式包额外严格匹配
官方精确版本及 executable SHA256。macOS CI 固定同版本与 ABI，实际 macOS/DMG 未在本轮运行。

## Validation evidence

- 全仓 typecheck、format 通过；Web 294、Storage 27、Server 401、Dashboard 33、SSH 10、
  Desktop 213 和开发 preflight 1 项通过。
  Desktop 既有 ledger 并发/文件身份竞态在首次运行出现；独立和完整串行重跑通过，未放宽门禁。
- SEA 完整 38 项通过，包含真实正式 Server/Dashboard 构建、长目录、私有输入不泄漏、原始 notices、
  no-clobber 与 UI provenance；CI contract 及 Desktop packaging 辅助测试通过。
- 系统 `/usr/bin/node` 实际通过 Desktop `RuntimeHost` 启动构建后的真实 Server；ready 后严格停止，
  child exitCode=0、原 PID 不存在，使用独立临时目录，没有读取已有应用数据库。
- `CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm desktop:dev` 使用独立
  `CWB_DESKTOP_DATA_DIR`、默认系统 Node，实际显示完整工作台并正常连接本机 Server；
  通过工作台“退出”和原生确认对话框退出，开发进程返回 0。没有停止用户原有进程。
- 正式 Linux x64 Server 和 Dashboard 在全新临时目录打包。干净 Debian 12 容器中以非 root、
  离线网络、只读 rootfs 运行，仅 `/tmp` 可写且允许原生动态加载。Server SQLite/health ready，
  Dashboard 登录/session 和全部入口 HTML/JS/CSS HTTP 200；退出 Dashboard 后 primary 仍 ready；
  按原 instanceId 显式 stop 后 status=stopped。容器没有源码、项目 node_modules 或引擎登录。
- 本轮 Server binary SHA256：`bb01643fbef73e274ef48bc6fafd203b924d88916b03ac803320db489c113dde`。
  Dashboard binary SHA256：`db494a34fe225b1959c138fdb394fd34a80047ce05ce2fdd878e5789d6fce2fb`。
  Electron 内嵌 Server 的 reviewed binary/manifest/notices hashes 已更新到该实测包。
  本轮不重新发布 AppImage，也不宣称 macOS 实包或真实引擎账号验收。

## Development commands

```sh
# Use Node 24 (the reviewed exact version is in .node-version).
pnpm install --frozen-lockfile
pnpm rebuild better-sqlite3
CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm desktop:dev
```

无需再把 `CWB_NODE_EXECUTABLE` 指向 Node 22。显式覆盖时仍须使用 Node 24 的绝对路径，
并与当前原生模块 ABI 兼容。开发启动只探测内存 SQLite，不自动重建模块或修改应用数据。
