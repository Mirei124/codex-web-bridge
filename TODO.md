# 栖台 Qitai 需求总清单

[协作协议](docs/developer/collaboration.md) · [历史核对与决定变更](docs/developer/requirements/README.md) · [源码和测试](docs/developer/source-map.md)

主 Agent 维护总表，详细条件与证据在对应工单。待核对项不计为已确认缺陷。2026-12-25 清点新增 R18–R38。各阶段内按下面的顺序逐单执行。遇到待决策、延期或外部阻塞，记录当前缺口，继续不依赖该决定的下一项。

1. 稳定性。R16 本机回执 → R17 远端打开 → R18 刷新请求量。
2. 前端收尾。R19–R23。UI24、UI25 已由用户确认关闭。UI26–UI38 从本地标签 `v1.0.0.alpha2`（`5f08dc32`）起逐单处理。
3. 接口与 Agent 行为。R24–R25 先核对快照和工具合同。2026-12-25 确认的 R40–R43 依次处理历史读取、计划拆分、工具校验与减号输入，然后再做 R26–R27 的提示词和记忆。R28–R32 继续延期。
4. 验收与交付。R05 在 Mac 上补证，先处理 R44 停止确认，R33–R36 处理手册与发布资料，R38 验收候选包，R37 根据真实证据同步项目记录。R34 等待下载地址，不阻塞本地验收。

前端重构按[迁移计划 UI01–UI23](docs/developer/requirements/frontend-migration.md)逐单推进。[逐文件清单](docs/developer/requirements/frontend-inventory.md)用于核对遗漏。迁移后的[微调候选](docs/developer/requirements/frontend-polish.md)单独列出。

