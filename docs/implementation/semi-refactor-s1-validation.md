# S1 基础批验证与复跑入口

状态：root 已复审代码与独立 Dashboard 交互，独立29项测试通过；OS原生遮挡仍待验收。不能以本文或单元测试宣称原生 OS 遮挡验证通过。

## 检查点与范围

- `53ba9d1`：精确 Semi UI/icons 2.105.0、双入口 React19 adapter、共享 ConfigProvider、body 浅深主题、语义中性色桥接；无 S2+ 页面改造。
- 下一批：生产主 Server 来源选择器改受控 Semi Modal/Input/Button/Space 和官方图标，保留用途、来源授权、请求 ID、迟到回复与焦点恢复；展示前调用既有 native panel cancel 路径，必须确认隐藏。关闭只恢复展示，不续行任务或重放浏览器操作。
- 新覆盖只涉及 presentation，不更改 Server 业务租约、246px、安全 bounds 或 credentials。路由离开/原生隐藏失败不得恢复旧展示；相关延迟交错有测试。逻辑panel ownership nonce保持不变，单独轮换native presentation nonce；嵌套cover两种释放顺序及恢复后原组件cleanup均有回归。
- 真实截图发现官方 ESM 组件子路径不会自动加载根 barrel 的 `_base/base.css`，已补明确导入。未修改 CSP 或 mock Semi。production provenance 回归现要求保留 Semi 包与该基础 CSS。

## 已执行的检查

- Node 24.22.3；React/react-dom 锁定结果 19.2.8；Electron 45.2.3；同机提供者使用原生 agent-browser 0.38.2。
- frozen offline install 通过；YAML uniqueKeys 解析通过；原有562个 package 元数据无删除/变化，新加215项。Vitest 的 debug peer identity由解析器补全，没有升级旧运行依赖。`pnpm peers check` 仅显示既有 Claude SDK 链 zod3.24.4 peer 警告，未为此扩大升级。
- Web 类型检查、生产 desktop/dashboard Vite build通过；Web全套75文件365测试通过（在root后续nonce修订之前），修订后仅复跑相关40测试；首轮24项 provider/来源选择器/native展示client测试通过；root审查后修复嵌套cover/原组件nonce问题，后续40项browser client/page/来源测试通过；补在途select/layout交错后client21+page16通过，root独立provider/client/来源29项通过，覆盖React19 StrictMode/命令式Modal和Toast建立及实际移除、焦点返回、失败隐藏与路由离开交错。
- `node --test scripts/sea/dashboard-ui.test.mjs scripts/sea/notices.test.mjs` 验证 fresh private production UI、隔离环境、模块/CSS与资产hash、原始声明；保留路由lazy chunk。实际 `collectNotices` 输出包含 Semi UI/icons/foundation 各自原 package.json/LICENSE，foundation/icons CSS原文件。
- 生产 bundle 仍有 >500kB入口警告（约573kB、gzip173kB，新增Modal基础），未提高警告阈值。后续逐页拆分评估，不能用全包CSS/UMD替代按组件引入。
- 真实 Dashboard 已登录并从“默认设置 → 选择默认工作目录”打开生产 Modal。修复后primary为rgba(0,100,250,1)，mask为rgba(22,22,26,0.6)；深色body theme-mode=dark，Modal背景rgb(37,39,44)。Escape关闭后焦点回到“选择默认工作目录”。截图已人工查看。生产浏览器errors为空，没有放宽nonce CSP。
- 真实 Electron 已连接临时独立Server并绑定同机提供者，手动浏览打开本机绿色测试页；此证据仅证明当前生产IPC/browser入口可用，不证明OS层遮挡。

## 保留给 root 的隔离环境

目录 `/tmp/cwb-semi-s1`（测试配置，不含用户数据）。验收结束前保留。

