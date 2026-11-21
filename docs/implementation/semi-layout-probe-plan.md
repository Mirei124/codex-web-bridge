# U2/U3：成熟布局库短验证

状态：root 已认可优先 FlexLayout 的短验证方向；只在 `/tmp/cwb-semi-layout-probe` 验证，生产接入待 root 审查证据。无生产依赖变更。

## 选择与证据

| 候选                               | 核实结果                                                                                                                                                                | 本次取舍                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Semi 2.105.0 Resizable/ResizeGroup | 已安装官方类型有单轴组、min/max、resize回调；不提供可拖tab/dock模型                                                                                                     | 仅rail/sidebar宽度；不能拿Semi Tabs自行拼dock                                                                                       |
| flexlayout-react 0.11.2            | 官方registry：React/react-dom ^18或^19，Node>=20，MIT，无运行dependencies。已读取精确发布ESM/API/LICENSE；有factory/onAction/onModelChange、portal保持panel身份与序列化 | 首选完整dock：单/双tabset、tab拖移和split均交给库；精确版本固定，不升级React                                                        |
| dockview-react 8.9.1               | 官方registry：React16.8–19，MIT，依赖dockview→dockview-core；核心包无React peer。官方提供always renderer、JSON state、CSP说明                                           | 可用备选；不是旧教程把dockview包直接当React wrapper。空间键盘导航/键盘docking为Enterprise，若将来选用需清楚区分，不静默依赖付费能力 |

[FlexLayout官方说明](https://github.com/caplin/FlexLayout/blob/master/README.md)说明组件移动时保留state；[0.11.2变更](https://raw.githubusercontent.com/caplin/FlexLayout/master/CHANGELOG.md)包含关闭tab后的moveableElement释放修复。精确版本metadata见[官方发布包](https://unpkg.com/flexlayout-react@0.11.2/package.json)。

[Dockview渲染说明](https://dockview.dev/docs/core/panels/rendering/)区分移出DOM与always模式；[许可功能表](https://dockview.dev/docs/overview/licence/)明确免费/商业边界；[CSP说明](https://dockview.dev/docs/core/security/)提供自身安全配置。以上是厂商说明，不替代本仓库实测。

FlexLayout精确dist静态搜索未发现eval/new Function/innerHTML；没有找到可替代实测的厂商CSP保证。probe必须使用生产build和严格script-src，不能用开发Vite运行成功作CSP结论。禁用popout、浮窗、外部drag与无限组数，不加载商业包或外部服务。

## 短验证范围与停止点

1. 复用仓库React19.2.8/ReactDOM，FlexLayout0.11.2仅解包在tmp；Node24构建生产JS/CSS。
2. 三个固定安全panel ID（两个conversation fixture和一个file fixture），初始两个左右tabset，最多两组；支持拖移/重排/合并、库splitter和库键盘操作，不自行实现drag engine。
3. 每panel含受控draft、稳定component identity及mount/cleanup日志。拖tab到另一组后draft/identity不变；关闭tab只卸载UI，业务cancel计数必须仍为0。React StrictMode的初始模拟mount单列，不混算为拖移重建。
4. 仅序列化schema版本、tabset权重、panel类型与安全ID；不直接保存不受限的model.config，不保存draft、文件内容、Server token、连接descriptor、路径或实例私钥。restore先校验ID/类型白名单、组数和权重，不发业务请求。
5. 开三组尝试必须拒绝；浅深、窄屏、keyboard tab/selection/splitter、生产CSP与errors都留证据。程序化Actions移动不足以证明物理拖动；需实际浏览器drag再查identity。
6. 不接Server、不接真实文件/Git、不触发引擎或browser业务；不把native网页做React iframe。通过后交root看证据再分配生产入口。

## 生产接入边界（尚未实施）

- 保留WorkbenchClientsProvider的一代Server一套clients；panel身份由Server generation + device/conversation ID +内容类型决定。QuickConversationClient已有按conversation ID的draft可复用。关闭tab不关闭会话/取消任务，unknown intent仍由共享client和活动入口可核对。
- `conversation-route.tsx` 当前依赖shell单一selection并嵌套WorkspaceSidebar，需按显式panel target拆组合；`ConversationView`的局部消息/trace/steering状态不能靠当前全局selectedAgent替代。移动tab复用相同实例，不重新创建业务client或发送请求。
- `features/workspace/client.ts` 当前按target维护读取lane，不能把不同设备/会话复用为同一个可变target；新pane需保留这些隔离，并对cwd变化继续作失效校验。tab只改变展示位置，Server旗下会话串行不变。
- 深链接继续只携带标识符；layout JSON是客户端展示偏好，不成为Server业务权威。恢复失效目标显示不可用，不创建Agent/会话或自动重发请求。
- rail/sidebar拖宽可用Semi，右侧dock的tabsets与splitter由FlexLayout负责；不再叠一套手写拖动或额外split框架。

## 原生browser与resize的前置门禁

当前 `browserPanelInsets` 与 presenter main 共同保留246px/顶部安全区；S1没有修改。后续可调布局不能只改CSS或继续上报假的246px。

原生browser仍由可信同机Electron提供，不是普通React/iframe pane。拖宽/切pane前必须先确认native隐藏；实际viewport/pane测量与main安全bounds应在同一layout generation中确认后才重新展示，旧代布局回执必须失效。需要同步评审desktop-contracts/browser.ts、browser/page.tsx、browser/client.ts、desktop/browser/presenter.ts以及input-shield相关测试。

布局库不能解决原生安全边界。生产resize需先给出主进程可信的规范化布局/安全区域协议与原子bounds方案，再开放native路由拖宽；不能信任renderer任意声明受保护区域。OS组合像素、真实命中、zoom/窗口resize/拖移中遮挡必须独立验证。tmp probe只验证DOM dock能力，不冒称该前置门禁已通过。

## 不依赖引擎争议的后续细项

- 来源picker按执行设备提供用途默认目录；建议路径转placeholder，正常选择/导入仍走授权与私密值隔离。
- U2/U3库验证、panel安全标识与草稿隔离；U6默认全部列表+筛选的UI方案。
- composer模型/等级/engine菜单中的“切engine”仍等root的用户澄清，不改已有固定Agent/engine契约。