| 工单                                                                  | 状态   | 结果或下一步                                   |
| --------------------------------------------------------------------- | ------ | ---------------------------------------------- |
| [R01 轨迹时间轴](docs/developer/requirements/R01.md)                  | 已关闭 | Linux 主服务和 Worker 独立复核通过             |
| [R02 远端 Agent 管理](docs/developer/requirements/R02.md)             | 已关闭 | 主服务与两台 Worker 验证通过                   |
| [R03 返回导航](docs/developer/requirements/R03.md)                    | 已关闭 | 已验逐层返回、草稿和宽窄布局                   |
| [R04 全局搜索](docs/developer/requirements/R04.md)                    | 已关闭 | 重开后已修正，全量 Web 696 项通过              |
| [R05 Mac 补证](docs/developer/requirements/R05.md)                    | 已关闭 | 实体操作、重启及两类真人横幅点击通过           |
| [R06 快照范围](docs/developer/requirements/R06.md)                    | 已关闭 | 调整前的快照调查，后续变更见 R24               |
| [R07 设备名称逐字折行](docs/developer/requirements/R07.md)            | 已关闭 | 已验同地址不同端口和窄窗                       |
| [R08 自动分栏恢复](docs/developer/requirements/R08.md)                | 已关闭 | 重新查询当前标签，真实宽度恢复通过             |
| [R09 首发目录与 Agent](docs/developer/requirements/R09.md)            | 已关闭 | 真实首发、目录授权和居中复验通过               |
| [R10 左侧导航](docs/developer/requirements/R10.md)                    | 已关闭 | 主端与 Worker 分组导航、排序及筛选通过         |
| [R11 新会话与导航样式](docs/developer/requirements/R11.md)            | 已关闭 | 首发居中、日志和三视图通过 Linux 验收          |
| [R12 轨迹和输入浮层](docs/developer/requirements/R12.md)              | 已关闭 | 已验轨迹定位、就地浮层和引用发送               |
| [R13 界面设计规范](docs/developer/requirements/R13.md)                | 已关闭 | 规范及提交前增量检查通过独立复核               |
| [R14 组件与主题来源](docs/developer/requirements/R14.md)              | 已关闭 | 选型与原始色表已核实                           |
| [R15 全仓前端重构规划](docs/developer/requirements/R15.md)            | 已关闭 | 已核对逐文件清单，按迁移计划推进               |
| [R16 本机服务回执并发读取](docs/developer/requirements/R16.md)        | 已关闭 | 回执并发读写与活动状态已独立复验               |
| [R17 远端工作区打开](docs/developer/requirements/R17.md)              | 已关闭 | 同一设备等待读取与重连隔离已复验               |
| [R18 Worker 刷新请求量](docs/developer/requirements/R18.md)           | 已关闭 | 完整列表刷新两次请求，已验解绑与重绑           |
| [R19 远端知识库删除回执提示](docs/developer/requirements/R19.md)      | 已关闭 | 双端 11 组通过，保留主动读取和权限错误         |
| [R20 Agent 分类混合输入焦点](docs/developer/requirements/R20.md)      | 已关闭 | 双端 64 项焦点断言通过，保留草稿               |
| [R21 分屏阅读测试稳定性](docs/developer/requirements/R21.md)          | 已关闭 | 默认超时 Web 全量连续两次 842 项通过           |
| [R22 超窄窗口支持边界](docs/developer/requirements/R22.md)            | 已关闭 | 实测 360 无横滚，320 需要右滚 40 像素          |
| [R23 主题原色可读性](docs/developer/requirements/R23.md)              | 已关闭 | 双端明暗主题已测，保留原色并注明可读性限制     |
| [R24 工作台快照中的提示原文](docs/developer/requirements/R24.md)      | 已关闭 | 普通响应省略提示，原文保留在服务端及按需轨迹   |
| [R25 Agent 工具 Schema 复核](docs/developer/requirements/R25.md)      | 已关闭 | 30 个工具已盘点，校验变更另见 R40–R43          |
| [R26 Agent 提示词精调](docs/developer/requirements/R26.md)            | 已关闭 | 8 类合成场景通过真实模型对照，保留自主扩大检索 |
| [R27 记忆整理与上下文策略](docs/developer/requirements/R27.md)        | 已关闭 | 主动整理可选，支持逐条撤销，保留模型误记限制   |
| [R28 群聊子话题](docs/developer/requirements/R28.md)                  | 延期   | 待用户恢复范围后再设计                         |
| [R29 原生 TUI](docs/developer/requirements/R29.md)                    | 延期   | 待用户恢复范围后再设计                         |
| [R30 整机控制](docs/developer/requirements/R30.md)                    | 延期   | 待用户恢复范围后再设计                         |
| [R31 第三方插件](docs/developer/requirements/R31.md)                  | 延期   | 待用户恢复范围后再设计                         |
| [R32 整套 Agent 分享](docs/developer/requirements/R32.md)             | 延期   | 待用户恢复范围后再设计                         |
| [R33 用户文档截图](docs/developer/requirements/R33.md)                | 已关闭 | 三张真实桌面截图已脱敏复核                     |
| [R34 公开下载入口](docs/developer/requirements/R34.md)                | 待决策 | 等待发布地址及可公开产物                       |
| [R35 日志位置与故障反馈](docs/developer/requirements/R35.md)          | 已关闭 | 已区分桌面、独立前台和后台服务输出             |
| [R36 未发布变更记录](docs/developer/requirements/R36.md)              | 已关闭 | 已补齐 alpha1 后的 Unreleased                  |
| [R37 Hypha 验收记录同步](docs/developer/requirements/R37.md)          | 已关闭 | 正式记录已读回，桌面完整人工验收保持未勾选     |
| [R38 双平台候选包验收](docs/developer/requirements/R38.md)            | 已关闭 | 双端六包运行、退出及校验通过，仅本地候选       |
| [R39 主服务知识库未确认提示](docs/developer/requirements/R39.md)      | 已关闭 | 独立复核 14 组，Web 全套 848 项通过            |
| [R40 知识库历史按标识核对](docs/developer/requirements/R40.md)        | 已关闭 | 固定范围、重名与历史身份独立验证 196 项通过    |
| [R41 拆分计划新建和编辑工具](docs/developer/requirements/R41.md)      | 已关闭 | 兼容原入口，真实模型正确选择新建与编辑         |
| [R42 统一工具声明和运行时校验](docs/developer/requirements/R42.md)    | 已关闭 | 校验与回执复验 206 项，Server 544 项通过       |
| [R43 浏览器安全填写带减号的文本](docs/developer/requirements/R43.md)  | 已关闭 | Linux 真实表单 12 项，回环 MCP 80 项通过       |
| [R44 Mac 原生引擎停止确认](docs/developer/requirements/R44.md)        | 已关闭 | 双端确认进程退出及真实模型自动命名             |
| [R45 本机停止测试时序](docs/developer/requirements/R45.md)            | 已关闭 | 复现延迟并以执行信号同步，桌面全套与预检通过   |
| [R46 历史配置凭据保留范围](docs/developer/requirements/R46.md)        | 已关闭 | 按依赖清理与脱敏预览通过 12 组独立复核         |
| [R47 应用重启后的会话布局](docs/developer/requirements/R47.md)        | 已关闭 | Mac 两窗重启、Linux 分栏和服务隔离通过         |
| [R48 独立窗恢复后的标题](docs/developer/requirements/R48.md)          | 已关闭 | 独立窗标题随选中标签更新，Linux 和 Mac 已验    |
| [R49 独立窗恢复后的工作区入口](docs/developer/requirements/R49.md)    | 已关闭 | 两平台恢复后四项工具入口可用                   |
| [R50 栖台 Qitai 品牌和安装包图标](docs/developer/requirements/R50.md) | 已关闭 | 双平台安装包、窗口和 Dashboard 图标已核对      |
| [R51 群图片投递回执测试时序](docs/developer/requirements/R51.md)      | 已关闭 | 延迟解锁复现，等待可用后核对，Web 全套通过     |
| [R52 工作区递归测试](docs/developer/requirements/R52.md)              | 已关闭 | 原命令通过 2108 项，原条件跳过 12 项           |
| [UI01 对话主题试点](docs/developer/requirements/UI01.md)              | 已关闭 | 双端复核通过，用户确认提升为全局默认           |
| [UI09A 全局配色](docs/developer/requirements/UI09A.md)                | 已关闭 | 双端配色已复核，组件迁移从 UI02 继续           |
| [UI02 消息输入框](docs/developer/requirements/UI02.md)                | 已关闭 | Linux 双端复核通过，用户确认继续               |
| [UI03 发送和工具按钮](docs/developer/requirements/UI03.md)            | 已关闭 | 丢弃草稿已移到标题菜单，双端已复核             |
| [UI04 输入浮层与附件](docs/developer/requirements/UI04.md)            | 已关闭 | 单行候选、附件与跨窗提示已复核                 |
| [UI05 消息阅读与操作](docs/developer/requirements/UI05.md)            | 已关闭 | 双端已复核，用户确认继续                       |
| [UI06 审批与待处理](docs/developer/requirements/UI06.md)              | 已关闭 | 双端已复核，用户确认继续                       |
| [UI07 调用轨迹](docs/developer/requirements/UI07.md)                  | 已关闭 | 双端已复核，用户确认继续                       |
| [UI08 会话入口与头部](docs/developer/requirements/UI08.md)            | 已关闭 | 会话入口与头部已确认为对话样板                 |
| [UI10A 会话左侧导航](docs/developer/requirements/UI10A.md)            | 已关闭 | 用户确认三视图、列表与筛选视觉                 |
| [UI08B 首发与模型设置](docs/developer/requirements/UI08B.md)          | 已关闭 | 已确认首发网格和模型设置                       |
| [UI08C 首发与侧栏修正](docs/developer/requirements/UI08C.md)          | 已关闭 | 已确认切换、组合按钮和筛选布局                 |
| [UI08D 头像选择](docs/developer/requirements/UI08D.md)                | 已关闭 | 已确认首字、动物候选和头像预览                 |
| [UI09B 公共容器与标题](docs/developer/requirements/UI09B.md)          | 已关闭 | 公共标题和管理容器已通过双端复核               |
| [UI09C 公共表单控件](docs/developer/requirements/UI09C.md)            | 已关闭 | 即时用开关、提交用复选框，已复核               |
| [UI09D 状态与来源](docs/developer/requirements/UI09D.md)              | 已关闭 | 已修复设备搜索重复提示并通过双端复验           |
| [UI09E 内嵌详情](docs/developer/requirements/UI09E.md)                | 已关闭 | 双端明暗、内嵌详情与长名称已复核               |
| [UI10 导航与搜索](docs/developer/requirements/UI10.md)                | 已关闭 | 功能栏、检索和独立窗口回焦已复核               |
| [UI11 标签与工作区](docs/developer/requirements/UI11.md)              | 已关闭 | 分栏恢复、独立窗口与慢速双击已复核             |
| [UI12 项目](docs/developer/requirements/UI12.md)                      | 已关闭 | 项目表单、会话归属和读取失败已复核             |
| [UI13 Agent](docs/developer/requirements/UI13.md)                     | 已关闭 | 新建、资料草稿、跨设备隔离与菜单回焦已复核     |
| [UI14 引擎配置](docs/developer/requirements/UI14.md)                  | 已关闭 | 两级导航、原生导入和同级按钮已复核             |
| [UI15 资源库](docs/developer/requirements/UI15.md)                    | 已关闭 | 导航、详情、草稿和辅助操作已独立复核           |
| [UI16 知识库](docs/developer/requirements/UI16.md)                    | 已关闭 | 含 UI16A 等宽编辑与共享排版，双端复核通过      |
| [UI17 群聊](docs/developer/requirements/UI17.md)                      | 已关闭 | 双端已复核，含回合进度、跨群焦点和阅读位置     |
| [UI18 计划任务](docs/developer/requirements/UI18.md)                  | 已关闭 | 双端已复核，含七列表格、长详情与运行确认       |
| [UI19 设备管理](docs/developer/requirements/UI19.md)                  | 已关闭 | 双端已复核，含设备连接、历史与远端工作区       |
| [UI20 浏览器](docs/developer/requirements/UI20.md)                    | 已关闭 | 双端已复核，含遮挡、接管和归还目标             |
| [UI21 设置和本机服务](docs/developer/requirements/UI21.md)            | 已关闭 | 双端已复核，含服务切换及回执核对               |
| [UI22 客户端入口](docs/developer/requirements/UI22.md)                | 已关闭 | 登录、启动与读写失败提示已复核                 |
| [UI23 全仓复验](docs/developer/requirements/UI23.md)                  | 已关闭 | 全量设计检查及 Linux 双端 47 组复核通过        |
| [UI24 工作台外框与焦点](docs/developer/requirements/UI24.md)          | 已关闭 | Linux 双端 13 组实测通过，用户确认             |
| [UI25 页面导航与标签](docs/developer/requirements/UI25.md)            | 已关闭 | Linux 双端六项复核及完整回归通过，用户确认     |
| [UI26 资源库分类切换](docs/developer/requirements/UI26.md)            | 已关闭 | 主服务和 Worker 双端 7 组复核通过              |
| [UI27 引擎配置切换与导入预览](docs/developer/requirements/UI27.md)    | 已关闭 | 配置分类与导入预览双端 14 组复核通过           |
| [UI28 新建配置密钥显隐](docs/developer/requirements/UI28.md)          | 已关闭 | 新建密钥显隐和丢回执遮蔽，15 组复核通过        |
| [UI29 测试模型确认框](docs/developer/requirements/UI29.md)            | 已关闭 | 确认框双端复核通过，Web 全量 859 项通过        |
| [UI30 移除新建 Agent 的更多设置](docs/developer/requirements/UI30.md) | 已关闭 | 双端创建和详情 12 组复核通过，保留回执核对     |
| [UI31 群聊导航顺序](docs/developer/requirements/UI31.md)              | 已关闭 | 双端展开、图标与键盘顺序一致，返回保留草稿     |
| [UI32 当前回合追加按钮](docs/developer/requirements/UI32.md)          | 已关闭 | 弯箭头只追加至原回合，短窗焦点和全量回归通过   |
| [UI33 配置保存通知](docs/developer/requirements/UI33.md)              | 已关闭 | 配置保存右上角通知，双端与 UI35 联验通过       |
| [UI34 Agent 分类、归档与署名](docs/developer/requirements/UI34.md)    | 已关闭 | 分类按内容占宽，警告与「关于」署名双端通过     |
| [UI35 Agent 基本设置保存与刷新](docs/developer/requirements/UI35.md)  | 已关闭 | 合并保存、连接核对和 Worker 回执复验通过       |
| [UI36 Agent 工具列表与保存](docs/developer/requirements/UI36.md)      | 已关闭 | 双端工具开关、显式保存与刷新核对通过           |
| [UI37 Agent 工具默认启用](docs/developer/requirements/UI37.md)        | 已关闭 | 创建默认启用、例外和真实 Codex 工具加载通过    |
| [UI38 清理调整布局入口](docs/developer/requirements/UI38.md)          | 已关闭 | 原生网页直接拖动、取消、键盘与重启复验通过     |

