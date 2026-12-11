# B4 最终验证记录

B4导航、原生布局/物理输入与最终真实zoom已由root独立验收；隔离环境已释放、凭据已清理。本模块统一提交包含AGENTS提交频率规则与主清单，排除用户CLAUDE与设计图片。macOS、完整S7矩阵未测。

## 实现与自动检查

- Semi2.105.0 单体 Resizable 公开 size/enable/min/max/handleNode/handleStyle/handleClass；同步 onResizeStart=false 在库改尺寸前阻止拖动，不 await Promise。浏览器页按用户确认先进入调整模式并确认 cover，普通 DOM 直接拖。键盘、吸附和折叠复用同一显示 client。
- main 独立 ChromeLayout controller 规范宽度、有限整数、CAS 和单调 generation；read/config 仍经过生产 trustedFrame 和本机 native authority 门禁，不新增 Server 状态或业务 API。当前布局失效必须隐藏；旧 frame/ticket/nonce 请求拒绝而不干扰有效替代展示。
- renderer draft 与 confirmed 分离；ACK 核对 requestId/原代次/操作 serial，dispose/重挂、连续 resize、失败 cover 重试与显式恢复均有回归。原生 page/shield 共用 bounds，真正变化时先降层；同代同 bounds 的轮询不抢 human 焦点。
- 完整 Web：103 文件、540 项通过（导航语义/滚动和800选择后收起的小修前）。后续相关22项、最终 navigation-workbench1/Resizable3/BrowserPage16 共20项通过；root 独立重跑最后导航4项通过。
- 完整 Desktop：正确限定 `--root apps/desktop src --maxWorkers=1` 后41文件、220项通过。此前根级路径 filter 误匹配 reference/gugu 测试，属于命令选择错误，未将其结果混称为产品测试。共享策略3项、native-only broker9项通过。
- root 独立 Web 布局/浏览器51项、desktop 展示/协议28项通过。最后全仓 `pnpm format:check` 及13workspace typecheck 均 exit0。未改用户暂存内容。

## Dashboard 独立验收

root 已实际验证展开图标文字、真实 rail/sidebar 拖动与吸附、Home/End/方向键、双会话草稿和 split 保持、浅深主题。

窄屏修复：会话列表子节不再以固定最小高度向 footer 溢出，保留尾部间距。360px 定向滚动后 Beta bottom674.56 < footer699，真实点击成功并收起列表；800px rail200/sidebar600 的导航独占模式下，真实选择 Alpha 后 sidebar0/navOnly=false/documentWidth800。拖动柄现被正确语义 aside 包含，root 修正版1280 axe 为0 violations；既有 Semi 关闭弹层 aria-controls 项保留人工检查，不扩成库补丁。证据 `/tmp/cwb-root-b4-fixed-narrow-dark.png`、`cwb-root-b4-fixed-axe.json`、`cwb-root-b4-final-800.png`。

CLI 分离 mouse move/wheel 本轮观测到 wheel 实际目标为0,0的 rail，不能据此判产品列表拦 wheel；后续使用公开 selector 定向滚动并实际点击验收。

最终 Dashboard fresh asset：`/tmp/cwb-worker-b4/ui-final`，provenance SHA256 `0d8038bfe82e2e66622076c776ed0d4e395904cbbaf5aa5d2b8260f2fb3a9ed0`，691sources/34assets/25原始依赖声明；Semi ui/icons/foundation2.105.0 MIT notices 已核对。

## Linux 原生实机已验证范围

root 使用真实 Wayfire OS 合成画面与物理输入独立验证，而非 DOM/capturePage：

- Agent input shield 阻止两次物理点击，探针记录仍为空。
- 调整模式开始前隐藏原生页；物理拖 rail50→180，完成后按新边界恢复，新的页面原点和输入盾位置一致，Agent 盾继续阻止点击。
- 人工接管后同位置物理点击为 trusted:true；实际输入 B4-HUMAN 的每次 input 均 trusted:true，跨浏览器状态轮询保持焦点。
- 筛选弹层真正遮挡原生页，点击原 native button 坐标无穿透；Escape 恢复页面、输入文本与 trigger 焦点。
- 物理拖窗口右下边框时原生页隐藏，结束后无需再点完成自动恢复；原文本保持，新位置物理点击命中且 trusted:true。

证据目录 `/tmp/cwb-root-b4-os`（本轮先8张、后3张截图及对应记录）。没有声称 macOS、完整S7原生选择器或原消息待核对双入口的 landmark 矩阵通过。

