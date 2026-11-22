# Codex ChatGPT 登录导入

依据[2026-11-12 用户决定](../product/decisions-2026-11-12.md)，补齐原生 ChatGPT 登录
导入；不扩展登录窗口、OAuth 自动续期或原生配置同步。原先仅 API Key 的支持边界由本批
更新；其他路由不因放开一种认证就全部支持。

## 实现约束

- 显式选择 config.toml/auth.json，预览后确认；凭据由服务端私密保存。只提取访问凭据、
  必要账户标识和过期信息，不保存或执行 refresh_token，不把 id_token 当作 API Key。
- 使用 app-server 的外部 chatgptAuthTokens 认证接口；ChatGPT 凭据限定官方 Codex
  后端，不发给任意自定义供应商。模型、策略、资源与会话仍按应用既有职责管理。
- JWT 过期检查是本地提示与提交门禁，不宣称验证了签名或账户可用性。实际认证失效也
  要处理，不能仅靠本地期限判断；网络错误和配额限制不泛化为登录过期。
- 首个外部凭据刷新请求停止本轮并标记对应配置 revision 需重新导入，不返回旧凭据
  触发原生自动重试。已接受输入而终态未知时仍保留 unknown，重新导入不会重放该执行。
- 用户在原生 Codex 登录后，重新选择 auth.json，预览并更新同一应用配置。使用原有
  来源变化检测、expectedRevision 冲突与确认幂等；活动执行版本保持固定，会话身份保留。
- 页面显示 ChatGPT 登录类型、过期/需重新导入状态和可执行的更新入口；不在 renderer、
  公开快照、SQLite、进程命令行或模型正文中暴露凭据。私密配置存储沿用现有权限边界。
- 非连接字段须明确排除；未知模型/路由/认证字段继续拒绝，并安全指出字段名称，不能
  为完成导入而静默改变路由或认证语义。

## 原生接口依据