## 2026-12-28 群聊重设计

按[群聊与共用聊天界面设计](docs/developer/requirements/group-redesign.md)实施。UI39 为隔离样板，用户看样后指定调整消息悬停位置和执行区层次。UI40 真实群列表与 UI48 群详情已验收。UI51 已验收偏好同步、重连、静音和归档。UI41 已接入单行群头及公开消息关键词搜索。UI42 已接入群消息气泡、连续发言归组和阅读位置恢复。UI43 已接入悬浮操作、复制、引用跳转和消息详情。UI44 已接入行内提及、工作目录路径与私有知识引用。UI45 已接入群聊动态执行栏。UI46 已接入投递摘要与执行详情。UI47 已接入成员名片、行内提及和独立私聊。UI49 已接入两步建群。UI50 已接入群消息筛选、高亮与精确定位。UI52 已验收真人和群助理全员提及。UI53 已将单聊和首发接入共用编辑器，单聊动态栏已显示本轮执行时长。UI54 已清理旧控件并完成跨端回归。UI55 已接入群资料预览及原件按需取回，知识文档现取最新版。UI56 已支持新会话首发时引用执行设备工作目录中的文件和目录。

| 工单                                                                   | 状态   | 结果或下一步                                |
| ---------------------------------------------------------------------- | ------ | ------------------------------------------- |
| [UI39 群聊交互样板与共用输入底座](docs/developer/requirements/UI39.md) | 已关闭 | 仅样板，已按看样意见调整两处                |
| [UI40 群列表和空状态](docs/developer/requirements/UI40.md)             | 已关闭 | 真实列表、空群、自定义头像双端通过          |
| [UI41 单行群头与详情布局](docs/developer/requirements/UI41.md)         | 已关闭 | 单行群头、正文搜索、详情返回双端通过        |
| [UI42 群消息气泡和阅读位置](docs/developer/requirements/UI42.md)       | 已关闭 | 气泡、归组、折叠与阅读位置双端通过          |
| [UI43 消息操作、引用与回复](docs/developer/requirements/UI43.md)       | 已关闭 | 消息悬浮操作、引用、回复与详情双端通过      |
| [UI44 行内提及与群输入](docs/developer/requirements/UI44.md)           | 已关闭 | 行内提及、工作目录和知识私有投递双端通过    |
| [UI45 动态执行栏](docs/developer/requirements/UI45.md)                 | 已关闭 | 成员运行动态、原任务控制和核对双端通过      |
| [UI46 投递反馈和执行详情](docs/developer/requirements/UI46.md)         | 已关闭 | 摘要、成员详情、待办与原任务定位双端通过    |
| [UI47 成员名片和私聊](docs/developer/requirements/UI47.md)             | 已关闭 | 名片、提及定位、主服务与远端私聊双端通过    |
| [UI48 成员、协作与设置](docs/developer/requirements/UI48.md)           | 已关闭 | 三标签、成员详情、资料与冲突处理双端通过    |
| [UI49 两步建群](docs/developer/requirements/UI49.md)                   | 已关闭 | 双端跨设备建群、目录选择与失败重试通过      |
| [UI50 群内消息搜索](docs/developer/requirements/UI50.md)               | 已关闭 | 双端已验公开消息筛选、命中定位与重读        |
| [UI51 群列表偏好与跨端同步](docs/developer/requirements/UI51.md)       | 已关闭 | 双端已验重连、归档及本机与远端免打扰        |
| [UI52 群内全员提及](docs/developer/requirements/UI52.md)               | 已关闭 | 双端及远端通过，已验权限和重复投递          |
| [UI53 单聊复用新输入和动态栏](docs/developer/requirements/UI53.md)     | 已关闭 | 单聊共用输入与计时栏，Linux 双端复验通过    |
| [UI54 旧界面清理与跨端回归](docs/developer/requirements/UI54.md)       | 已关闭 | 旧输入控件已清理，Linux 双端 9 组通过       |
| [UI55 群聊资料与跨设备取回](docs/developer/requirements/UI55.md)       | 已关闭 | 双端上传、最新知识和双向 100 MiB 取回已验收 |
| [UI56 新会话首发路径引用](docs/developer/requirements/UI56.md)         | 已关闭 | 首发路径、混发和远端拒绝后重试已验收        |

