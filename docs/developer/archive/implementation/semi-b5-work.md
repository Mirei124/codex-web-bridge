# B5 功能导航与会话恢复

范围：移除功能栏展开/收起按钮，保留Semi拖动与separator键盘；顶层会话恢复工作台；其他功能独占中央内容。无业务发送/取消、无新状态缓存平台。

- [x] 审计route、驻留dock、来源隔离、canonical布局；modern guidance search/retrieve与Semi官方已安装源码复用。
- [x] shared/main独立sidebarVisible模式，不改变用户sidebarCollapsed/width；严格字段/CAS与代次。
- [x] ChromeClient模式切换/快速往返/编辑中切页/失败恢复回归。
- [x] 来源隔离的最近workspace route；会话入口与sidebar内部首页；功能模式隐藏sidebar和dock，保留驻留状态/active门禁。
- [x] 相关与完整Web回归、类型/格式、自审。
- [x] 新独立fixture与fresh两客户端已由root独立验收；真实native无sidebar边界与物理命中通过，严格清理完成。
- [x] 完成整个模块后按root批准24精确路径统一提交，包含root主单；保护用户CLAUDE暂存/设计图片，主单语义由root维护。

## 当前检查与验收入口

主进程controller/handlers/presenter30项、shared策略3项、client/navigation专项15项、迁移后功能页17项通过。13workspace类型通过。完整Web首轮543通过/3旧导航断言失败，旧断言在功能页点击现已隐藏sidebar，迁移为会话入口或显式路由后17相关通过；最终完整Web104文件546项通过；active门禁末项小修后9项定向与handler11项通过，全仓格式与13workspace类型exit0。

新独立/tmp/cwb-worker-b5真实RuntimeService/SQLite/HTTP，无预置execution，无agent claim/续行。19050 primary、19051 Dashboard、19052 probe、19054 Electron CDP，登录helper读取私有口令不输出。root完成独立Dashboard和Wayfire物理验收；实现者无并发桌面输入。最终production UI使用Semi2.105.0，依赖/provenance已核。主source切换测试使用相同Agent/conversation ID验证不会记忆旧route；navCollapsed/width与sidebarVisible展示模式分离。

## 最终验收与清理

root独立确认会话/功能分离、正常返回恢复；最终两客户端resources→会话→筛选Modal→history back后sidebar0/dialog0。原生browser只rail50，页面实际原点150,353，物理285,471命中trusted；返回会话sidebar260，无原生穿透。最终Electron正常UI确认退出，Wayfire stop errors[]。

严格cleanup.mjs exit0，全部本批PID/19050–52/19054退出/关闭，zero execution/cancel，Server正常shutdown成功；私有凭据/绑定/Electron状态删除，cleanup-evidence.json和final metrics保留。用户Electron681631仍存活且未操作。前两张OS截图已保存，最终临时截图stop后消失未宣称已落盘。完整细节见[验证记录](../validation/semi-b5-validation.md)。本模块按root批准的24精确路径统一提交，包含root主单；主单语义由root维护，不包含用户CLAUDE与设计图片。
