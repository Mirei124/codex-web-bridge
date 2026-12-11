# 授权管理工作区

桌面左侧提供独立“授权管理”中间整页，集中显示所有 Agent 的原生待批准请求和用户问题。
按 Agent 显式筛选，区分待批准、待回答、已发送待确认与需核对；切换导航 Agent 不修改全局
筛选。筛选隐藏卡片保留未提交回答，hidden 卡片不可见且不进入键盘 Tab 顺序。

每项显示所属 Agent、会话、原生命令/目录/网络范围与问题选项，可跳回原会话。只复用已有
受限 DesktopBridge 与服务端响应入口，不增加 renderer HTTP、文件或任意 IPC 权限。

## 已接通与保留边界

- 当前仅支持原生单次 accept/decline/cancel，以及结构化问题回答；遵循 availableDecisions。
- 本会话/永久授权、授权规则与撤销管理仍待真实作用范围实现。界面没有假生效的长期模式。
- file-change grantRoot 涉及会话目录授权，当前不支持批准，页面明确说明；仍可拒绝或取消。
- responding/submitted 保持禁用，提交不等于原生执行成功；native resolved 或终态后移除。
- unknown 不能重复批准/回答；仅对 unknown 执行提供只读历史核对，不 resume、不重放。
  对仍在进行的执行可跳回会话查看/取消，不把读取当前状态伪称原生核对成功。
- 每个回答绑定 attempt/nativeTurnId；旧卡片、RPC ID 复用和已解决请求不能回答到新执行。

授权管理没有改变当前严格串行；等待释放按 2026-11-10 用户决定暂缓。

## 验证

实现前搜索并读取 modern-web-guidance forms 指南。沿用已确认的 GuGu 中性浅深工作台与
现有 shadcn 组件、字体和主题变量；单列请求与紧凑状态筛选，未添加装饰性卡片或新色系。

完整 Web 63 项测试及三入口构建通过。新增覆盖全局 Agent 筛选、真实隐藏、回答草稿保留、
精确目标提交、只读核对、导航 Agent 不清筛选、空态与断连禁用。先前安全检查点服务33、
adapter15、存储10与桌面17项通过。

主 Agent 独立受控 HTTP 链路验收通过：第一审批等待时同 Agent 第二任务仍 queued；
错误 attempt/字符串冒充数值 RPC ID 返回409；拒绝第一项后第二项才启动；已 resolved
第一项重放409；两次 completed、pending0，SIGTERM退出0，临时数据库与 owned 服务清理。
这是受控进程 fixture 的安全集成证据，不冒充外部真实模型审批。

主 Agent 另独立复核本机 Codex 0.166 approval 能力探针：pending 时流/并行工具未结束，
hold 期间只有一次模型请求，拒绝后第二次请求并 completed，owned资源清理。

主 Agent 的真实 Electron 独立验收已通过（受控 Codex fixture，无外部模型调用）：从持久会话
触发请求后管理页显示1项；待回答筛选使审批卡片退出可访问树，清除后恢复；拒绝后请求归零，
原会话 completed/pending0；第二次单次允许亦归零。浅深主题最终 axe 扫描均为0违规、0待判断，
截图已人工视觉检查。配置页此前真实外部文件冲突链路另有独立记录。

最终构建截图：[浅色](../../../../assets/desktop-authorization-light.png)、
[深色](../../../../assets/desktop-authorization-dark.png)。最后一次拒绝后通过原生对话框确认退出，
启动器退出0、runtime.lock释放；独立profile、token、fixture包装器与工作目录已清理。
