# 执行设备全局知识库

每台执行设备的服务数据目录 `knowledge/` 是一份全局 Markdown 库。文档使用固定小写
UUIDv4 与 `<id>.md` 文件名，内容文件为权威，标题取首个 H1（没有则显示未命名文档）。
不随项目/Agent 工作目录搬动，不自动同步，不自动注入提示词或 Memory。

当前基础能力为列表、创建、读取、Markdown 编辑和字面关键词搜索；无删除、语义检索、
自动引用或引用关系勾选。来源路径只读展示，实际受控工具/Skill 引用待后续独立实现。

## 后端与桌面能力

| 路由                                                | 行为                                                  |
| --------------------------------------------------- | ----------------------------------------------------- |
| GET `/knowledge/documents?query=&offset=0&limit=50` | 按标题/正文不区分英文大小写的字面子串匹配，排序后分页 |
| GET `/knowledge/documents/:id`                      | 读取真实文件内容、hash、标题与来源路径                |
| POST `/knowledge/documents`                         | `{id,text}` 创建；同ID同内容只读返回，不同内容409     |
| POST `/knowledge/documents/:id`                     | `{expectedHash,text}` 单文件乐观冲突保存              |

列表返回 documents、diagnostics、total、matched、offset、limit、hasMore、query 和 root。
limit 为1–100，query最长200字符。坏文档单独诊断、不参与搜索，其他文档继续可用。
知识库根不可读/符号链接仅阻止知识库操作，不阻塞runtime启动与其他Agent。

DesktopBridge 仅提供 knowledgeList、knowledgeDocument、createKnowledgeDocument、
saveKnowledgeDocument 四个固定操作；不授予任意路径、HTTP、openPath或clipboard IPC。
所有API仍使用本地鉴权与Host/Origin限制。

## 文件安全与恢复

复用Agent配置已验证的有界UTF-8读取、symlink拒绝、SHA-256冲突检测和临时文件原子替换。
单篇上限1,000,000字节。创建通过同目录私有临时文件加不覆盖既存文件的原子链接实现。
不协作外部编辑器的check→rename极短竞态限制与Agent文件相同，不能声称跨进程hash CAS。

SQLite只记document ID、before/after hash与状态，不存另一份正文。恢复只核对：after为
applied，before为not_applied，第三种为conflict；绝不自动重放覆盖。普通文件失败隔离到
知识库文档，未知保存需重新读取核对；数据库持久化失败仍关闭服务的新写入/执行入口。

读取和搜索逐篇有界、文件间让出事件循环；当前无复杂索引，不做语义/词形扩展。搜索结果
是扫描期间各文件读取结果，不承诺外部并发改动时整个目录的一致快照。

## 后端验证

文件/Agent/知识库/服务45项、桌面18项测试通过，server/desktop构建及全仓类型检查通过。
涵盖创建不覆盖、坏UTF-8、旧Agent回归、字面中英搜索与分页、外改409、坏文件与根目录隔离、
保存意图故障与非重放恢复。该后端检查点先接通后端与受限桌面能力，页面另按下述检查点接入。

主Agent独立HTTP smoke全部通过：非法ID400，同UUID同内容幂等/异内容409；分页无重复，
中英字面大小写检索；外改stale409、读回后合并保存；坏symlink诊断且目标marker未泄露；
KB根symlink422但Agent文档仍可读；SIGTERM退出0后新进程同目录读回同hash/内容。
临时数据与owned服务已清理，没有执行模型请求。

## 真实知识库工作区

左侧“知识库”入口不依赖Agent存在，中间两栏显示当前执行设备的文档列表/搜索/诊断与浏览编辑。
来源路径只读可选中，不新增任意文件或clipboard权限。新文档先形成固定UUID草稿，显式创建后
才写文件；未保存草稿在同一工作区内切文档/离开页面后保留，不承诺应用退出后的草稿持久化。

保存保留提交后继续输入的新文字；外部修改后草稿/最新内容并列，比较前禁止覆盖。丢确认时
读取原ID核对，不自动创建新ID或重发保存。只读加载使用页面生命周期与每文档generation隔离，
后台A保存核对不能使B加载失效，迟到旧读取也不能覆盖新保存/新草稿。

复用既有安全Markdown组件进行基础预览，知识库禁用外链导航、原始HTML执行和外部资源加载；
标题偏移保留工作区语义层级。旧聊天Markdown默认行为不变。新页面使用现有shadcn组件与独立
workbench主题，搜索为显式表单，Markdown输入保留原生换行与IME行为。

完整Web70项与全部三入口构建通过，包含客户端竞态、固定创建ID、空Agent入口、真实桥接创建、
安全预览、字面检索与坏文件诊断，以及全部既有回归。

主Agent独立真实Electron验收通过：空Agent profile打开并创建中文文档；大小写/中文关键词命中；
raw script未执行、外链为0；草稿跨授权页返回保留；外部修改后保存409并列两版，显式保留草稿
合并后保存成功。浅色/深色axe复核均0违规、0待判断；一次滚动边缘裁切导致的对比度待判断在
整段可见后复核通过。Markdown无序列表符号已根据真实截图补回，未进入模型执行或自动引用范围。

最终CSS重载后浅深截图均人工检查通过、axe均0/0。原生确认退出后launcher退出0、
runtime.lock释放，临时profile/token已清理；实际知识文件仅1份且合并文本正确。
本次桌面验收全程没有Agent/模型执行。

最终构建截图：[浅色](../../../../assets/desktop-knowledge-light.png)、
[深色](../../../../assets/desktop-knowledge-dark.png)。

## SSH 设备入口

2026-11-13 已接通设备工作区的远端知识库，沿用本文归属和编辑规则。
固定代理、设备隔离、未知操作恢复及实际 Electron/SSH 验收见
[远端资源库与知识库](../../implementation/remote-libraries.md)。
