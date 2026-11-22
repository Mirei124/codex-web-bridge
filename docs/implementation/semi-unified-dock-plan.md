# U2/U3：中央统一dock实施拆解

已接受B1与FlexLayout0.11.2 probe不重做选型。B1是当前右侧只读workspace中间组件；中央仍是shell单选ConversationView，远端仍有独立WorkspaceSidebar。以下由固定实现者编码，root审查与独立验收；master只读。

## B2a：先完成普通会话驻留意图（已获root授权）

新增 `features/conversation/pane-client.ts` 与小型registry，WorkbenchClients按bridge代持有，primary来源固定instance、conversation、Agent。复用QuickClient草稿，仅补显式instance的读写与编辑revision；每次编辑都递增，即使改后改回同字。首发pending/旧实例scopes不迁移、不丢弃。

现状缺口：主sendMessage只有POST，没有驻留账本；ConversationView的useAction busy/error及localSteer随卸载消失。远端workspace-model的messages/uncertainSends/uncertainSteers也是component state，留B3按来源接入。

send/steer保存完整原意图与原draft revision。关闭/移动pane不取消、不重发、不解除busy或unknown；迟到ACK只处理原来源意图，不能清新草稿。局部拒绝分类，不改变全局knownIntentRejection；409、来源变化及冲突保留待核对。只读snapshot必须固定来源并在每个await后核对instance/epoch；核对原id/conversation/Agent和已有可靠意图证据，正文可能脱敏，不能假设raw input永远可比。无法证明时保留unknown，提供明确人工“不再重发此条，继续”，不自动提交。常驻pending入口列发送/追加、来源与会话，最后tab关闭仍能核对。

验证：关闭/重开未决send/steer；已发出后断代/迟到ACK；同ID跨实例；原草稿修改再改回不被清除；已知拒绝与409区分；只读核对/not_found不写；首发proof与旧实例缓存保持。

## B2b：primary中央统一dock（B2a绿色提交后继续）

- 扩展 `layout/panel-identity.ts`、safe-layout/model为conversation + files/git/history/activity白名单。复用FlexLayout policy与portal身份保持，最多左右两组，禁止popout/float/第三组；安全投影仍只ID/类型/权重，不存draft/路径/凭据/model.config。
- 新 `features/conversation/pane.tsx` 按显式conversationId投影conversation→Agent/engine/binding/执行/请求/trace/settings；不能借shell.selectedAgent/agentBinding。每pane源固定，隐藏pane关闭portal/快捷键，client/proof仍驻留。
- 新中央dock组合现WorkspaceContent/WorkspaceClient与ConversationPane，替换ConversationRoute“中央单对话+右侧dock”几何；同一库负责全部tabset/splitter。关闭只移除UI；空布局有明确空态与显式重开入口，不自动恢复已关闭标签。
- 导航route仅显式打开/激活pane，持续相同route不能在关闭后立刻重开；tab选择与URL同步需来源标记避免循环。返回非dock页面时展示隐藏，原草稿/unknown保留。
- 第一批只primary、每bridge/instance内存布局。不能把primary字面值/origin当跨Server持久身份；刷新恢复待稳定连接身份方案，不伪造完成。

验证：两同Agent普通会话独立draft/settings/binding、两个Agent交叉目标；conversation与真实files/history/activity互拖/双组，component identity与草稿保留；关闭/重开无cancel/stop/发送，unknown仍可达；route不重开关闭tab；group专属会话拒绝普通pane；失效目标先等读取再缺失，不创建业务对象。

## B3：remote来源与中央内容接入

来源key包含primary所属代、host/instance，连接epoch单独维护；SessionDockLayouts目前selectGeneration清全map，不能拿不同worker.instance反复切换同一个global generation。按来源独立scope缓存，A/B同conversationId绝不串draft/模型/文件；重连只fence IO，不重建整个RemoteWorkspace丢账本。

将原remote component-local普通send/steer状态迁入B2a来源registry；复用现有DevicesClient真实HTTP routing、读lane与broker分类。未连接/未读显示等待而非假空；只对当前active pane挂热键/portal，隐藏/卸载释放presentation cover。群聊专属交互另批，不把其target放入普通dock。

验证：隔离primary+两HTTP worker同ID，实际打开两来源pane/拖移/关闭/重连；晚读/ACK隔离，未知无重放；server每Agent串行仍由Server控制。管理SSH可受控，业务必须真HTTP，不冒充真实SSH。

## B4：Semi导航宽度与原生geometry门禁（先评审协议，不混入B2）

DOM rail/sidebar用Semi Resizable公开API，FlexLayout负责中央split；不写第二套drag/focusgroup/polyfill。共享宽度偏好仅展示状态，min/max/窄屏/键盘可达需验证。

