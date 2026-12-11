# 同机 Electron 浏览器

执行 Server 持有 Agent 租约、调度与操作记录。浏览器由同机 Electron 通过受信 IPC 提供；独立 Server 需要显式选择本机绑定描述符。凭据与 socket 路径仅由主进程持有。人工接管在宿主原生视图进行，Dashboard 仅展示状态。

宿主丢失后封锁后续命令并保留未知结果。按原操作核对，禁止自动重放或续行已取消的任务。独立 Server 解绑回执未知时，只有确认本地浏览器已关闭才允许提示待核对并退出。自有 Server、浏览器或展示层关闭失败时保留可重试状态，阻止创建替代宿主。

- [私有绑定协议](../../../../packages/server-connection/README.md)
- [Electron 归属和生命周期](../../../../apps/desktop/README.md)
- [范围与取舍](../product/decisions-2026-11-15.md)
- [多标签与真实 CLI 验收范围](trial-refinement.md)
- [原生视图尺寸与输入命中的待验收项](semi-unified-dock-plan.md)