- Server `http://127.0.0.1:18971`；独立前台进程，临时 HOME=`/tmp/cwb-semi-s1/home`，data=`/tmp/cwb-semi-s1/server`。
- Dashboard `http://127.0.0.1:18972`，最新临时口令在私有 `dashboard-password` 文件，连接 descriptor 为同目录 `connection.json`。重启后该口令将变化；不得把 Server token 传入浏览器。
- 当前生产 Electron CDP `18974`，测试 profile=`electron-native`。agent-browser 独立session=`semi-s1-native`；目标 `t1` 为 `cwb://workbench/index.html`，`t2` 为原生网页，另有透明 input shield，切勿把后两者当工作台。
- 本机静态测试页 `http://127.0.0.1:18976/native-page.html`，绿色背景和 Native hit counter。仅为OS核对的测试目标。
- `dashboard-modal-light.png` / `dashboard-modal-dark.png` 是浏览器截图；不是OS原生遮挡证据。
- `reviewed-final/dashboard-provenance.json` 是fresh UI来源记录；`UI-THIRD-PARTY-NOTICES.txt` / `ui-dependencies.json` 保存原始声明。生成命令见下；对应本批最终源码。

可达步骤：Dashboard登录 → 左rail“默认设置” → 等“工作台默认设置”h1出现 → “选择默认工作目录” → Semi“选择工作目录”弹层。选择目录不等于保存默认设置；本次可只取消。切浅深应先取消再点rail的外观按钮。

核心复跑：

```sh
pnpm --filter @cwb/web typecheck
pnpm --filter @cwb/web test
node --test scripts/sea/dashboard-ui.test.mjs scripts/sea/notices.test.mjs
node scripts/build.mjs desktop
# 选择新的、不存在的私有输出目录；不覆盖现有fresh产物
mkdir -m 700 /tmp/cwb-semi-s1/review-production
NODE_ENV=production node scripts/sea/dashboard-ui.mjs /tmp/cwb-semi-s1/review-production
```

应用启动（按当前fixture目录，descriptor由临时Server产生）：

```sh
HOME=/tmp/cwb-semi-s1/home node apps/server/dist/runtime/cli.js --data-dir /tmp/cwb-semi-s1/server --token-file /tmp/cwb-semi-s1/token --bind 127.0.0.1 --port 18971
node /tmp/cwb-semi-s1/seed-fixture.mjs
HOME=/tmp/cwb-semi-s1/home node apps/dashboard/dist/cli.js start --server-connection /tmp/cwb-semi-s1/connection.json --port 18972 --bind 127.0.0.1
CWB_DESKTOP_DATA_DIR=/tmp/cwb-semi-s1/electron-native CWB_AGENT_BROWSER_EXECUTABLE=/absolute/native/agent-browser-0.38.2 node apps/desktop/scripts/dev.mjs --server-connection /tmp/cwb-semi-s1/connection.json --local-browser-binding /tmp/cwb-semi-s1/server/browser-bindings/browser-provider-6467d93a-4272-40de-80ff-6b4e87d5b8e8.json --remote-debugging-port=18974 --ozone-platform=x11
```

同一profile已有进程时不要重复启动；Server重启后绑定descriptor实例名会变，需要使用新文件。当前没有调用任何引擎或真实账号。

## 待 root 独立确认的原生边界

Wayfire doctor确认唯一eDP-1、scale1、正常方向、Portal/PipeWire可用。`start --output eDP-1` 未返回截图；没有取得可观察选择器。按技能没有自动点击来源选择；停止返回 `PORTAL_CLOSE_TIMEOUT`。未执行物理键鼠。不能把CDP/DOM截图或透明shield目标存在写成OS遮挡证据。

旧18973测试实例误用pnpm wrapper而被正确拒绝；该无任务失败fixture因原生退出确认挂起，正常TERM未结束后仅清理其已核实PID。Wayfire toplevel已确认旧主窗及确认窗消失。当前只保留正确18974实例。该fixture清理不是产品严格停止验证。

root需自行观察OS组合像素和物理命中：原生页可见时导航离开并打开Semi来源弹层，原生绿色不得透出或接收输入；取消弹层/返回浏览器保持原网页，不新建操作或续行任务。验证246px边界以及遮罩/键盘焦点。整体S1验收仍pending。

最终fresh UI与声明复跑：`node /tmp/cwb-semi-s1/collect-notices.mjs /tmp/cwb-semi-s1/reviewed-final`。该声明输出只表示 UI assets 及其声明链，不伪称完整SEA产物已重新打包。
