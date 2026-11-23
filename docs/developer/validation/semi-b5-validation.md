# B5 导航模式验证

本模块实现、自动回归、root独立Dashboard/原生验收与严格清理已完成。按root批准24精确路径统一模块提交，包含root主清单，不包含用户CLAUDE与设计图片。

## 行为与状态边界

顶层首页入口改为“会话”，恢复当前primary来源最近一次已提交的workspace route；workspace包括会话、内部概览、项目与Agent辅助编辑。功能页隐藏workspace sidebar与驻留dock，原会话草稿/布局/proof不重建。原内部“工作台概览”入口保留；不存在重复顶层首页入口。移除功能栏展开/收起按钮，Semi公开拖动与separator键盘继续可用，会话列表收起按钮仅在workspace显示。

主进程canonical新增sidebarVisible展示模式，与用户sidebarWidth/sidebarCollapsed独立；功能页effective sidebarWidth0/left仅rail，不用CSS伪造native安全边界。配置仍完整白名单、CAS、main单调generation与cover。模式切换先等待已dispatch的原配置尝试结束，再读取当前generation，合并最后模式意图，不重放旧写。失败保留隐藏并提供原读取/恢复控制入口；编辑草稿经过模式切换保留，显式完成才保存。旧来源route对象不得记录为新primary恢复目标，restore仍经原导航resolve/leave门禁。

隐藏sidebar立即给filter Modal active=false，不等待异步native模式ACK，复用afterClose释放cover与迟到prepare失效逻辑。

## 自动检查

- 主进程controller/handlers/presenter30项通过；策略shared3项通过。
- ChromeClient12与navigation集成3项通过，含已提交但ACK延迟快速切回、编辑草稿保留、同ID切primary隔离、恢复420px、无send/cancel。
- 首轮完整Web543通过/3失败，均旧测试点击功能页已隐藏sidebar。引擎配置/资源库经会话返回，授权页改显式上下文路由并断言sidebar隐藏，17相关回归通过；最终完整Web104文件546项全部通过（/tmp/cwb-worker-b5-full-web-final.log）。
- 最终隐藏Modal门禁后dialog/navigation9项通过；该末项为full启动后唯一生产小修。handler11项补缺失/错类型sidebarVisible拒绝通过；全仓格式与13workspace类型exit0。

## 隔离验收环境

`/tmp/cwb-worker-b5`使用真实RuntimeService/SQLite/HTTP、生产Dashboard/Electron主进程与fresh私有production UI。primary19050、Dashboard19051、probe19052、CDP19054。无真实模型账号，无预置execution、无agent claim/续行；只读metrics与requests记录发送/取消计数。初始instance `8bfb743c-dd9d-4566-82d7-9ec4f3f1dae6`。

Dashboard初始provenance `c21f549f4cc3e6e0c9c39aea6ce6814d0248779aedee6b294b0743c1b433abb1`，native初始 `11f3cab9cc9ee6887893d4c119863a9f17fed5d91593d457b2732d8bb8b30814`；692sources/34assets/25原依赖，Semi三包2.105.0 MIT notices核验。Electron实际binary SHA256沿已审 `63c681d208685f80f19cda46764d9f123a788fd8dccdb8ab7970dd7a2935b82f`启动。实现者不并发OS输入，root独立验收。

## 最终fresh资产与独立实测

最终Dashboard `ui-reviewed` provenance `1b7f2979a2262edec5ea4f55e987db49ccf80ffe4721589132f7192a8884dc92`，native `native-reviewed` provenance `867a4dd84d583a0dee17e9968bc2083d58672a96a576318e636f025a471f6929`；原始依赖与notices再次核验。只重启已确认正常退出的本批Electron与严格停止的旧Dashboard；primary保持同一实例，不动其他用户窗口。

root独立验收工作台/功能切换与会话恢复。原生真实OS观察browser页仅rail50、页面原点150,353，没有工作台sidebar空白；物理285,471点击探针trusted；返回会话sidebar恢复260，无native穿透。两张合成截图已复制至`/tmp/cwb-root-b5-os/o-e9492dfc5caebe45eb4082407112a13f.png`与`o-8bb6936b30ad46a864f8741da1e0af2f.png`。

最终active门禁fresh两客户端分别走resources→会话→打开筛选Modal→正常history back：resources恢复sidebar0/dialog0。root以Electron OS合成画面独立复验仅功能页。最后临时截图o-377cd2270e2bb610dff967b3530bd96b.png在stop后已不在run目录，未伪称落盘；结论依据root当时实际观察。最终Electron正常UI确认退出，Wayfire stop errors[]，两独立浏览器session均关闭。

## 严格清理

`/tmp/cwb-worker-b5/cleanup-evidence.json`核验最终Electron692696、Dashboard692682、primary686031均已退出，19050/19051/19052/19054全部关闭；原首轮Electron687200与Dashboard686317已在换fresh前正常退出。本批primary/probe正常SIGTERM完整shutdown成功，日志没有RuntimeShutdownError。任务0、cancel0，原probe trusted记录保存`final-probe-metrics.json`，最终Server状态保存`final-metrics.json`，没有agent claim或续行。

本批primary-token/connection.json/dashboard-password/browser-bindings/electron-state已删除，无密证据与日志保留。用户另一Electron PID681631在清理后仍存活，不属于fixture且未操作。未修改root主清单或用户CLAUDE暂存/设计图片。

macOS未测，不声称新打包或完整S7矩阵。
