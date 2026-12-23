# 前端迁移文件清单 · 2026-12-21

[迁移计划](frontend-migration.md) · [总清单](../../../TODO.md)

基线为 `d1be383`。以 `git ls-files apps/web/src` 的结果为输入，按 [designSource 与 scanDesign](../../../scripts/design-rules.mjs) 筛选和计数。下列路径相对 [apps/web/src](../../../apps/web/src)。每份生产 TSX 和 CSS 只列一次，按最终负责清理的批次分配。跨批共用文件可以提前迁移相关部分，例如 UI02 就要清掉 UI08 和 UI09 所列文件里的输入框覆盖。剩余 89 份生产 TS 也参与扫描，本次未命中，随调用方核对。

扫描命中包括全局声明、像素、颜色和原生控件，规则会重叠。原生控件列是其中的子集。数字为起点，不能按减少的条数判定一页已完成。每批工单记录迁移、复用或保留的理由以及新文件。收尾时按当时 Git 树重新核对增删改名，不能只看这份起始清单。

| 批次                      | TSX | CSS | 原生控件 | 规则命中 |
| ------------------------- | --: | --: | -------: | -------: |
| UI01 对话主题试点         |   1 |   1 |        0 |        0 |
| UI02 消息输入             |   4 |   1 |        0 |       31 |
| UI03 发送和工具按钮       |   4 |   0 |        0 |        0 |
| UI04 输入浮层与附件       |  13 |   4 |        4 |      135 |
| UI05 消息阅读与操作       |   8 |   4 |        0 |      160 |
| UI06 审批与待处理         |   7 |   1 |        3 |       54 |
| UI07 调用轨迹             |   5 |   1 |        4 |      297 |
| UI08 会话入口与头部       |  11 |   4 |        1 |      264 |
| UI09 公共默认值与管理容器 |   6 |   5 |        0 |     2100 |
| UI10 导航与搜索           |   9 |   6 |        1 |      438 |
| UI11 标签分栏与工作区     |   9 |   2 |        3 |      253 |
| UI12 项目                 |   3 |   1 |        3 |       59 |
| UI13 Agent                |   6 |   2 |       12 |      122 |
| UI14 引擎配置             |   5 |   1 |        7 |      140 |
| UI15 资源库               |   6 |   1 |        5 |       57 |
| UI16 知识库               |   4 |   1 |        9 |      145 |
| UI17 群聊                 |   4 |   1 |       10 |      304 |
| UI18 计划任务             |   3 |   1 |        8 |       77 |
| UI19 设备                 |  10 |   2 |       12 |      167 |
| UI20 浏览器               |   2 |   2 |        1 |       56 |
| UI21 设置与本机服务       |   4 |   1 |        8 |       33 |
| UI22 Dashboard 与启动入口 |   6 |   1 |        0 |       52 |
| 合计                      | 130 |  43 |       91 |     4944 |

## UI23 逐文件核销

在 [UI23](UI23.md) 对照两个正式入口复扫。下方原清单保留迁移前的路径和分工。所有路径相对 `apps/web/src`。按文件名集合比较，同一文件迁入新目录时旧路径计移除、新路径计新增。

| 文件 | 起点 | 原路径继续使用 | 移除旧路径 | 新增路径 | 复验时 |
| ---- | ---: | -------------: | ---------: | -------: | -----: |
| TSX  |  130 |            120 |         10 |       37 |    157 |
| TS   |   89 |             89 |          0 |        4 |     93 |
| CSS  |   43 |              2 |         41 |        2 |      4 |
| 合计 |  262 |            211 |         51 |       43 |    254 |

按下面的差集逐项核对，原清单中其余路径均已纳入正式入口的导入关系和全量检查。还要单独核对源码目录外的 [Tailwind 入口](../../../apps/web/tailwind.css)。

- 原 CSS 仅保留 `workbench/tokens.css` 和 `workbench/workbench.css`。其余 41 份已移除。新增两份为 `workbench/layout/flexlayout.module.css`、`workbench/components/ui/typeset.module.css`。
- 原 `workbench/components/` 下的 `back-button`、`detail-split`、`management`、`panel` 移入 `ui/`。不再使用的 `ui/scroll-area` 和 `ui/select` 已移除。原 `workbench/features/` 下的 `execution-preferences/select` 由[模型输入](../../../apps/web/src/workbench/features/execution-preferences/popover.tsx)取代，`agent-documents/remote-page`、`devices/profile-form` 与 `workspace/sidebar` 的现行入口分别见[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)、[远端引擎配置](../../../apps/web/src/workbench/features/engine-configurations/remote-page.tsx)、[会话分栏](../../../apps/web/src/workbench/layout/conversation-dock-view.tsx)。
- 新增 TSX 全在 [workbench/components/ui](../../../apps/web/src/workbench/components/ui)。除上述四个迁入的文件外，还包括 `action-tooltip`、`attachment`、`avatar-preview`、`button-group`、`card`、`checkbox`、`code-block`、`color-classes`、`confirmation`、`context-menu`、`document-markdown`、`empty`、`field`、`field-description`、`floating-panel`、`input-group`、`item`、`message`、`message-markdown`、`native-select`、`navigation-action`、`progress`、`radio-group`、`slider`、`source-picker`、`status`、`switch`、`table`、`text-preview`、`tool-disclosure`、`trace`、`truncated-button`、`workbench-frame`。
- 新增 TS 位于 `workbench/` 下，分别是 `components/clipboard.ts`、`features/agent-profile-drafts.ts`、`features/execution-preferences/agent-options.ts` 与 `navigation/quick-navigation-shortcut.ts`。

