# 参考仓库

三个完整 Git 克隆保存在此目录，仅用于调研；不进入主仓库版本管理，不纳入工作区构建。来源与调研版本见 [sources.lock.json](sources.lock.json)。本次未安装参考项目依赖，也未运行其脚本。

| 目录   | 来源                                | 主要参考方向                             |
| ------ | ----------------------------------- | ---------------------------------------- |
| gugu   | https://github.com/OpenDCAI/gugu    | 工作台、项目、助理、多 Agent、资源与设备 |
| botmux | https://github.com/deepcoldy/botmux | CLI 桥接、飞书渠道、常驻会话与流式反馈   |
| herdr  | https://github.com/herdrdev/herdr   | 多机终端、状态感知、布局与会话恢复       |

在其他机器复原快照：先分别 `git clone` 上表 URL 到对应目录，再按锁文件对各仓库执行 `git checkout <commit>`。更新上游前先保留旧锁文件，避免需求证据漂移。

GuGu 的 LICENSE 是带附加条件的 Apache 2.0 文本，包含多租户和前端标识条件；botmux 为 MIT，herdr 为 Apache 2.0。此处记录克隆文件中的许可声明，不构成复用授权判断。产品行为参考、代码复制、资源使用应分别追踪；实际复用前核对对应文件许可及依赖许可。
