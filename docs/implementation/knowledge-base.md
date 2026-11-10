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
保存意图故障与非重放恢复。当前仅后端与受限桌面能力，知识库页面在下一独立检查点接入。

主Agent独立HTTP smoke全部通过：非法ID400，同UUID同内容幂等/异内容409；分页无重复，
中英字面大小写检索；外改stale409、读回后合并保存；坏symlink诊断且目标marker未泄露；
KB根symlink422但Agent文档仍可读；SIGTERM退出0后新进程同目录读回同hash/内容。
临时数据与owned服务已清理，没有执行模型请求。