## 逐批核对

### UI01 对话主题试点

- `workbench/components/design-provider.tsx`
- `workbench/tokens.css`

### UI02 消息输入

- `workbench/components/message-composer.css`
- `workbench/components/message-composer.tsx`
- `workbench/components/ui/input.tsx`
- `workbench/components/ui/label.tsx`
- `workbench/components/ui/textarea.tsx`

### UI03 发送和工具按钮

- `workbench/components/ui/button.tsx`
- `workbench/components/ui/icon-button.tsx`
- `workbench/components/ui/primitive-icons.tsx`
- `workbench/components/ui/tooltip.tsx`

### UI04 输入浮层与附件

- `workbench/components/composer-floating.css`
- `workbench/components/composer-floating.tsx`
- `workbench/components/ui/dropdown-menu.tsx`
- `workbench/components/ui/select.tsx`
- `workbench/features/conversation-images/images.css`
- `workbench/features/conversation-images/view.tsx`
- `workbench/features/execution-preferences/archives.tsx`
- `workbench/features/execution-preferences/control.tsx`
- `workbench/features/execution-preferences/popover.css`
- `workbench/features/execution-preferences/popover.tsx`
- `workbench/features/execution-preferences/select.tsx`
- `workbench/features/group-path-picker.tsx`
- `workbench/features/knowledge/pinned-picker.tsx`
- `workbench/features/path-references/group-tree-choice.tsx`
- `workbench/features/path-references/mention.tsx`
- `workbench/features/path-references/references.css`
- `workbench/features/path-references/tree-choice.tsx`

### UI05 消息阅读与操作

- `workbench/components/markdown-content.tsx`
- `workbench/components/ui/badge.tsx`
- `workbench/components/ui/scroll-area.tsx`
- `workbench/features/knowledge/conversation-references.tsx`
- `workbench/features/messages/exchange.css`
- `workbench/features/messages/exchange.tsx`
- `workbench/features/messages/preview-addresses.css`
- `workbench/features/messages/preview-addresses.tsx`
- `workbench/features/messages/transcript.css`
- `workbench/features/messages/transcript.tsx`
- `workbench/features/traces/message-actions.css`
- `workbench/features/traces/message-actions.tsx`

### UI06 审批与待处理

- `workbench/components/ui/dialog.tsx`
- `workbench/features/agent-pause.tsx`
- `workbench/features/pending/center.tsx`
- `workbench/features/pending/conflict-card.tsx`
- `workbench/features/pending/focus.tsx`
- `workbench/features/pending/pending.css`
- `workbench/features/pending/takeover-card.tsx`
- `workbench/features/requests.tsx`

### UI07 调用轨迹

- `workbench/features/traces/details.tsx`
- `workbench/features/traces/execution-details.tsx`
- `workbench/features/traces/round-context.tsx`
- `workbench/features/traces/view.css`
- `workbench/features/traces/view.tsx`
- `workbench/features/traces/waterfall.tsx`

### UI08 会话入口与头部

- `workbench/components/ui/tabs.tsx`
- `workbench/conversation-route.tsx`
- `workbench/features/conversation.css`
- `workbench/features/conversation.tsx`
- `workbench/features/conversation/intent-status.css`
- `workbench/features/conversation/intent-status.tsx`
- `workbench/features/conversation/remote-action-status.tsx`
- `workbench/features/devices/conversation-pane.tsx`
- `workbench/features/quick-conversation/agent-selector.tsx`
- `workbench/features/quick-conversation/directory-control.css`
- `workbench/features/quick-conversation/directory-control.tsx`
- `workbench/features/quick-conversation/page.tsx`
- `workbench/features/quick-conversation/titles.tsx`
- `workbench/layout/welcome.css`
- `workbench/welcome-route.tsx`

### UI09 公共默认值与管理容器

- `workbench/components/back-button.tsx`
- `workbench/components/detail-split.css`
- `workbench/components/detail-split.tsx`
- `workbench/components/management.css`
- `workbench/components/management.tsx`
- `workbench/components/panel.css`
- `workbench/components/panel.tsx`
- `workbench/components/workbench-icon.tsx`
- `workbench/features/primary-sources.css`
- `workbench/features/primary-sources.tsx`
- `workbench/workbench.css`

### UI10 导航与搜索

