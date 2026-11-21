# U1 导入来源验证

状态：U1①提交2e961a4，root已审核心逻辑与相关测试；原生OS选择器仍pending。U1②实现与子agent验证完成，root独立验收pending。S2未实施。

## 当前实际入口

- Dashboard `http://127.0.0.1:18984`，私有口令 `/tmp/cwb-semi-u1/dashboard-password`；Server18983。不要复用其他root会话或修改用户配置。
- 此Server使用隔离HOME `/tmp/cwb-semi-u1/home`，config.toml/auth.json只有假模型、localhost地址与假Key；不调用模型。生产构建 `/tmp/cwb-semi-s1/u1-import-reviewed/dashboard-ui`。
- 登录→引擎配置→从原生配置导入。默认可编辑路径与placeholder属于该执行设备；无“建议路径/授权使用建议”额外块。打开表单不选择来源、不读取认证、不preview或confirm。可清空auth或点“不使用认证文件”，随后“预览导入”按purpose取得配置授权再preview；“确认导入”仍是独立动作。
- `/tmp/cwb-semi-u1/requests.jsonl` 只记录请求method/URL，不含body/凭据。root与实现者分别使用独立浏览器session；并行验证需先约定日志baseline，避免混淆各自请求。
- detached fixture的脚本、私有PID/log均在 `/tmp/cwb-semi-u1`。确认对应fixture端口已退出后可依次 `node /tmp/cwb-semi-u1/launch.mjs server`、`node /tmp/cwb-semi-u1/launch.mjs dashboard` 恢复；不操作未知进程。重启Dashboard口令会变。原生OS选择窗口尚未实际验收，不用DOM替代。

## 代码范围

共享导入UI只改变来源输入/正常预览授权流程；配置编辑的其余Semi迁移留后续。使用Semi Input及新增登录预览Button，无手写复杂组件。保留一次性导入、独立confirm、expectedRevision CAS、unknown不重发、Claude不读取登录认证等契约。

- `features/engine-configurations.tsx`：三处默认值/placeholder可编辑输入；移除额外建议块；正常preview先按purpose选择授权；使用回执canonical path构造内部intent，避免触发UI onChange清grant。可选auth空值不授权不传入preview。
- `engine-configurations-model.ts`与`engine-configurations/client.ts`：仅补未输入默认值，空串保留人工清空；切engine/path使旧preview失效。primary编辑器原先随bridge驻留，现接已有DesktopState instance事件：切实例清旧来源/非unknown登录目标/catalog/deleted IDs，旧在途read/save/delete/preview/confirm不得回填新scope。原unknown请求、preview、receipt及origin保留并显示，不能自动提交。
- `engine-configurations/{remote,remote-page}.ts[x]`：通过已有remoteWorkbenchPreferences读取远端自身默认metadata；用selectRemoteEngineSource→adapter.select→grant selectionId授权预览，保留kind/host/instance/expiry/generation验证。不借用primary home或原始路径代替grant。
- `use-workbench-session.ts`：沿现有desktop连接事件通知primary编辑器；不扩DesktopState/跨包协议。

只读恢复仍允许用户在同Server重启后的新instance查询原持久receipt。每次查询捕获当前generation，迟到receipt不得应用到新scope；not_found不解除unknown。界面明确原操作与当前查询实例。私密save/delete的公开列表不能证明原结果；人工结束只表示明确放弃编辑，不撤销/重发原操作。

## 可复跑检查

Web目录运行：

```sh
node node_modules/vitest/vitest.mjs run src/workbench/features/preferences/page.test.tsx src/workbench/features/engine-configurations --maxWorkers=2
node node_modules/typescript/bin/tsc --noEmit
```

相关6文件38测试通过，包括迟到defaults不覆盖输入/清空auth、primary与remote canonical回执路径、跨primary实例旧read/save/delete隔离、迟到授权/preview/confirm/receipt、unknown原origin保留、跨重启人工只读查询与不重发。

最终完整Web404通过、0失败，报告 `/tmp/cwb-semi-u1/web-reviewed-tests.json`。fresh private production559 sources/31 assets/22实际打包依赖，原始许可证与声明由真实notices收集保留。UI构建不复用dist、不继承用户VITE值。

U1①真实HTTP检查 `/tmp/cwb-semi-u1/default-source-api-evidence.json`，5种purpose正确；隐式缺目录退同执行用户home200，显式缺目录422，不返回auth文件内容。可复跑 `HOME=/tmp/cwb-semi-u1/home node /tmp/cwb-semi-u1/default-source-api.mjs`（先构建Server，脚本仅自身/tmp数据，结束正常关闭临时HTTP服务）。

## 未完成边界

root独立UI/源码验收与native OS选择窗口尚需各自记录。U1不修改native246边界或原生页面bounds，不增加浏览器能力，不做业务stop/resume。S2导航、统一composer、会话/逐次model-effort能力方案另行审查；U5仅目录basename默认与人工覆盖，不调用模型总结。

## root 独立 Dashboard 验证反馈

root使用自身18984会话确认：默认路径/无额外建议授权块；“不使用认证文件”后仅1次source select+preview；键盘输入后Ctrl+A/Backspace可实际清空value（agent-browser CLI的fill空字符串没有清空，未判作产品问题）。新preview没有confirm；用户明确点击确认后才POST confirm及GET catalog，出现fixture-model配置，浏览器errors为空。root已允许提交本批。源码/测试按其审查修正并保持最终404测试绿；不把此Dashboard验证推定为真实远端新流程或native OS选择窗口通过，后二者仍待独立实测。

最终打包契约检查：`node --test --test-isolation=none scripts/sea/dashboard-ui.test.mjs scripts/sea/notices.test.mjs`，11/11通过。
