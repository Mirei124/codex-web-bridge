# 参考仓库

本目录的六个仓库仅用于调研。主仓库以 Git 子模块固定 tarobird 和 antumi 的版本，其余四个参考项目使用本地独立克隆。来源与调研版本见 [sources.lock.json](sources.lock.json)。本轮以本地源码和文档为依据，模块取舍见[设计说明](../docs/developer/product/2026-11-23-module-scope.md)。

| 目录   | 来源                                | 主要参考方向                             |
| ------ | ----------------------------------- | ---------------------------------------- |
| gugu   | https://github.com/OpenDCAI/gugu    | 工作台、项目、助理、多 Agent、资源与设备 |
| botmux | https://github.com/deepcoldy/botmux | CLI 桥接、飞书渠道、常驻会话与流式反馈   |
| herdr  | https://github.com/herdrdev/herdr   | 多机终端、状态感知、布局与会话恢复       |
| orca | https://github.com/stablyai/orca | 工作区、独立窗口与提醒状态 |
| tarobird | https://github.com/cloveric/tarobird | 执行事件、状态归属、审批卡片与统一调度 |
| antumi | https://github.com/flyhero/antumi | Agent 常驻会话、记忆与权限、定时任务及群聊协作 |

在其他机器上，从主仓库根目录运行 `git submodule update --init -- references/tarobird references/antumi` 取得锁定版本。其余四个仓库分别用 `git clone` 克隆到对应目录，再按锁文件执行 `git checkout <commit>`。更新上游前先保留旧锁文件，避免需求证据漂移。

GuGu 的 LICENSE 是带附加条件的 Apache 2.0 文本，包含多租户和前端标识条件；botmux 为 MIT，herdr 为 Apache 2.0。此处记录克隆文件中的许可声明，不构成复用授权判断。产品行为参考、代码复制、资源使用应分别追踪；实际复用前核对对应文件许可及依赖许可。
