# Dashboard 四栏设计依据

本轮由本机部署的 `SenseNova-Loop-9B-Preview` 提供设计草案，工程实现再按现有产品约束审查。
调用兼容 OpenAI 的本机 `/v1/chat/completions`，未使用云端模型设计或执行模型生成代码。
参考图由工程师读取后向模型提供文字描述；本轮没有声称小模型直接识别图片。

## 模型贡献与工程取舍

模型给出了图标 rail、暖白项目/最近列表、白色聊天和主工作区的分区、具体 CSS tokens，
以及 50px rail、260px sidebar、聊天 40% / 工作区 60% 的尺寸建议。
模型还提供了圆角搜索、紧凑列表、底部圆角 composer、文件/Git/历史/活动 tab 的 CSS 草案。
两次关闭 thinking 的请求直接输出 HTML/CSS，但输出均在预算处截断；不能视为可运行工程。
首轮长推导没有采用，也不保存模型原始思考。以下为采纳部分的精炼记录。

| 设计部分     | 采纳方式                                                                     |
| ------------ | ---------------------------------------------------------------------------- |
| 左 rail      | 50px，图标配可访问名称；保留所有真实功能入口、主题与退出                     |
| 导航 sidebar | 暖白 `#faf9f6`，普通桌面 260px，项目/Agent/会话分区                          |
| 工作区域     | 聊天 40% / 右侧 60%，移除旧工作区 340px 上限，保留收起入口                   |
| 表面与线条   | 白色主面、浅灰 `#f3f4f6` 卡片、`#e5e7eb` 细分隔，深色使用现有主题体系        |
| 搜索         | 圆角输入，仅本地项目/会话标题过滤；不增加 URL 导航或语义搜索                 |
| 快捷卡       | 映射知识库、资源库、引擎配置、浏览器状态；不提供不存在的终端或新建页面       |
| 原生浏览器   | rail 与 sidebar 总边界严格保留共享契约的 246px；禁止布局折叠移动 native view |
| 窄屏         | 导航可收起，工作区纵向排列，所有真实操作仍可达                               |

模型原型中使用大量新图标依赖、占位状态、无交互卡片、仅用颜色指示选中等部分不直接采用。
继续复用已有 shadcn/ui Button、Badge 与内联 SVG；Agent 配置仍在中间主页面，文件/Git 仍在右区。
Dashboard 浏览器入口保持只读，原生浏览器能力、执行控制权和生命周期规则不变。

## 验证路径

用独立 fixture 加载真实共享 Workbench，预览不连接生产 Server、不创建真实项目或会话。
浏览器验证参考尺寸 1708×1065、常见桌面和 360px 窄屏，覆盖导航、搜索、主题、会话、
工作区 tabs 与收起/展开；组件回归覆盖状态不因过滤丢失和 native browser 边界。
Electron 原生页面实际合成与 OS hit testing 仍须按相关桌面验收记录处理，不以网页截图代替。

## 已集成与验收（2026-11-19）

集成入口为 `apps/web/src/workbench/Workbench.tsx`，Electron 的 `desktop.html` 和 Dashboard
的 `dashboard.html` 继续使用同一 Workbench，不另建静态 Dashboard。旧 `/demo.html` 保留参考用途。
普通导航为 50px rail + 260px sidebar；右工作区不再受原 340px 上限限制。空会话的右区提供
当前目录已加载文件名筛选，以及文件、Git、历史和刷新入口。有执行或请求记录时保留原活动面板，
尤其不会隐藏同 Agent 其他会话的未知执行核对入口。

- Web 全量 294/294 通过；最终相关回归 38/38 通过，Web TypeScript 检查通过。
- Desktop presenter / view-host / view-layer / input-shield 48/48 通过。
- 独立 Chromium fixture 实际验证：项目/会话导航、标题过滤、草稿保留、导航收起/展开、
  工作区关闭/重开及焦点返回、文件名筛选与文本预览、Git/历史 tabs、明暗主题。
- 1708×1065 浅/深色四栏；360×800 本地会话宽 310px、工作区宽 310px，纵向可滚动；
  使用生产相同 `device-detail` / `remote-workspace-shell` 包裹的远端组件在 360px 下两区宽 312px，
  在 1280px 下聊天 512px / 工作区 768px。上述页面 document 宽均不超过 viewport。
- 1280px 浏览器状态页实测 rail 50px + sidebar 196px，主区域 left = 246px；收起导航禁用。
  Dashboard 仍只有浏览器状态，不出现原生接管控制。
- 最终桌面和窄屏 axe WCAG A/AA 均 0 违规；最终重新加载后 console 无 error，未捕获异常为空。
- 截图： [浅色](../../../../assets/dashboard-model-workbench-light.png)、
  [深色](../../../../assets/dashboard-model-workbench-dark.png)、
  [360px 窄屏](../../../../assets/dashboard-model-workbench-narrow.png)。

这些浏览器验证使用临时 fixture，没有连接生产 Server 或创建真实业务数据；它们证明共享 renderer
的布局与交互，不是新的后端、打包发布或原生 Electron OS hit testing 验收。原生边界保留共享
246px 契约，并有相关单元回归；本轮未重新执行 Electron 原生合成/实际 OS 输入隔离验收。