原生初始验收资产为 `/tmp/cwb-worker-b4/native-ui`，provenance `29b376129a635e84db818bd6e0d668f800cae21ad450f36a8109641562f1591c`。最终含导航语义/800补强的 native asset 已构建到 `/tmp/cwb-worker-b4/native-final`，provenance `796c933cc4ee7256909f690dab9692d4f65bc9b991998f52c302538e0021c9b2`，已加载到最终窗口并由root完成下面真实zoom验收。生产 Presenter/Layer/Shield/IPC/RuntimeHost 均复用；测试入口仅机械调整 import/preload/私有 UI 路径。

二进制核验：Electron45.2.3官方缓存 archive SHA256 `a87fe741f6d121285117e574da6c9a2e65210d410123bbc04713b099add0263b`，实际 electron 成员 SHA256 `63c681d208685f80f19cda46764d9f123a788fd8dccdb8ab7970dd7a2935b82f`；agent-browser0.38.2 native SHA256 `a54b765192db774666f0513fa8b545a298753b6f29e73bcdf4a1e78f18e7c0e1`。sandbox/contextIsolation 保持开启。未打发行包。

## 最终真实zoom

root使用最终native资产，通过Beta普通UI手动访问probe。100%按钮物理点击trusted新增1；actualZoom0.8（ACK0e73f13e）页面原点348,309、物理点击480,427 trusted新增1；actualZoom1.25（ACK253d5eaf）原点488,509、点击627,628 trusted新增1；zoom1（ACK587dc498）恢复原点410,353。截图位于`/tmp/cwb-root-b4-os/final-zoom{100-hit,80-hit,125-hit,100-restored}.png`。Beta随后正常结束手动浏览，root真实确认退出最终Electron，窗口消失，Wayfire stop errors[]/stopped。

缩放仅/tmp私有UUID一次命令/结果文件，三档0.8/1/1.25，实际contents.setZoomFactor，无生产IPC或API。首次助手因Electron重写/proc/cmdline而在写命令前拒绝；改为完整entry/CDP参数与实际Electron二进制SHA256联合核验，未重启或重复原命令。

## 显示器中断与旧宿主记录

中途eDP-1消失，NOOP捕获超时，Portal stop含CLOSE_TIMEOUT；当时未宣称关闭成功。显示器恢复后，root真实窗口列表与实现者PID/CDP/子进程检查一致确认旧Electron已消失，退出原因未知。Alpha保留fenced且无stopProof，未伪造正常退出或关闭证明。生产registry支持物理失联后释放slot，新provider不改旧lease/continuation。只在/tmp新增独立启动助手，核旧进程/CDP全灭且Beta idle后绑定最终provider；启动前后Alpha state/operation/continuation逐字段相等，证据`pre-final-provider-metrics.json`/`post-final-provider-metrics.json`。原严格恢复助手未放宽，primary未重启。最终zoom用Beta，未重新claim Alpha。

## 任务与环境清理

保存`final-probe-metrics.json`、`pre-complete-metrics.json`、`post-complete-metrics.json`。正常完成fixture请求一次后，两原任务completed、cancel0；旧Alpha续行因fenced资源无法启动，failed/attempts0，error“应用引擎或资源配置不可用，尚未启动原生执行。”三任务均终态，没有重试或改写成全completed。

最终Electron由root正常确认退出，独立primary当时仍运行。随后SIGTERM调用原fixture严格shutdown，因Alpha旧宿主缺停止证明抛RuntimeShutdownError；Node未处理reject而退出。**不声称产品正常stop成功**；没有SIGKILL或补proof。错误保留`server.log`，这是旧失联宿主恢复限制，不为夹具改生产生命周期。

`/tmp/cwb-worker-b4/cleanup-evidence.json`实际核验PID643953/646067/668369/676548均退出，19040/19041/19042/19044均关闭。本批primary-token、connection.json、dashboard-password、browser-bindings、electron-state已删除；无密截图、metrics、日志与生产构建证据保留。Dashboard此前已单独严格停止。环境不再可直接恢复，需新建独立fixture。

## 范围与提交

未声称macOS、发行包、完整S7选择器/消息unknown双入口landmark矩阵通过。生产只涉及客户端布局与trusted native展示，无Server业务状态/API修改。按root批准的35精确路径统一提交，包含AGENTS提交频率规则与root主清单；CLAUDE.md与设计图片严格排除，CLAUDE暂存保持。master语义由root维护。