## 2026-12-29 原生会话

按[已确认设计](docs/developer/requirements/native-sessions.md)推进。先验证真实 CLI 和原生协议能否双向恢复。技术验证单不代表应用已提供相应入口。

| 工单                                                                        | 状态   | 结果或下一步                                               |
| --------------------------------------------------------------------------- | ------ | ---------------------------------------------------------- |
| [NS01 Codex 双向恢复验证](docs/developer/requirements/NS01.md)              | 已关闭 | 独立进程三轮通过，后台持锁只读                             |
| [NS02 Claude 双向恢复验证](docs/developer/requirements/NS02.md)             | 已关闭 | 真实终端三轮通过，临时权限不跨进程                         |
| [NS03 关联模型与运行时隔离](docs/developer/requirements/NS03.md)            | 已关闭 | 主服务和 Worker 独立关联，旧库重启及重放通过               |
| [NS04 原生历史发现与读取](docs/developer/requirements/NS04.md)              | 已关闭 | 独立进程持锁可读，按十轮分页与显式关联通过                 |
| [NS05 持久化缓存与同步](docs/developer/requirements/NS05.md)                | 已关闭 | 缓存、同步及释放已验收，连续改名已由 NS17 补验             |
| [NS06 Codex 原生执行](docs/developer/requirements/NS06.md)                  | 已关闭 | 独立进程四轮同 ID 通过，项目索引另见 NS18                  |
| [NS07 Claude 原生执行](docs/developer/requirements/NS07.md)                 | 已关闭 | 四轮同 ID、原生权限与错误回显隔离通过                      |
| [NS08 占用检测与执行控制](docs/developer/requirements/NS08.md)              | 已关闭 | 重启和外部新增问答暂停，Mac 占用见 NS19                    |
| [NS09 模型、配置与权限](docs/developer/requirements/NS09.md)                | 已关闭 | 原生模型、权限与来源变化暂停已验收，交互见 NS10            |
| [NS10 斜杠命令](docs/developer/requirements/NS10.md)                        | 已关闭 | 双端命令、同名 Skill 与独立窗口临时权限已复核              |
| [NS11 Worker 与客户端协议](docs/developer/requirements/NS11.md)             | 已关闭 | 双端协议、断线只读、目录恢复和回执核对通过                 |
| [NS12 导入与历史预览](docs/developer/requirements/NS12.md)                  | 已关闭 | 双端支持手动导入、项目匹配和只读打开，续聊见 NS14          |
| [NS13 新建、导航和项目关联](docs/developer/requirements/NS13.md)            | 已关闭 | 双端首发、三视图导航及项目移动已验收，续聊见 NS14          |
| [NS14 会话界面、工作区与轨迹](docs/developer/requirements/NS14.md)          | 已关闭 | 续聊、附件、工作区、独立窗与按轮轨迹已验收                 |
| [NS15 改名、归档、解除关联与恢复命令](docs/developer/requirements/NS15.md)  | 已关闭 | 原生改名、归档、解除与终端恢复已验收，断线只读核对通过     |
| [NS16 跨端集成验收](docs/developer/requirements/NS16.md)                    | 已关闭 | 八组四轮往返、原生隔离、重启回执与 Claude 真实模型通过     |
| [NS17 原生历史自动刷新边界](docs/developer/requirements/NS17.md)            | 已关闭 | 双端连续改名与原件恢复通过，导航目录另见 NS24              |
| [NS18 Codex 项目自定义索引](docs/developer/requirements/NS18.md)            | 已关闭 | 可信项目索引、旧关联、四轮往返和换源拒写已核实             |
| [NS19 macOS Claude 外部占用验证](docs/developer/requirements/NS19.md)       | 延期   | 用户暂缓 Mac 验收，保留占用不确定提示及验证条件            |
| [NS20 Claude 并发写入后的历史分支](docs/developer/requirements/NS20.md)     | 已关闭 | 并发分支使旧确认失效，双端可核对，继续时由 Claude 选择分支 |
| [NS21 损坏的图片与原生执行](docs/developer/requirements/NS21.md)            | 已关闭 | 截断及关键块 CRC 损坏时整条拒绝并保留草稿，压缩流另见 NS25 |
| [NS22 原生会话标签的布局恢复](docs/developer/requirements/NS22.md)          | 已关闭 | 同库重启恢复标签，离线保留位置，重连核对设备与原关联       |
| [NS23 原生历史图片回看](docs/developer/requirements/NS23.md)                | 已关闭 | 已关联对话和轨迹可按需回看内嵌图片，路径和外链仍占位       |
| [NS24 原生会话导航名称同步](docs/developer/requirements/NS24.md)            | 已关闭 | 已核实的改名同步到列表和快搜，断连与手动恢复通过           |
| [NS25 PNG 内部压缩流损坏](docs/developer/requirements/NS25.md)              | 已取消 | 用户取消内部压缩流检测，保留 NS21 的外层校验               |
| [NS26 Claude 大记录的导入搜索](docs/developer/requirements/NS26.md)         | 已关闭 | 仅关键词查询时补读缺失首句，两端实窗、分页及读取上限通过   |
| [NS27 Claude 记录缺少可核实的工作目录](docs/developer/requirements/NS27.md) | 已关闭 | 补查缺失目录，双端三轮往返及跨目录冲突拦截通过             |
| [NS28 原生会话融入会话工作台](docs/developer/requirements/NS28.md)          | 已关闭 | 双端四项导航、导入预览、轨迹与设置通过，已验窄窗和离线     |

