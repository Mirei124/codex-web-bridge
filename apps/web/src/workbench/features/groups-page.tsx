import { AttachmentGroup, AttachmentShelf } from "../components/ui/attachment";
import { ReferenceAttachment } from "./path-references/mention";
import "../components/message-composer.css";
import { ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { RefreshCw, Users } from "lucide-react";
import { PendingFocusContext, revealPendingCard } from "./pending/focus";
import { OpenTabMenu } from "../components/open-tab-menu";
import { BrowserTakeoverCards } from "./pending/takeover-card";
import { type StoredPendingRequest } from "@cwb/runtime-core";
import { primaryPendingSource, requestKey } from "./pending/target";
import { AgentPauseNotice } from "./agent-pause";
import { plainGroupMessage, type Group, type GroupMessage } from "@cwb/runtime-core";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { useWorkbenchClients } from "../clients-context";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { randomId } from "../random-id";
import { executionLabels } from "./conversation";
import { knownRejection } from "./devices/client";
import { AgentAvatar } from "./agent-profile";
import { AddLocalGroupMember, ManageGroupMember } from "./group-member-management";
import { GroupRemoteMember } from "./group-remote-member";
import { ComposerMentionFloating } from "../components/composer-floating";
import { GroupPathPicker, useGroupPathPicker } from "./group-path-picker";
import { groupPathKey } from "./groups-client";
import { GroupDeliveryDetails } from "./group-delivery-details";
import { useGroupsModel } from "./groups-page-model";
import "./groups-page.css";
import { ActivityPanel } from "./requests";
interface RoutingDraft {
  expectedRevision: number;
  mode: "mentions" | "assistant";
  assistantMemberId?: string;
}
const routing = (group: Group): RoutingDraft => ({
  expectedRevision: group.revision,
  mode: group.mode,
  ...(group.assistantMemberId ? { assistantMemberId: group.assistantMemberId } : {}),
});
const summaryLabels = {
  waiting: "汇总等待所有直接目标结束",
  pending: "汇总待入队",
  active: "汇总已入队或执行中",
  unknown: "汇总结果待核对",
  completed: "已汇总",
  failed: "汇总失败",
  skipped: "未自动汇总",
};
const deliveryLabels = {
  pending: "待分派",
  dispatching: "正在确认入队",
  active: "已入队 / 执行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  unknown: "待核对",
};

type OpenGroupCronRun = (runId: string, hostId?: string) => void;
export function GroupsPage({
  onCronRun,
  onOpenGroup,
  preparePresentation,
  ...props
}: Parameters<typeof useGroupsModel>[0] & {
  onCronRun?: OpenGroupCronRun;
  onOpenGroup?(id: string): void;
  preparePresentation?: () => Promise<() => void>;
}) {
  return (
    <GroupsPageView
      model={useGroupsModel(props)}
      onCronRun={onCronRun}
      onOpenGroup={onOpenGroup}
      preparePresentation={preparePresentation}
    />
  );
}

function GroupsPageView({
  model,
  preparePresentation,
  onCronRun,
  onOpenGroup,
}: {
  model: ReturnType<typeof useGroupsModel>;
  preparePresentation?: () => Promise<() => void>;
  onCronRun?: OpenGroupCronRun;
  onOpenGroup?(id: string): void;
}) {
  const [managingGroup, setManagingGroup] = useState<string>();
  const {
    client,
    bridge,
    devices,
    snapshot,
    active,
    ready,
    selected,
    onSelect,
    onDevices,
    instanceId,
    onBrowser,
    onConfigureAgent,
    state,
    deviceState,
    busy,
    error,
    clearError,
    creating,
    setCreating,
    defaultCwd,
    create,
    setCreate,
    setRoutingDrafts,
    remoteDrafts,
    setRemoteDrafts,
    settingsUnknown,
    setSettingsUnknown,
    comparisons,
    setComparisons,
    notice,
    current,
    group,
    messageDraft,
    members,
    staleMentions,
    modeDraft,
    stableRemote,
    locked,
    settingsLocked,
    act,
    updateMessage,
    memberName,
    memberAgent,
    reload,
    send,
    checkMessage,
    control,
    proveCreate,
  } = model;
  const list = useRef<HTMLOListElement>(null),
    positions = useRef<Record<string, number>>({}),
    nearBottom = useRef(true),
    loadedGroup = useRef<string | undefined>(undefined),
    loadedList = useRef<HTMLOListElement | null>(null),
    lastSeen = useRef<Record<string, string | undefined>>({}),
    [newMessages, setNewMessages] = useState(false);
  const management = useRef<HTMLElement>(null);
  const entryBox = useRef<HTMLTextAreaElement>(null);
  const pathsId = useId();
  const pathPicker = useGroupPathPicker(bridge, instanceId, active && ready ? group?.id : undefined, members);
  const selectAt = (change: Partial<NonNullable<typeof messageDraft>>) => {
    if (!messageDraft || !pathPicker.match) return;
    const { start, end } = pathPicker.match;
    updateMessage({
      ...messageDraft,
      ...change,
      text: messageDraft.text.slice(0, start) + messageDraft.text.slice(end),
    });
    entryBox.current?.focus();
    pathPicker.close();
  };
  const pendingFocus = useContext(PendingFocusContext);
  const focusedGroup =
    pendingFocus &&
    instanceId &&
    pendingFocus.source === primaryPendingSource(instanceId) &&
    snapshot?.conversations.find(({ id }) => id === pendingFocus.conversationId)?.purpose?.groupId === group?.id
      ? group?.id
      : undefined;
  useLayoutEffect(() => {
    if (active && focusedGroup) setManagingGroup(focusedGroup);
  }, [active, pendingFocus, focusedGroup]);
  const lastMessage = current?.messages.at(-1)?.id;
  const quoted = current?.messages.find((message) => message.id === messageDraft?.quoteMessageId);
  const excerpt = quoted && plainGroupMessage(quoted);
  const quote = (message: GroupMessage, reply: boolean) => {
    if (!messageDraft || messageDraft.unknown || settingsLocked) return;
    updateMessage({
      ...messageDraft,
      quoteMessageId: message.id,
      mentions:
        reply && message.author === "member" && message.memberId && !messageDraft.mentions.includes(message.memberId)
          ? [...messageDraft.mentions, message.memberId]
          : messageDraft.mentions,
    });
  };
  const roster = [...members, ...(current?.formerMembers ?? [])];
  const summaries = new Map(current?.summaries?.map((summary) => [summary.dispatchMessageId, summary]));
  const replies = new Map(
    current?.messages.filter((message) => message.deliveryId).map((message) => [message.deliveryId, message.id]),
  );
  const publicMessages = new Map(current?.messages.map((message) => [message.id, message]));
  const jumpToReply = (id: string) => {
    const target = document.getElementById(`group-message-${id}`);
    if (!target || !list.current?.contains(target)) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
  };
  const jumpToRequest = (request: StoredPendingRequest) => {
    if (!instanceId || !group) return;
    setManagingGroup(group.id);
    const source = primaryPendingSource(instanceId);
    const panel = management.current;
    panel?.ownerDocument.defaultView?.requestAnimationFrame(() => {
      const card = Array.from(
        panel.querySelectorAll<HTMLElement>("[data-slot=confirmation][data-pending-target]"),
      ).find(
        (element) => element.dataset.pendingTarget === requestKey(request) && element.dataset.pendingSource === source,
      );
      if (card) revealPendingCard(card);
    });
  };
  useLayoutEffect(() => {
    if (!active) {
      loadedGroup.current = undefined;
      return;
    }
    if (!selected || !list.current || !current) return;
    const element = list.current;
    if (loadedGroup.current !== selected || loadedList.current !== element) {
      loadedList.current = element;
      loadedGroup.current = selected;
      element.scrollTop = positions.current[selected] ?? element.scrollHeight;
      nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
      setNewMessages(false);
    } else if (lastSeen.current[selected] !== lastMessage) {
      if (nearBottom.current) {
        element.scrollTop = element.scrollHeight;
        setNewMessages(false);
      } else setNewMessages(true);
    }
    lastSeen.current[selected] = lastMessage;
  }, [active, selected, lastMessage]);
  return (
    <section className="groups-page @container/management" hidden={!active} aria-label="群聊工作区">
      {(error || state.error) && (
        <p role="alert" className="form-error">
          {error ?? state.error}
        </p>
      )}
      {notice && (
        <p role="status" className="group-notice">
          {notice}
        </p>
      )}
      <ManagementLayout className="groups-layout">
        <ManagementNavigation className="group-directory" aria-label="群列表">
          <PanelHeader
            actions={
              <IconButton
                icon={<RefreshCw />}
                label="读取群聊状态"
                disabled={busy || !ready}
                onClick={() => void act(reload)}
              />
            }
          >
            <h1>群聊</h1>
          </PanelHeader>
          <Button
            className="group-create-action"
            size="sm"
            type="button"
            disabled={locked}
            onClick={() => {
              setCreating(true);
              onSelect(undefined);
              clearError();
            }}
          >
            新建群聊
          </Button>
          {state.groups.length === 0 && <p className="muted">还没有群聊。可先建空群，再添加远端成员。</p>}
          <ul>
            {state.groups.map((value) => {
              const row = (
                <Button
                  type="button"
                  variant={selected === value.id ? "secondary" : "ghost"}

                  disabled={busy}
                  onClick={() => {
                    onSelect(value.id);
                    setCreating(false);
                    clearError();
                  }}
                >
                  {value.name}
                  {value.paused ? " · 已暂停" : ""}
                </Button>
              );
              return (
                <li key={value.id}>
                  {onOpenGroup && !busy ? <OpenTabMenu open={() => onOpenGroup(value.id)}>{row}</OpenTabMenu> : row}
                </li>
              );
            })}
          </ul>
        </ManagementNavigation>
        {creating ? (
          <form
            className="group-create"
            aria-label="新建群聊"
            onSubmit={(event) => {
              event.preventDefault();
              if (create.unknown) return;
              if (
                Object.values(create.members).some(
                  (member) => snapshot?.agents.find((agent) => agent.id === member.agentId)?.archived,
                )
              )
                return;
              const intent = { id: create.id, name: create.name.trim(), members: Object.values(create.members) };
              void act(async () => {
                try {
                  await bridge.createGroup(intent);
                } catch (failure) {
                  if (!knownRejection(failure)) setCreate((existing) => ({ ...existing, unknown: intent }));
                  throw failure;
                }
                setCreate((existing) => ({ ...existing, unknown: intent }));
                await proveCreate(intent);
              });
            }}
          >
            <h2>新建群聊</h2>
            <fieldset disabled={locked || !!create.unknown}>
              <legend>群与本机成员</legend>
              <Label htmlFor="group-name">群名称</Label>
              <Input
                id="group-name"
                required
                maxLength={200}
                value={create.name}
                onChange={(event) => setCreate({ ...create, name: event.target.value })}
              />
              <p className="muted">可先创建群，再添加本机或远端成员。</p>
              {snapshot?.agents
                .filter((agent) => !agent.archived || !!create.members[agent.id])
                .map((agent) => {
                  const member = create.members[agent.id],
                    checkboxId = `group-create-${agent.id}`;
                  return (
                    <div className="group-create-member" key={agent.id}>
                      <div className="group-check">
                        <input
                          id={checkboxId}
                          type="checkbox"
                          checked={!!member}
                          onChange={(event) =>
                            setCreate((existing) => {
                              const next = { ...existing, members: { ...existing.members } };
                              if (event.target.checked && !agent.archived)
                                next.members[agent.id] = {
                                  id: randomId(),
                                  agentId: agent.id,
                                  conversationId: randomId(),
                                  cwd: defaultCwd,
                                };
                              else delete next.members[agent.id];
                              return next;
                            })
                          }
                        />
                        <Label htmlFor={checkboxId}>
                          {agent.name ?? agent.id} · {agent.engine}
                          {agent.archived ? " · 已归档" : ""}
                        </Label>
                      </div>
                      {member && (
                        <div>
                          <Label htmlFor={`${checkboxId}-alias`}>群内别名 · {agent.name ?? agent.id}</Label>
                          <Input
                            id={`${checkboxId}-alias`}
                            value={member.alias ?? ""}
                            maxLength={100}
                            onChange={(event) =>
                              setCreate((existing) => ({
                                ...existing,
                                members: {
                                  ...existing.members,
                                  [agent.id]: {
                                    ...existing.members[agent.id]!,
                                    alias: event.target.value || undefined,
                                  },
                                },
                              }))
                            }
                          />
                          <Label htmlFor={`${checkboxId}-cwd`}>成员工作目录 · {agent.name ?? agent.id}</Label>
                          <Input id={`${checkboxId}-cwd`} required readOnly value={member.cwd} />
                          <Button
                            type="button"
                            variant="outline"

                            onClick={() =>
                              void act(async () => {
                                const cwd = await bridge.chooseDirectory();
                                if (cwd)
                                  setCreate((existing) => ({
                                    ...existing,
                                    members: {
                                      ...existing.members,
                                      [agent.id]: { ...existing.members[agent.id]!, cwd },
                                    },
                                  }));
                              })
                            }
                          >
                            选择成员目录 · {agent.name ?? agent.id}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </fieldset>
            <Button
              type="submit"
              disabled={
                locked ||
                !!create.unknown ||
                Object.values(create.members).some(
                  (member) => !member.cwd || snapshot?.agents.find((agent) => agent.id === member.agentId)?.archived,
                )
              }
            >
              创建群聊
            </Button>
            {create.unknown && (
              <div role="status">
                <p>创建结果未确认，草稿和所有身份保持不变，不会再次创建。</p>
                <Button type="button" disabled={locked} onClick={() => void act(() => proveCreate(create.unknown!))}>
                  核对原群创建结果
                </Button>
              </div>
            )}
          </form>
        ) : group && current && messageDraft ? (
          <div className="group-workspace" data-management-open={managingGroup === group.id || undefined}>
            <section className="group-thread" aria-labelledby="group-title">
              <PanelHeader
                className="group-thread-header"
                actions={
                  <IconButton
                    icon={<Users />}
                    label="群成员与设置"
                    aria-expanded={managingGroup === group.id}
                    onClick={() => setManagingGroup(managingGroup === group.id ? undefined : group.id)}
                  />
                }
              >
                <h2 id="group-title">{group.name}</h2>
                <span className="group-thread-meta">
                  {members.length} 位成员 · {group.mode === "assistant" ? "助理分派" : "仅@"}
                </span>
              </PanelHeader>
              <ol
                ref={list}
                className="group-messages"
                aria-label="群消息记录"
                tabIndex={0}
                onScroll={() => {
                  if (!active || !list.current) return;
                  positions.current[group.id] = list.current.scrollTop;
                  nearBottom.current =
                    list.current.scrollHeight - list.current.scrollTop - list.current.clientHeight < 80;
                  if (nearBottom.current) setNewMessages(false);
                }}
              >
                {current.messages.map((message) => {
                  const forwarded = current.deliveries.some(
                      (delivery) =>
                        delivery.triggerMessageId === message.id && delivery.source === "assistant-dispatch",
                    ),
                    original = forwarded ? publicMessages.get(message.causeMessageId ?? "") : undefined;
                  const interrupted = message.steeringDeliveryId
                    ? publicMessages.get(message.causeMessageId ?? "")
                    : undefined;
                  const summary = summaries.get(message.id);
                  const cronDelivery =
                    message.cronSource &&
                    current.deliveries.find((delivery) => delivery.triggerMessageId === message.id);
                  const cronHost =
                    cronDelivery && roster.find((member) => member.id === cronDelivery.memberId)?.remote?.hostId;
                  const authorMember = roster.find((member) => member.id === message.memberId);
                  const authorAgent = memberAgent(authorMember);
                  return (
                    <li key={message.id} id={`group-message-${message.id}`} tabIndex={-1} data-author={message.author}>
                      <header>
                        <div className="group-author-byline">
                          {message.author === "member" && (
                            <AgentAvatar
                              size="small"
                              agent={
                                authorAgent ?? {
                                  name: message.authorName ?? authorMember?.alias ?? authorMember?.agentId,
                                }
                              }
                            />
                          )}
                          {message.author === "user" ? (
                            <strong>你</strong>
                          ) : message.author === "system" ? (
                            <strong>系统</strong>
                          ) : (
                            <details>
                              <summary>
                                {message.authorName ??
                                  memberName(roster.find((member) => member.id === message.memberId))}
                              </summary>
                              当前成员 · {memberName(roster.find((member) => member.id === message.memberId))}
                              {current.formerMembers?.some((member) => member.id === message.memberId)
                                ? "（已离群）"
                                : ""}
                            </details>
                          )}
                        </div>
                        <span>
                          #{message.sequence}
                          {original ? ` · 转交原消息 #${original.sequence}` : ""}
                          {message.steeringDeliveryId &&
                            ` · 公开插话${interrupted ? ` · 原消息 #${interrupted.sequence}` : ""}`}
                        </span>
                      </header>
                      {message.mentions.length > 0 && (
                        <p className="group-mentions">
                          @{" "}
                          {message.mentions
                            .map((id) => memberName(roster.find((member) => member.id === id)))
                            .join("、")}
                        </p>
                      )}
                      {message.quote && (
                        <blockquote className="group-quote">
                          <strong>
                            {message.quote.authorName} · #{message.quote.sequence}
                          </strong>
                          <div>
                            {message.quote.text}
                            {message.quote.truncated ? "…" : ""}
                          </div>
                        </blockquote>
                      )}
                      <div className="group-message-text">{original?.text ?? message.text}</div>
                      {message.cronSource && onCronRun && (
                        <Button
                          type="button"
                          variant="ghost"

                          size="sm"
                          onClick={() => onCronRun(message.cronSource!.runId, cronHost)}
                        >
                          查看该次计划运行
                        </Button>
                      )}
                      {message.author !== "system" && (
                        <div className="group-message-actions">
                          <Button
                            type="button"
                            variant="ghost"

                            size="sm"
                            disabled={settingsLocked || !!messageDraft.unknown}
                            aria-label={`回复消息 #${message.sequence}`}
                            onClick={() => quote(message, true)}
                          >
                            回复
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"

                            size="sm"
                            disabled={settingsLocked || !!messageDraft.unknown}
                            aria-label={`引用消息 #${message.sequence}`}
                            onClick={() => quote(message, false)}
                          >
                            引用
                          </Button>
                        </div>
                      )}
                      {message.authorCwd && <p className="field-hint">执行目录 · {message.authorCwd}</p>}
                      <ul className="group-delivery-status">
                        {current.deliveries
                          .filter((delivery) => delivery.triggerMessageId === message.id)
                          .map((delivery) => {
                            const member = roster.find((value) => value.id === delivery.memberId);
                            const remote = member?.remote;
                            const cached = remote && deviceState.workspaces[remote.hostId];
                            const remoteConnected =
                              !!remote &&
                              deviceState.states[remote.hostId]?.phase === "connected" &&
                              deviceState.states[remote.hostId]?.runtime?.instanceId === remote.instanceId;
                            const deviceSnapshot = remote
                              ? cached?.target.instanceId === remote.instanceId
                                ? cached?.snapshot
                                : undefined
                              : snapshot;
                            const execution = deviceSnapshot?.executions.find(
                              (value) =>
                                value.id === delivery.executionId &&
                                value.conversationId === (delivery.conversationId ?? member?.conversationId),
                            );
                            const replyId = replies.get(delivery.id);
                            const localRequest =
                              !remote &&
                              snapshot?.pending.find((request) => request.executionId === delivery.executionId);
                            const waiting =
                              delivery.state === "pending" &&
                              (current.group.paused
                                ? "群已暂停，恢复后继续"
                                : member?.paused
                                  ? "成员已暂停，恢复后继续"
                                  : member?.remote && deviceState.states[member.remote.hostId]?.phase !== "connected"
                                    ? "执行设备离线，重连后继续"
                                    : undefined);
                            return (
                              <li key={delivery.id}>
                                <span>
                                  {delivery.source === "assistant-summary" ? "汇总 · " : ""}
                                  {memberName(member)} ·{" "}
                                  {delivery.state === "active" &&
                                  execution &&
                                  ["queued", "running", "retrying", "configuration-blocked", "paused"].includes(
                                    execution.status,
                                  )
                                    ? executionLabels[execution.status]
                                    : deliveryLabels[delivery.state]}
                                </span>
                                {waiting && !delivery.error && <p className="field-hint">{waiting}</p>}
                                {delivery.error &&
                                  ["pending", "unknown", "failed", "cancelled"].includes(delivery.state) && (
                                    <p className="form-error">{delivery.error}</p>
                                  )}
                                {delivery.requests?.pendingInput && <span> · 待你回答</span>}
                                {delivery.requests?.answeredInput && <span> · 已回答</span>}
                                {delivery.requests?.pendingApproval && <span> · 待审批</span>}
                                {localRequest && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"

                                    onClick={() => jumpToRequest(localRequest)}
                                  >
                                    打开本轮待办
                                  </Button>
                                )}
                                {replyId && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"

                                    onClick={() => jumpToReply(replyId)}
                                  >
                                    查看回复
                                  </Button>
                                )}
                                <GroupDeliveryDetails
                                  delivery={delivery}
                                  member={member}
                                  bridge={bridge}
                                  devices={devices}
                                  ready={active && ready}
                                  instanceId={instanceId}
                                  remoteConnected={remoteConnected}
                                  snapshot={deviceSnapshot}
                                  steering={current.steering ?? []}
                                  reload={reload}
                                />
                                {member?.remote && ["active", "unknown", "dispatching"].includes(delivery.state) && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"

                                    onClick={() =>
                                      onDevices(
                                        member.remote!.hostId,
                                        delivery.conversationId ?? member.conversationId,
                                        group.name,
                                        group.id,
                                        member.remote!.instanceId,
                                      )
                                    }
                                  >
                                    到设备处理执行/授权
                                  </Button>
                                )}
                              </li>
                            );
                          })}
                      </ul>
                      {summary && (
                        <div>
                          <span>
                            {summaryLabels[summary.state]}
                            {summary.reason ? ` · ${summary.reason}` : ""}
                          </span>
                          {summary.replyMessageId && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"

                              onClick={() => jumpToReply(summary.replyMessageId!)}
                            >
                              查看汇总
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              {current.messages.length === 0 && (
                <p className="group-empty">还没有消息。勾选成员后发送以显式@；正文中的@不触发路由。</p>
              )}
              {newMessages && (
                <Button
                  type="button"
                  variant="outline"

                  className="group-new-messages"
                  onClick={() => {
                    if (list.current) {
                      list.current.scrollTop = list.current.scrollHeight;
                      nearBottom.current = true;
                      positions.current[group.id] = list.current.scrollTop;
                      setNewMessages(false);
                    }
                  }}
                >
                  有新消息，跳到最新
                </Button>
              )}
              <form
                className="group-composer message-composer-card"
                aria-label="发送群消息"
                onSubmit={(event) => {
                  event.preventDefault();
                  send();
                }}
              >
                <fieldset disabled={settingsLocked || !!messageDraft.unknown}>
                  <legend>显式@成员</legend>
                  <div className="group-member-targets">
                    {members.map((member) => (
                      <div className="group-check" key={member.id}>
                        <input
                          id={`group-mention-${member.id}`}
                          type="checkbox"
                          checked={messageDraft.mentions.includes(member.id)}
                          onChange={(event) =>
                            updateMessage({
                              ...messageDraft,
                              mentions: event.target.checked
                                ? [...messageDraft.mentions, member.id]
                                : messageDraft.mentions.filter((id) => id !== member.id),
                            })
                          }
                        />
                        <Label htmlFor={`group-mention-${member.id}`}>{memberName(member)}</Label>
                      </div>
                    ))}
                  </div>
                  {staleMentions.map((id) => (
                    <div key={id} role="status">
                      原收件人已离群 · {memberName(roster.find((member) => member.id === id))}
                      <Button
                        type="button"
                        variant="ghost"

                        onClick={() =>
                          updateMessage({
                            ...messageDraft,
                            mentions: messageDraft.mentions.filter((memberId) => memberId !== id),
                          })
                        }
                      >
                        移除旧 @
                      </Button>
                    </div>
                  ))}
                  {messageDraft.quoteMessageId && (
                    <div className="group-quote">
                      {excerpt ? (
                        <>
                          <strong>
                            引用 #{excerpt.sequence} · {excerpt.authorName}
                          </strong>
                          <div>
                            {excerpt.text}
                            {excerpt.truncated ? "…" : ""}
                          </div>
                        </>
                      ) : (
                        <strong>原引用待核对</strong>
                      )}
                      <Button
                        type="button"
                        variant="ghost"

                        size="sm"
                        onClick={() =>
                          updateMessage({
                            ...messageDraft,
                            quoteMessageId: undefined,
                          })
                        }
                      >
                        移除引用
                      </Button>
                    </div>
                  )}
                  <Label htmlFor="group-message-text">群消息</Label>
                  <textarea
                    id="group-message-text"
                    ref={entryBox}
                    aria-controls={pathPicker.match ? pathsId : undefined}
                    required={!messageDraft.paths.length}
                    maxLength={1000000}
                    value={messageDraft.text}
                    aria-describedby="group-send-hint"
                    onChange={(event) => {
                      updateMessage({ ...messageDraft, text: event.target.value });
                      pathPicker.update(event.target.value, event.target.selectionStart);
                    }}
                    onSelect={(event) =>
                      pathPicker.update(event.currentTarget.value, event.currentTarget.selectionStart)
                    }
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (pathPicker.match && ["ArrowDown", "Enter", "Escape"].includes(event.key) && !event.shiftKey) {
                        event.preventDefault();
                        if (event.key === "Escape") pathPicker.close();
                        else pathPicker.focusFirst();
                        return;
                      }
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing &&
                        event.keyCode !== 229
                      ) {
                        event.preventDefault();
                        send();
                      }
                    }}
                  />
                  {pathPicker.match && entryBox.current && (
                    <ComposerMentionFloating
                      anchor={entryBox.current}
                      preparePresentation={preparePresentation}
                      close={(restore) => {
                        pathPicker.close();
                        if (restore) entryBox.current?.focus();
                      }}
                    >
                      <GroupPathPicker
                        id={pathsId}
                        picker={pathPicker}
                        members={members}
                        memberName={memberName}
                        mention={(member) =>
                          selectAt({
                            mentions: [...new Set([...messageDraft.mentions, member.id])],
                          })
                        }
                        reference={(entry) => {
                          if (messageDraft.paths.length >= 20) return;
                          const paths = messageDraft.paths.some((value) => groupPathKey(value) === groupPathKey(entry))
                            ? messageDraft.paths
                            : [...messageDraft.paths, entry];
                          selectAt({ paths });
                        }}
                        close={() => {
                          pathPicker.close();
                          entryBox.current?.focus();
                        }}
                      />
                    </ComposerMentionFloating>
                  )}
                  {messageDraft.paths.length > 0 && (
                    <AttachmentShelf>
                      <AttachmentGroup asChild>
                        <ul aria-label="群消息路径引用">
                          {messageDraft.paths.map((entry) => {
                            const target = members.find(
                              (value) => value.id === entry.memberId && value.conversationId === entry.conversationId,
                            );
                            return (
                              <ReferenceAttachment
                                key={groupPathKey(entry)}
                                label={`${entry.kind === "directory" ? "目录" : "文件"} · ${entry.path} · ${target ? memberName(target) : "原成员会话已变化"}`}
                                removeLabel={`移除路径引用 ${entry.path}`}
                                remove={() =>
                                  updateMessage({
                                    ...messageDraft,
                                    paths: messageDraft.paths.filter(
                                      (value) => groupPathKey(value) !== groupPathKey(entry),
                                    ),
                                  })
                                }
                              />
                            );
                          })}
                        </ul>
                      </AttachmentGroup>
                    </AttachmentShelf>
                  )}
                </fieldset>
                <p id="group-send-hint" className="muted">
                  勾选或选择成员才是显式@。选择路径不改变收件人。
                  {staleMentions.length > 0
                    ? "请先移除已不可用的成员，再发送。"
                    : messageDraft.mentions.length > 0
                      ? "发送给 " +
                        messageDraft.mentions
                          .map((id) => memberName(members.find((member) => member.id === id)))
                          .join("、") +
                        "。"
                      : group.mode === "assistant"
                        ? members.some((member) => member.id === group.assistantMemberId)
                          ? `未勾选时交给群助理 ${memberName(members.find((member) => member.id === group.assistantMemberId))}；普通成员回复不会再次唤醒助理。`
                          : "未勾选且没有可用群助理时，仅保存消息。"
                        : "未勾选时只保存消息，不执行成员。"}{" "}
                  Enter发送，Shift+Enter换行。
                  {group.rounds?.manualPaused ? "当前手动暂停，消息仍可保存，已入队继续。" : ""}
                </p>
                {messageDraft.unknown ? (
                  <div role="status">
                    <p>发送结果未确认，保留原消息身份；核对只读取，不会重发。</p>
                    <Button type="button" disabled={locked} onClick={checkMessage}>
                      核对原消息
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="submit"
                    disabled={
                      settingsLocked ||
                      staleMentions.length > 0 ||
                      (!messageDraft.text.trim() && !messageDraft.paths.length)
                    }
                  >
                    发送群消息
                  </Button>
                )}
              </form>
            </section>
            <aside
              ref={management}
              className="group-management"
              aria-label="群成员与设置"
              hidden={managingGroup !== group.id}
            >
              <details open>
                <summary>成员与运行状态</summary>
                <ul>
                  {members.map((member) => {
                    const agent = memberAgent(member);
                    return (
                      <li key={member.id}>
                        <div className="group-author-byline">
                          <AgentAvatar agent={agent ?? { name: member.alias ?? member.agentId }} />
                          <strong>{memberName(member)}</strong>
                        </div>
                        {member.duty && <p className="field-hint">{member.duty}</p>}
                        {member.paused && <p className="field-hint">本群已暂停接单</p>}
                        <ManageGroupMember
                          key={member.id + member.conversationId}
                          group={group}
                          member={member}
                          displayName={member.alias ?? agent?.name ?? member.agentId}
                          bridge={bridge}
                          devices={devices}
                          target={
                            member.remote && deviceState.states[member.remote.hostId]?.phase === "connected"
                              ? deviceState.workspaces[member.remote.hostId]?.target
                              : undefined
                          }
                          deliveries={current.deliveries}
                          run={act}
                          reload={reload}
                          busy={locked}
                        />
                        <AgentPauseNotice
                          agent={agent}
                          onConfigure={onConfigureAgent && ((id) => onConfigureAgent(id, member.remote?.hostId))}
                        />
                        <p className="muted">
                          {member.remote
                            ? `远端绑定：${{ ready: "已确认", unknown: "待核对", creating: "登记中", rejected: "未接受" }[member.remote.state]}`
                            : "本机专用群会话"}
                        </p>
                        {member.remote?.error && <p className="form-error">{member.remote.error}</p>}
                        {member.remote?.outboxError && (
                          <p className="form-error">工具消息同步：{member.remote.outboxError}</p>
                        )}
                        {!member.remote && onBrowser && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"

                            onClick={() => onBrowser(member.agentId)}
                          >
                            查看浏览器
                          </Button>
                        )}
                        {member.remote && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"

                              onClick={() =>
                                onDevices(member.remote!.hostId, member.conversationId, group.name, group.id)
                              }
                            >
                              到设备处理执行/授权
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"

                              disabled={locked}
                              onClick={() =>
                                void act(async () => {
                                  await bridge.reconcileRemoteGroupMember({ groupId: group.id, memberId: member.id });
                                  await reload();
                                })
                              }
                            >
                              核对成员绑定
                            </Button>
                            {member.remote.state === "rejected" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"

                                disabled={locked}
                                onClick={() =>
                                  setRemoteDrafts((existing) => ({
                                    ...existing,
                                    [group.id]: {
                                      id: member.id,
                                      conversationId: member.conversationId,
                                      hostId: member.remote!.hostId,
                                      agentId: member.agentId,
                                    },
                                  }))
                                }
                              >
                                重选此成员目录
                              </Button>
                            )}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
              <details open>
                <summary>回复模式与派发</summary>
                <section className="group-settings-section">
                  <h3>自动协作额度</h3>
                  <progress max={50} value={group.rounds?.used ?? 0} aria-label="自动协作回合" />
                  <p>{group.rounds?.used ?? 0} / 50 回合</p>
                  <p>
                    {group.rounds?.manualPaused ? "手动暂停后续派发，已入队继续。" : "未手动暂停。"}
                    {group.rounds?.limitPaused ? "自动回合额度用完，后续自动回复暂停。" : ""}
                  </p>
                  <p className="muted">真人新消息重置自动额度并解除上限暂停，保留手动暂停；真人显式@不扣额度。</p>
                  <Button
                    type="button"
                    variant="outline"

                    disabled={settingsLocked}
                    onClick={() => control("pause")}
                  >
                    {group.rounds?.manualPaused ? "解除手动暂停" : "暂停后续派发"}
                  </Button>
                  {group.rounds?.limitPaused && (
                    <>
                      <Button
                        type="button"
                        disabled={settingsLocked || !!group.rounds.manualPaused}
                        onClick={() => control("continue")}
                      >
                        继续自动协作，增加50回合
                      </Button>
                      {group.rounds.manualPaused && <p className="muted">先恢复手动暂停，再增加自动额度。</p>}
                    </>
                  )}
                  <form
                    aria-label="群回复模式"
                    onSubmit={(event) => {
                      event.preventDefault();
                      control("routing");
                    }}
                  >
                    <fieldset disabled={settingsLocked}>
                      <legend>后续新消息的回复模式</legend>
                      <Label htmlFor="group-routing">回复模式</Label>
                      <select
                        id="group-routing"
                        value={modeDraft!.mode}
                        onChange={(event) =>
                          setRoutingDrafts((existing) => ({
                            ...existing,
                            [group.id]: {
                              ...modeDraft!,
                              mode: event.target.value as "mentions" | "assistant",
                              assistantMemberId:
                                event.target.value === "assistant" ? modeDraft!.assistantMemberId : undefined,
                            },
                          }))
                        }
                      >
                        <option value="mentions">仅@</option>
                        <option value="assistant">助理分派</option>
                      </select>
                      {modeDraft!.mode === "assistant" && (
                        <>
                          <Label htmlFor="group-assistant">群助理</Label>
                          <select
                            id="group-assistant"
                            required
                            value={modeDraft!.assistantMemberId ?? ""}
                            onChange={(event) =>
                              setRoutingDrafts((existing) => ({
                                ...existing,
                                [group.id]: { ...modeDraft!, assistantMemberId: event.target.value },
                              }))
                            }
                          >
                            <option value="">选择本群成员</option>
                            {members.map((member) => (
                              <option key={member.id} value={member.id}>
                                {memberName(member)}
                              </option>
                            ))}
                          </select>
                        </>
                      )}
                    </fieldset>
                    <Button
                      type="submit"
                      disabled={
                        settingsLocked ||
                        !!comparisons[group.id] ||
                        (modeDraft!.mode === "assistant" && !modeDraft!.assistantMemberId)
                      }
                    >
                      保存回复模式
                    </Button>
                  </form>
                  {settingsUnknown[group.id] && (
                    <div role="status">
                      <p>设置结果未确认，先读取并比较当前设置，不会重发设置请求。</p>
                      <Button
                        type="button"
                        disabled={locked}
                        onClick={() =>
                          void act(async () => {
                            const value = await client.reload(group.id);
                            if (value) setComparisons((existing) => ({ ...existing, [group.id]: value.group }));
                          })
                        }
                      >
                        读取当前群设置核对
                      </Button>
                    </div>
                  )}
                  {comparisons[group.id] && (
                    <div className="group-comparison" role="status">
                      <p>
                        已读取版本 {comparisons[group.id].revision}：
                        {comparisons[group.id].mode === "assistant" ? "助理分派" : "仅@"}，
                        {comparisons[group.id].rounds?.manualPaused ? "手动暂停" : "未手动暂停"}。当前设置草稿已保留。
                      </p>
                      <Button
                        type="button"
                        disabled={locked}
                        onClick={() => {
                          setRoutingDrafts((existing) => ({
                            ...existing,
                            [group.id]: { ...modeDraft!, expectedRevision: comparisons[group.id].revision },
                          }));
                          setComparisons((existing) => {
                            const next = { ...existing };
                            delete next[group.id];
                            return next;
                          });
                          setSettingsUnknown((existing) => ({ ...existing, [group.id]: false }));
                        }}
                      >
                        已比较，保留模式草稿
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"

                        disabled={locked}
                        onClick={() => {
                          setRoutingDrafts((existing) => ({ ...existing, [group.id]: routing(comparisons[group.id]) }));
                          setComparisons((existing) => {
                            const next = { ...existing };
                            delete next[group.id];
                            return next;
                          });
                          setSettingsUnknown((existing) => ({ ...existing, [group.id]: false }));
                        }}
                      >
                        采用读取到的设置
                      </Button>
                    </div>
                  )}
                </section>
              </details>
              <details>
                <summary>本机执行与授权</summary>
                <BrowserTakeoverCards
                  source={instanceId ? primaryPendingSource(instanceId) : undefined}
                  active={active}
                  groupId={group.id}
                />
                <ActivityPanel
                  label="本群本机执行与授权"
                  source={instanceId ? primaryPendingSource(instanceId) : undefined}
                  responseOwner={bridge}
                  focusRequests={active && managingGroup === group.id}
                  offline={!ready}
                  onContinueConfiguration={async (id) => {
                    await bridge.continueConfigurationConflict(id);
                  }}
                  conversations={snapshot?.conversations}
                  agents={snapshot?.agents}
                  onConfigureAgent={onConfigureAgent}
                  canReconcileFor={(execution) =>
                    !!snapshot?.engines.find(
                      (engine) => engine.id === snapshot.agents.find((agent) => agent.id === execution.agentId)?.engine,
                    )?.readOnlyReconciliation
                  }
                  bridge={bridge}
                  disabled={!ready}
                  executions={
                    snapshot?.executions.filter(
                      (execution) =>
                        snapshot.conversations.some(
                          (value) => value.id === execution.conversationId && value.purpose?.groupId === group.id,
                        ) ||
                        current.deliveries.some(
                          (delivery) =>
                            !members.find((member) => member.id === delivery.memberId)?.remote &&
                            delivery.executionId === execution.id,
                        ),
                    ) ?? []
                  }
                  requests={
                    snapshot?.pending.filter(
                      (request) =>
                        snapshot.conversations.some(
                          (value) => value.id === request.conversationId && value.purpose?.groupId === group.id,
                        ) ||
                        members.some((member) => !member.remote && member.conversationId === request.conversationId),
                    ) ?? []
                  }
                />
              </details>
              <details>
                <summary>添加本机成员</summary>
                <AddLocalGroupMember
                  key={group.id}
                  group={group}
                  agents={snapshot?.agents ?? []}
                  defaultCwd={defaultCwd}
                  members={members}
                  bridge={bridge}
                  run={act}
                  reload={reload}
                  busy={locked}
                />
              </details>
              <details>
                <summary>添加远端成员</summary>
                <GroupRemoteMember
                  key={group.id}
                  groupId={group.id}
                  bridge={bridge}
                  devices={devices}
                  value={remoteDrafts[group.id] ?? stableRemote.current[group.id]}
                  onChange={(value) => setRemoteDrafts((existing) => ({ ...existing, [group.id]: value }))}
                  run={act}
                  onDone={reload}
                  busy={locked}
                  onDevices={(hostId) => onDevices(hostId)}
                />
              </details>
            </aside>
          </div>
        ) : (
          <section className="group-empty">
            <h2>选择群聊或新建</h2>
            <p>群由本机服务协调，每个成员保留独立上下文，和私聊共用原Agent队列。</p>
          </section>
        )}
      </ManagementLayout>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedGroupsPage(
  props: Omit<import("react").ComponentProps<typeof GroupsPage>, "client" | "devices">,
) {
  const { groupsClient, devicesClient } = useWorkbenchClients();
  return <GroupsPage {...props} client={groupsClient} devices={devicesClient} />;
}
