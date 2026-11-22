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
