# B4 可调整导航与原生展示

状态：B4 DOM导航、原生布局/物理输入及最终zoom已由root独立验收；环境已清理，本模块统一提交包含AGENTS提交频率规则与主清单，排除用户CLAUDE与设计图片。macOS未测。完整结果见 [B4验证](../validation/semi-b4-validation.md)。本文件由实现者维护，不改root主单。

## 已确认边界

- 用户已确认浏览器页采用“调整布局 → 确认隐藏 → 拖动 → 完成恢复”模式。普通 DOM 页面直接拖动；折叠/键盘同样经过布局 coordinator，原生展示时先隐藏再变宽。
- Semi2.105.0 单体 Resizable 的公开 `onResizeStart` 可同步返回 false，官方 foundation 在注册事件/修改尺寸前检查该值；不 await Promise。ResizeGroup 先进入拖动再通知回调，不能作为该门禁。只用单体公开 size/enable/min/max/handleNode，不调用私有 foundation、不重放指针事件。
- FlexLayout 继续负责中央单/双组。尺寸变化不得重建会话/设备 client、丢草稿/proof、取消/重发任务。无 Server 布局状态、布局持久化、群聊或新浏览器业务功能。
- rail 收起50，展开160–200；50–160拖动有明确吸附阈值。sidebar196–420，默认260；有效尺寸同时考虑中央最小240、viewport/zoom，窄屏中央宽度不足时可显式进入导航独占模式，隐藏中央而不关闭会话；选会话自动收起列表，保留 preferred。标签仅展开显示，ARIA名称一直保留。

## 协议与文件

新增 shared ChromePreferences `{railWidth,sidebarWidth,sidebarCollapsed}` 与 CanonicalChrome `{generation,preferences,effective:{railWidth,sidebarWidth,sidebarCollapsed,workspaceHidden,left,top},viewport:{width,height,zoom}}`。

原生只读 `readBrowserChromeLayout()`；配置 `configureBrowserChrome({requestId,expectedGeneration,preferences}) -> {requestId,layout}`。全字段白名单、有限整数、main生成单调generation；错误CAS不修改canonical。IPC仅主workbench frame、当前可信native提供者。Dashboard只用本地显示状态，不经Server开新能力。

`BrowserLayout` 增加 chromeGeneration，select绑定该代；main按canonical保护左边界/顶部保留带与真实window/zoom求允许区域，再与renderer实测求交。窗口/zoom/config变化同步隐藏并废弃当前旧ticket；来自已失效frame/ticket/nonce的请求仅拒绝，不降层干扰有效替代展示；page/shield先隐藏再使用同份bounds恢复，同代、同栈，不降低旧保护边界绕过验证。header在main预留224/304带内滚动，按可用总宽度断点处理，不覆盖标题/导航动作。

- shared：`packages/desktop-contracts/src/browser-chrome.ts`、browser/operations出口。
- desktop：独立 `browser/chrome-layout.ts`，在presenter/handlers/preload组合；工作台frame现有验证保留。严格native-only broker边界与回归。
- web：独立 `layout/chrome-client.ts` 与 `resizable-navigation.tsx`/feature CSS，Workbench/rail/sidebar/shell薄组合；BrowserClient/Page消费canonical/generation与受约束header。
- 源切换/dispose废弃晚ACK；requestId/原操作serial/source epoch/base generation均匹配才能应用。draft宽度与confirmed分离。失败保持cover/hidden，可显式重读重试或退出调整恢复confirmed；不永久隐藏或无限自动重选。resize/zoom有明确只读重取canonical后恢复展示路径，不重放导航/业务。

## 任务与验证

- [x] 重读新AGENTS/conventions、主清单、现方案、用户TODO/git历史；modern-web-guidance search/retrieve与Semi已安装官方源码核实，无Semi MCP可用。
- [x] 单体/Group开始时序、246/224/304现协议、Presenter/ViewLayer/Shield与BrowserClient cover审计；用户调整模式与root协议批准。
- [x] shared纯规范策略与main generation/CAS/controller；无效数字/未知字段/错frame/旧代/窗口zoom回归。
- [x] 客户端draft/confirmed/cover状态机，迟到ACK/源切换/失败恢复/重试/退出回归。
- [x] DOM可展开rail/sidebar Semi resize/吸附/键盘/窄屏，现dock草稿/标签/unknown不变。
- [x] BrowserPage规范header/viewport与native代次接线；原生view/shield一致bounds，旧票/在途请求/resize失效与恢复。
- [ ] 相关回归→完整Web/desktop相关套件、types/format；fresh privateproduction provenance/notices。
- [x] 独立primary Dashboard实际浅深/窄屏/keyboard/多pane与请求指标，root独立复验；远端复用既有回归，不重造B3故障矩阵。
- [x] 真实Electron OS组合像素与物理命中：调整开始/中途/完成、human/agent盾、弹层、窗口resize/zoom与旧代；不使用DOM/capturePage替代。启动桌面输入前通知root串行。
- [x] 两原任务正常完成；旧fenced续行未启动而failed，保留真实状态。严格核进程/端口退出并清理本批凭据，记录shutdown拒绝，详见validation。
- [x] root批准35精确路径统一模块提交，包含AGENTS规则和主清单，排除CLAUDE与设计图片。

## 最终状态

root已独立验收Dashboard浅深、360/800导航、双pane草稿/resize/键盘，以及Linux原生盾、调整隐藏/恢复、human输入焦点、弹层不穿透、window resize和真实0.8/1/1.25缩放。最终Electron正常UI确认退出；原Alpha失联fenced无stopProof保留，未伪造证明。primary正常SIGTERM关闭流程因该旧记录严格拒绝，Node未处理异常退出，不算产品正常停止成功。实际所有本批PID/端口关闭，私有凭据/绑定/Electron状态删除，cleanup-evidence.json已核验。无Server业务变更；macOS与完整S7未测。按root批准清单统一提交，含AGENTS规则和主清单；用户CLAUDE暂存保持，设计图片排除。