## 旧清单原文（历史勾选，不作为当前验收）

当前模块和验证入口见[源码路由表](docs/developer/source-map.md)，协作分工见[开发者入口](docs/developer/README.md)。下列各批的负责人和验收状态保留在[当时的进度记录](docs/developer/archive/implementation/2026-11-24-progress-and-collaboration.md)。

- [x] 群协作 G1–G5 已完成成员生命周期、上下文、投递、汇总与群内交互。[分项验收](docs/developer/archive/implementation/2026-11-24-progress-and-collaboration.md)

当时的开发范围、顺序与验收见[历史实施清单](docs/developer/archive/implementation/2026-11-24-workbench-delivery.md)；同期[产品规格](docs/developer/archive/product/2026-11-24-confirmed-workbench.md)保留供追溯。

- [x] 首次发送后固定会话工作目录，换目录时新建独立草稿。[主端与 Worker 验收](docs/developer/archive/implementation/2026-12-05-fixed-conversation-directory.md)

### 26-11-22 用户手册与实现

- [x] 浏览器版支持同机、同用户双终端零参数启动，对应[启动与连接](docs/user/features/connect.md)。
  - Server：直接运行 `./cwb-server` 即启动独立 primary。默认数据目录为 `~/.local/share/cwb-server`；首次生成私有 token 和默认连接描述文件，重启复用数据与凭据。服务就绪后打印可用地址。
  - Dashboard：直接运行 `./cwb-dashboard` 等效于默认启动。读取同一用户的默认连接文件，校验所有者、权限和目标服务后连接，打印可打开的地址与本次临时口令。Server 未启动时给出启动提示，退出网关时保留 Server。
  - 保留现有显式启动命令和参数覆盖能力。默认连接使用实际回环地址；网络访问仍需显式 public origin。端口被占用时提示冲突端口及覆盖参数。
  - 验收：用发布二进制和全新用户数据目录复跑手册两条命令，登录工作台；重启后数据保留、登录口令轮换。验证显式连接其他 Server、Server 未启动及端口占用。Linux x64 发布包已通过。[验收记录](docs/developer/archive/implementation/zero-argument-startup.md)