现协议 `desktop-contracts/browser.ts` 的246/224/304由BrowserPage测量与main Presenter共同约束；Presenter核对window content size/zoom、panelNonce/ticket/sequence，窗口resize/zoom/navigation会同步invalidate。仅改CSS或放宽246会破坏此安全边界。

拟独立geometry协议模块：main接受有限规范布局配置（rail/sidebar宽度、折叠模式），按main policy规范化并返回canonical尺寸+layout generation；主进程据窗口/zoom/规范布局计算允许的browser区域，renderer真实viewport测量只能进一步收窄，不能任意声明受保护区域。native view与input shield在同一代、同一次main更新中使用同一bounds；旧代layout/ACK拒绝并隐藏。frame/nonce/ticket身份与输入盾不放宽。

拖宽/进入布局调整前必须先用既有coverPresentation确认隐藏，之后才能改变DOM宽度；规范尺寸与测量经main确认后恢复展示，仅恢复presentation、不stop/resume业务。Semi同步resize-start是否可在公共API层挂起需先验证，不能把第一次DOM变化之后的异步hide算已满足前置门禁。B2/B3保持browser独占路由与既有固定geometry，绝不把native页当iframe/dock React内容。B4原生宽度在协议及真实验收前保持门禁，此项仍是用户未完成需求。

将动 `browser/client.ts/page.tsx`、desktop browser presenter/view-layer/input-shield、contracts及相关验证/适配模块；新增行为独立模块。真实OS组合像素/命中、drag开始/中途、键盘调整、窗口resize/zoom、旧代ACK与遮挡必须独立验证，capturePage或DOM截图不能替代；OS未测不能宣称U2/U3总体完成。

## B3 approved scope: remote resident clients, then shared dock

### Confirmed ownership and gaps

- `devices/client.ts` currently retains `DeviceWorkspace` by hostId, Quick adapters by hostId/worker instance, and increments `connections[hostId]` only in explicit `connect`. `PrimarySourceChooser.bridge` is constructed once and stays the same object; a primary instance switch therefore does not guarantee new WorkbenchClients. There is no primary-owner fence in DevicesClient, and execution-preferences remote registry keys omit that owner despite their epoch observing primary changes.
- `devices/workspace-model.ts` keeps ordinary messages, uncertain send/steer, send error resets, and uncertain execution actions in component state. `DevicesPage` retains a workspace while its host/worker instance stays mounted; closing an individual future dock pane would lose local ConversationView busy/steer state without B2's client. Worker instance replacement also unmounts that old workspace.
- `DevicesClient.mutation` applies returned state/mutation entries before refresh without a generation check. `refresh` checks a read ticket but not returned target/instance or connection generation after each awaited stage. An external caller discarding a late result cannot undo those shared writes. `workspaceRead` can wait behind foreground work and needs another original-source check inside the dispatched callback.

### B3a: source ownership and resident intent foundation

1. Add local primary-owner lifecycle at `DevicesClient`/`use-workbench-session.ts`: capture primary instance plus an epoch for its ready/offline transitions. Reuse current bridge state notifications; no claim of detecting reconnects for which no signal exists. When primary ownership changes, fence old IO and detach current inventory/workspace projections from the old primary. Keep old Quick/message/settings unknown proofs archived with that owner; never rebuild the whole WorkbenchClients provider to discard them.
2. Define a small frontend-only remote scope `{primaryInstanceId, hostId, instanceId}` and a captured IO epoch composed from primary lifecycle plus existing `connections[hostId]`. Same-source reconnect changes only IO epoch, not the source identity used for draft/layout/proof caching. Same IDs under another primary or device must get different clients. No backend/IPC payload fields, credentials, guessed durable profile IDs, or persistence are added.
3. Put source gating/validation in a focused helper near `devices/client.ts`, not a new framework. Capture before host-mutex/read-lane waits; recheck at dispatch and after every await. Validate remoteSnapshot returned target (and wire instance when supplied), profile/binding correspondence, and mutation result state/operation host/instance before applying anything. A late dispatched write returns unknown and preserves original proof; it must not set current device state, append into a newer owner's operations, refresh the wrong source, or be turned into a known 409 unlock. Preserve current mutex/foreground priority and explicit lifecycle semantics.
4. Add `conversation/remote-panes.ts` as a fixed-source adapter/registry for the existing `ConversationPaneClient`; reuse its direct ACK/readback/manual-release rules. Reuse each owner-scoped `RemoteQuickAdapter.quick` draft store and edit revisions, including first-message transfer, rather than copying messages into another map. Send/steer requests retain their original IDs, source and targets. Keep remote uncertain execution-action gates source-resident too; directory grants remain existing server-issued selections, never raw-path authorization.
5. Add the same local owner to remote execution-preferences registry keys and Quick adapter lookup/archives. Old source candidates/unknown receipts remain visible and disconnected with clear original ownership; they cannot become a new owner's defaults. Main connection loss makes remote clients non-writable even while cached device phase still says connected. Sync source/client connectivity from a resident owner, rather than pane cleanup disconnecting another open pane.