- `workbench/components/multi-filter-bar.css`
- `workbench/components/multi-filter-bar.tsx`
- `workbench/layout/resizable-navigation.css`
- `workbench/layout/resizable-navigation.tsx`
- `workbench/layout/shell.css`
- `workbench/navigation/conversation-status.css`
- `workbench/navigation/conversation-status.tsx`
- `workbench/navigation/filter-bar.tsx`
- `workbench/navigation/filter-summary.tsx`
- `workbench/navigation/filters.css`
- `workbench/navigation/quick-navigation.css`
- `workbench/navigation/quick-navigation.tsx`
- `workbench/navigation/row.tsx`
- `workbench/workbench-rail.tsx`
- `workbench/workbench-sidebar.tsx`

### UI11 标签分栏与工作区

- `workbench/components/open-tab-menu.tsx`
- `workbench/features/devices/dock.tsx`
- `workbench/features/devices/workspace-pane.tsx`
- `workbench/features/workspace/content.tsx`
- `workbench/features/workspace/dock.css`
- `workbench/features/workspace/dock.tsx`
- `workbench/features/workspace/primary-dock-pane.tsx`
- `workbench/features/workspace/sidebar.tsx`
- `workbench/layout/conversation-dock-view.tsx`
- `workbench/layout/conversation-dock.css`
- `workbench/primary-dock.tsx`

### UI12 项目

- `workbench/features/projects/conversation-project-menu.tsx`
- `workbench/features/projects/page.tsx`
- `workbench/features/projects/project-page.css`
- `workbench/features/projects/remote-page.tsx`

### UI13 Agent

- `workbench/features/agent-configuration.css`
- `workbench/features/agent-configuration.tsx`
- `workbench/features/agent-documents/remote-page.tsx`
- `workbench/features/agent-profile.css`
- `workbench/features/agent-profile.tsx`
- `workbench/features/agent-resources.tsx`
- `workbench/features/agent-settings-directory.tsx`
- `workbench/features/create-forms.tsx`

### UI14 引擎配置

- `workbench/features/engine-binding.tsx`
- `workbench/features/engine-configurations.tsx`
- `workbench/features/engine-configurations/diagnostics.tsx`
- `workbench/features/engine-configurations/remote-page.tsx`
- `workbench/features/engine-configurations/source-picker.tsx`
- `workbench/features/engine-configurations/styles.css`

### UI15 资源库

- `workbench/features/resources-page.tsx`
- `workbench/features/resources/agent-prompts.tsx`
- `workbench/features/resources/catalog.css`
- `workbench/features/resources/editor.tsx`
- `workbench/features/resources/mcp-details.tsx`
- `workbench/features/resources/mcp-import.tsx`
- `workbench/features/resources/remote-page.tsx`

### UI16 知识库

- `workbench/features/knowledge-page.tsx`
- `workbench/features/knowledge/history-panel.tsx`
- `workbench/features/knowledge/knowledge.css`
- `workbench/features/knowledge/pin-controls.tsx`
- `workbench/features/knowledge/remote-page.tsx`

### UI17 群聊

- `workbench/features/group-delivery-details.tsx`
- `workbench/features/group-member-management.tsx`
- `workbench/features/group-remote-member.tsx`
- `workbench/features/groups-page.css`
- `workbench/features/groups-page.tsx`

### UI18 计划任务

- `workbench/features/cron-page.tsx`
- `workbench/features/cron/bash-fields.tsx`
- `workbench/features/cron/layout.css`
- `workbench/features/cron/remote-page.tsx`

### UI19 设备

- `workbench/features/devices-page.tsx`
- `workbench/features/devices/bootstrap-probe.tsx`
- `workbench/features/devices/device-history.tsx`
- `workbench/features/devices/direct-form.tsx`
- `workbench/features/devices/directory-picker.tsx`
- `workbench/features/devices/host-form.tsx`
- `workbench/features/devices/install-page.tsx`
- `workbench/features/devices/layout.css`
- `workbench/features/devices/lifecycle-dialog.tsx`
- `workbench/features/devices/profile-form.tsx`
- `workbench/features/devices/workspace.css`
- `workbench/features/devices/workspace.tsx`

### UI20 浏览器

- `workbench/features/browser/layout.css`
- `workbench/features/browser/page.tsx`
- `workbench/features/browser/return-controls.css`
- `workbench/features/browser/return-controls.tsx`

### UI21 设置与本机服务

- `workbench/features/local-server/independent-page.tsx`
- `workbench/features/local-server/page.tsx`
- `workbench/features/notifications/preferences.tsx`
- `workbench/features/preferences/layout.css`
- `workbench/features/preferences/page.tsx`

### UI22 Dashboard 与启动入口

- `dashboard/app.tsx`
- `dashboard/login.css`
- `dashboard/main.tsx`
- `workbench/Workbench.tsx`
- `workbench/clients-context.tsx`
- `workbench/main.tsx`
- `workbench/workbench-content.tsx`
