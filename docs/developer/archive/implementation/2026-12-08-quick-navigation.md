# 工作台快速导航

对应[确认规格 22](../product/2026-11-24-confirmed-workbench.md)和[交付清单](2026-11-24-workbench-delivery.md)。

- [x] 在 Electron 和 Dashboard 共用工作台加入快速导航。Ctrl+K、⌘K 和功能栏入口打开同一 Semi 面板。普通输入按会话标题、项目名和 Agent 名搜索。“>”筛选现有工作台操作，沿用原导航处理。
- [x] 默认当前设备，可切全部设备。条目显示类型、设备和离线记录标记。在线时通过现有设备客户端读取已连接 Worker 的工作区，含尚未打开过工作区的 Worker。离线只检索已读取的快照。打开、切范围及输入不会连接或启动设备。
- [x] 主端和 Worker 会话、项目、Agent 目标使用原导航与详情组件。Worker 路由包含主机与实例身份，深链和离线缓存都核对原目标。定向回归覆盖相同实体 ID、Worker 真实面板落点和离线 Agent。
- [x] Electron 应用菜单登记快捷键，供原生浏览器子视图有焦点时路由回工作台。打开前等待 BrowserClient 遮挡确认，取消或销毁释放遮挡。测试覆盖键盘、中文组合输入、正常关闭及卸载后迟到的遮挡确认。
- [ ] 实机原生浏览器焦点、OS 合成遮挡和物理命中。Wayfire 识别唯一输出 NOOP-1，但 Portal 来源选择超时，未发送输入。停止报告已结束，Portal 关闭也超时。

Web 定向回归 20 组 170 项，Electron 浏览器与窗口回归 15 组 116 项通过。Web 生产构建、桌面 preload 构建、Desktop Contracts、Web 和 Electron 类型检查、变更文件格式及差异检查均通过。