Files: new local scope/helper and remote-pane tests; targeted `devices/client.ts`, `execution-preferences/{client,sources,archives}.ts[x]`, `quick-conversation/remote.ts`, `clients.ts`, `use-workbench-session.ts`, and proof archives. Only necessary ownership metadata is local to frontend clients. B3a is one green checkpoint, followed immediately by B3b; it is not the batch endpoint.

### B3b: reuse the library view, project explicit remote panes

- Extract B2's library model/view, presentation context, two-group policy, title/empty/overflow/keyboard behavior into shared `layout/conversation-dock.ts[x]` (or equivalently small modules). Keep `primary-dock.tsx` as the primary source/route composition. Do not copy its full implementation into the remote workspace. Source-owned in-memory dock caches use the scope above; connection generation must not be the React key or clear draft/layout maps.
- Add `RemoteConversationPane` and `RemoteWorkspacePane`: explicit source + conversationId resolves its fixed Agent/engine/binding/settings/messages/requests from that device's snapshot. No dependency on toolbar-selected Agent. The pane's visible source name includes device/instance; accessible message/form names remain distinct. Reuse ConversationView, WorkspaceContent/WorkspaceClient, trace source and ActivityPanel. WorkspaceClient keeps an independent gated read lane per target/kind; tab hiding does not clear directory/preview. Cwd/source-epoch change invalidates stale IO.
- In `devices/workspace.tsx`, replace only the ordinary conversation/sidebar branch with the shared dock. Existing device navigation, Quick first-send, config/resources/project surfaces stay, with their callbacks opening the explicit target. Each remote device/worker source retains its own dock session; selecting another device hides its session rather than intermixing unknown state. Existing requested-route nonce/intent activates tabs once; user select/move updates that device's conversation route, title/snapshot changes do not reopen closed tabs. Group-only requests stay in the existing dedicated activity surface and never become ordinary dock tabs.
- Remove superseded ordinary message/uncertain-send/steer component maps and adapters from `workspace-model.ts`; keep unrelated forms. Directory picker coordination captures owner/target/conversation/generation and selection intent, is cancelled on hide/close/reconnect, and applies only the exact original selection receipt. Activity unknown gates and global original-message archives remain discoverable after closing the last tab.
- Hidden device/workspace/tab must unmount its settings/filter/picker portals and release cover, without stop/cancel/replay. Preserve existing native browser route and fixed geometry. Reuse B2 feature CSS and split-only horizontal scrolling; no new drag/focusgroup/polyfill, global CSS additions, group changes, or layout persistence.

### B3c: regression and true HTTP acceptance

- Deferred shared-state tests: old mutation ACK/rejection and refresh/profile/binding reads after primary/worker/generation switch do not alter new source projections; delayed lane dispatch checks again before issuing IO. Verify matching operation identity, mismatched target rejection, same-ready explicit connection generation, and current-generation successful refresh.
- Resident tests: two hosts with identical conversation/Agent IDs have separate draft revisions, first-send transfer, settings/current configuration and unknown intents; switch primary while keeping host/worker IDs identical; close/reopen send/steer unknown, manual release compare-clear, newer typing survives late ACK and read-only recovery. Same-instance reconnect preserves proof/layout/draft but rejects old-generation callbacks. Include source action unknown gate, directory selection and read-lane invalidation.
- Shared UI regressions: two visible remote panes, fixed Agent binding after configuration return, menu hidden/cover release, route/close/title/empty behavior, file preview across tabs and drag, last-tab pending archives, visible-only assertions, unique landmarks. Keep B2 primary regressions green.
- New `/tmp/cwb-worker-b3` fixture: real primary HTTP routing to two localhost worker RuntimeService/SQLite instances, controlled adapters, same IDs but distinct files/models/drafts. SSH management may be simulated and is labelled as such. Supply Dashboard URL/private password path/metrics early once runnable; root independently checks drag, two sources, source changes, unknown ACK and counts/cancel0. Use existing HTTP fixture fault-proxy technique only when needed. Full Web plus fresh private production/provenance/notices before final delivery; OS/native B4 remains unverified.