### 26-11-16 已实现的产品功能

以下勾选记录功能实现。当前界面接入见[工作台接入记录](docs/developer/archive/implementation/2026-12-17-workbench-integration.md)。早期迁移见 [Semi 主清单](docs/developer/archive/implementation/semi-refactor-master-todo.md)，实现入口见[功能审计](docs/developer/archive/implementation/semi-refactor-audit.md)。

- [x] 1. 初始化导入时填入执行设备的原生配置默认来源路径，后续由应用管理引擎配置。
- [x] 2. 首启提示导入 Codex/Claude 配置，可设置默认 Agent 供新会话使用。
- [x] 3. 新会话直接输入，使用默认目录，首轮回复后总结会话名，保留人工改名。
- [x] 4. 消息支持复制、引用。轨迹按消息摘要展开，可查看公开推理、工具调用和执行档位。
- [x] 5. Server 首次发现并登记原生 MCP，资源库展示发现结果。
- [x] 6. 远端登记时探测程序路径，缺少时可手填；经用户确认可向受支持的 Linux 远端上传并安装 Server。
- [x] 7. 同机 Electron 浏览器支持新标签、手动浏览及交还 Agent。
- [x] 8. 持续读取原目录中的 Skill，支持从 Codex/Claude 配置导入 MCP。
- [x] 9. 资源库支持管理各 Agent 的启动提示词。
- [x] 10. Desktop 支持本机 Server 管理以及远端安装、启停与状态核对。

### 26-11-21 已验收的界面调整

编号对应 Semi 主清单的 U1–U6。

- [x] U1 原生导入页面默认填入来源路径，输入框提供 placeholder，移除独立建议文件按钮和说明。
- [x] U2 拖动最左功能栏切换图标或图标加文字，保留键盘操作。会话入口恢复工作台，其他功能页独占内容区。
- [x] U3 工作台支持可调宽度、统一标签集合、单栏和左右分屏，可展示会话、文件、Git、历史和活动。
- [x] U4 新会话直接输入，上方可切换目录。首次发送前可选 Agent/引擎，已有会话只调整支持的模型与推理等级。消息动作位于正文下方，轨迹摘要可展开查看参数、结果、模型、等级与时间。
- [x] U5 新建项目只需选择工作目录，默认取目录名，可人工改名。
- [x] U6 会话列表默认展示全部可访问会话，顶部支持筛选；项目列表支持筛选和分组。