[OpenAI 官方 app-server 文档](https://learn.chatgpt.com/docs/app-server)说明了外部
chatgptAuthTokens 模式：客户端开启 experimentalApi，调用 account/login/start 传入
accessToken、chatgptAccountId 与可选 chatgptPlanType；认证错误可触发
account/chatgptAuthTokens/refresh。宿主负责处理这项请求。本应用选择提示重新导入，
不实现自动刷新。固定安装 CLI 的实际行为由独立回环探测验证，不以文档代替实现验收。
官方[网关说明](https://learn.chatgpt.com/docs/enterprise/connect-to-a-gateway)确认Codex
ChatGPT后端为https://chatgpt.com/backend-api/codex，使用访问凭据与账户头；本批产品
仅提供官方直连，不实现该文档中的企业网关配置。

验收包括真实 CLI 外部登录/请求头、401 刷新回调、停止防重放、过期零模型、显式更新
原配置/原生会话保留、API Key/Claude 回归、文件冲突与脱敏，以及实际 Electron 导入更新。

## 后端检查点与实际验证

服务/适配器检查点6c8da4e已实现私密ChatGPT认证、官方路由锁、JWT期限门禁、外部
内存登录、失效标记与同配置auth-only预览/确认。失效按相同访问凭据传播到对应版本，
不会因改名或复制同一失效凭据清除，也不会用旧凭据失败污染不同的新凭据。

应用owned Codex配置明确features.apps=false。独立真实CLI发现ChatGPT登录会隐式添加
codex_apps MCP，导致原有“只启用所选资源”门禁拒绝；关闭原生隐式连接器后通过，没有
放宽未知MCP检查。[官方配置说明](https://learn.chatgpt.com/docs/config-file/config-basic)
列出了apps开关。该开关不修改用户原生配置，也不取消应用资源库中显式选择的MCP。

主Agent用伪造测试JWT、独立HOME/dataDir、真实安装Codex0.166.0与本地模型端点，
先验证6项原生协议行为，再对完整产品服务独立验证8组，全部通过：

- 显式config/auth预览与确认，常见非连接字段明确排除；真实模型请求使用导入access
  token及正确账户头，public摘要不含账户ID和凭据。
- 模型返回401后首个refresh请求立即停止，失败模型HTTP只发生一次，持久显示需重新导入。
- 本轮若尚未收到终态则unknown，先调用原生只读核对确认failed，不重放；失效凭据的
  后续新执行在模型前失败。重新导入本身不绕过原有Agent未知执行门禁。
- 改名保存新版本仍保持失效标记；不能通过普通编辑清除认证失败。
- 更新auth文件，原预览后来源变化409；重新预览确认同配置ID的新revision，重复确认幂等。
- 换新凭据后新任务完成，原native会话ID与实际原生历史保持，旧任务不重跑。
- 原config/auth无应用写回；refresh_token和id_token未持久，应用SQLite/WAL、公开snapshot
  和模型正文中无accessToken。应用私密JSON按原有机制保存accessToken，这是预期的权威存储。
- 服务重启仍保留更新的配置与原生身份，严格IPC退出0，owned服务/模型/临时数据清理。

fixture仅以测试CLI wrapper将官方路由临时重定向本机，不开放产品自定义ChatGPT地址。
未读取真实用户凭据，也未验证真实账号订阅、网络或服务端权限。原生login接受外部JWT
不等于验证其签名；真正认证由模型服务完成。初版测试脚本将入队202写为201、从公开
conversation读取私有nativeID，已修正验收脚本后完整复跑，不将这些脚本失败当产品缺陷。

子Agent后端相关223项通过、2项既有显式opt-in smoke跳过（运行时179、存储20、
Codex适配器24），依赖/服务构建与全仓类型/格式检查通过。桌面完整链路证据待下段补齐。

## Electron检查点与独立验收

桌面窄桥和界面e8b193c完成：已有引擎配置页增加ChatGPT认证/到期/需重新导入状态，
官方地址只读，认证保留；“重新导入登录文件”经原生选择器、服务端预览和确认，更新
原配置ID。确认结果未知时锁定原请求核对；来源/版本冲突保留草稿并提供比较，不自动
覆盖新版本。待核对执行仍需先在会话核对，不通过更新凭据绕开执行门禁。

主Agent在系统Electron44、独立测试profile、真实Codex CLI与本地模拟认证服务下验证：

- 实际原生选择器选择config.toml和ChatGPT auth.json，预览显示“可以导入”和认证类型，
  确认后仅有一份配置，官方地址只读。
- 通过测试服务API触发真实原生401，首回调停止；只读核对得到cancelled终态（failed
  或cancelled均为有效终态，不预设必须failed），页面重新读取显示需重新导入。
- 选择模拟重新登录后的新auth文件；预览后改动文件触发409。比较后保留草稿，重新选择、
  预览、确认成功，同配置revision2，needsReimport=false，不新建另一份配置。
- 在真实隔离世界通过preload核对未由选择器授权的路径400、跨配置使用preview400；
  返回值为结构化封装，界面正常还原分类，不依赖跨contextBridge复制Error属性。
- 浅深主题稳定后axe均0违规、0未完成，截图为/tmp/cwb-chatgpt-import-light.png及
  /tmp/cwb-chatgpt-import-dark.png；切换动画期间曾出现临时对比度结果，稳定后复核通过。
- 实际应用“退出”及原生确认后退出0，本机服务停止，owned临时模型/数据清理。

原生选择器自动化采用GTK/X11专用测试启动参数和按PID核对的xdotool，不修改产品默认值。
首个默认Wayland/KDE portal测试实例因现有输入自动化限制中止：它没有创建任何执行，
核对归属后清理，不能算作正常退出证据。后续GTK/X11完整流程及正常退出才是本段证据。

最终源码与dist已同步：Web122/122、Desktop38/38、受影响引擎配置23/23通过，包含
确认结果未知后配置消失仍可核对原请求的恢复分支，以及旧版本晚到失效不污染新凭据。
依赖/服务、Web与desktop/preload构建、全仓类型/格式及产品检查点commit hook均通过。

## 2026-11-13 SSH 设备管理入口

远端配置编辑/删除、专用原生来源选择和预览确认、ChatGPT 登录文件重新导入已接入。
未知确认按原 preview 只读核对，不自动重放；历史检查点的远端待办由本批承接。
实现、独立 Docker/SSH/Electron 证据和平台限制见
[SSH 设备引擎配置管理](remote-engine-configurations.md)。
