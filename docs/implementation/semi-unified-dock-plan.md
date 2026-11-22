# 可调整导航与原生视图

## B4：Semi导航宽度与原生geometry门禁（先评审协议，不混入B2）

DOM rail/sidebar用Semi Resizable公开API，FlexLayout负责中央split；不写第二套drag/focusgroup/polyfill。共享宽度偏好仅展示状态，min/max/窄屏/键盘可达需验证。

现协议 `desktop-contracts/browser.ts` 的246/224/304由BrowserPage测量与main Presenter共同约束；Presenter核对window content size/zoom、panelNonce/ticket/sequence，窗口resize/zoom/navigation会同步invalidate。仅改CSS或放宽246会破坏此安全边界。

拟独立geometry协议模块：main接受有限规范布局配置（rail/sidebar宽度、折叠模式），按main policy规范化并返回canonical尺寸+layout generation；主进程据窗口/zoom/规范布局计算允许的browser区域，renderer真实viewport测量只能进一步收窄，不能任意声明受保护区域。native view与input shield在同一代、同一次main更新中使用同一bounds；旧代layout/ACK拒绝并隐藏。frame/nonce/ticket身份与输入盾不放宽。

拖宽/进入布局调整前必须先用既有coverPresentation确认隐藏，之后才能改变DOM宽度；规范尺寸与测量经main确认后恢复展示，仅恢复presentation、不stop/resume业务。Semi同步resize-start是否可在公共API层挂起需先验证，不能把第一次DOM变化之后的异步hide算已满足前置门禁。B2/B3保持browser独占路由与既有固定geometry，绝不把native页当iframe/dock React内容。B4原生宽度在协议及真实验收前保持门禁，此项仍是用户未完成需求。

将动 `browser/client.ts/page.tsx`、desktop browser presenter/view-layer/input-shield、contracts及相关验证/适配模块；新增行为独立模块。真实OS组合像素/命中、drag开始/中途、键盘调整、窗口resize/zoom、旧代ACK与遮挡必须独立验证，capturePage或DOM截图不能替代；OS未测不能宣称U2/U3总体完成。
