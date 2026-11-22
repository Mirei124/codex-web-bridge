# 会话执行偏好 E1/E2 验证

状态：E1契约、ledger、service、主/远端固定路由已实现；root已独立重跑共享/存储、首发/title、主/远端HTTP与broker相关回归，E1整体记录由root处理。E2 effective启动快照尚未实现，E3菜单未分配；不能把已保存偏好说成已影响原生执行。

## E1 实现边界

Conversation.executionPreferences完整保存revision/model/reasoningEffort。缺省为revision0双null；首发初值revision0，初值写入原createConversationStart事务及历史request/resolved proof。普通send不扩字段；HTTP `/executions`在AJV前拒绝model/effort等额外字段，不静默剥除。

独立POST `/conversation-execution-preferences`只收完整五字段意图；GET `/conversations/:id/execution-preferences`读当前值、GET `/conversation-execution-preferences/:id`读原receipt。相同id同proof只返当时applied，不重写conversation/event/revision；不同proof/CAS冲突409。参数400、群专属ownership409、Claude非null effort422不poison Server；实际存储异常仍fault。core projection同步新偏好，人工/自动title与目录更新不覆盖。

固定DesktopBridge/operations/broker/preload/renderer unwrap同步六个主远端方法，不提供任意URL、Agent/engine/provider/credentials写入。host feature API client继承原transport，GET无body。remote journal仅原意图hash/元数据，不留model/正文；固定requestId等于设置id。ACK未知仍沿原连接fence，需显式连接后只读原receipt核对host/instance/action/intent hash；not_found不解除unknown，foreign proof拒绝，不自动重放。首发initial偏好有nested白名单，历史resolved初值与后来current值分离。

冻结大文件相对此批父提交：api.ts净减63行、api-client.ts净减26行、remotes/service.ts净减4行；service.ts上一小批净减105行，本批未增加。行为位于独立feature模块。

## 可复跑检查与结果

在仓库根使用已安装Vitest；HTTP测试需要环境允许127.0.0.1监听。真实worker HTTP配合受控SSH管理响应，只代表HTTP routing验证，不声称真实SSH或原生模型成功。

- `node node_modules/vitest/vitest.mjs run packages/storage/src --maxWorkers=1`：30通过（E1a），共享契约新增3项包含严格历史receipt校验。
- `node node_modules/vitest/vitest.mjs run apps/server/src/runtime/conversation-start.test.ts apps/server/src/runtime/conversation-titles.test.ts apps/server/src/runtime/remotes/runtime.test.ts --maxWorkers=1`：当前分别8/12/30。首发原proof/初值回滚、CAS后健康与正确revision、group隔离、目录/人工自动title保留、主/远端实际TCP未知字段拒绝；remote unknown只读hash核对、错host/instance/action/foreign proof拒绝、not_found保留、原POST不重放。实际HTTP验证Claude effort422，model+null effort可保存；未启动Claude原生turn。
- `node node_modules/vitest/vitest.mjs run packages/workbench-host/src apps/desktop/src/remote-conversation-policy.test.ts apps/desktop/src/runtime-host.test.ts packages/runtime-core/src/execution-preferences.test.ts --maxWorkers=1`：host12、desktop18、core3通过。broker完整组合、身份与未知字段、固定路径/GET无body、普通send拒绝选项。
- Web目录 `node ../../node_modules/vitest/vitest.mjs run src/workbench/desktop-bridge.test.ts src/dashboard/bridge.test.ts --maxWorkers=1`：11通过。仅扩安全wire/unwrap，不改生产菜单。
- Runtime-core/contracts/workbench-host构建、Server/Web/Desktop类型检查通过；提交hook执行全仓format及13workspace类型检查。

E2还需：queued后偏好/profile改动首次启动取最新；已开始safe retry取原有效快照；engine-default覆盖profile显式effort，在首次原生turn前解析并持久化一次，写失败零turn；恢复paused/unknown不重放、不清fence、不加retry预算。暂不声称这些已通过。
