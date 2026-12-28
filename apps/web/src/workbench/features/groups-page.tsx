import { Copy, FileCode, Info, Quote, Reply, Route, X } from "lucide-react";
import { toast } from "sonner";
import { copyWorkbenchMessage } from "../components/clipboard";
import { plainMarkdownText } from "../components/markdown-content";
import { MessageMarkdown } from "../components/ui/message-markdown";
import { MessageText } from "../components/ui/message";
import { MessageActionEntry, type MessageAction } from "../components/ui/message-action-bar";
import { Badge } from "../components/ui/badge";
import { Progress } from "../components/ui/progress";
import { Field, FieldContent } from "../components/ui/field";
import { MessageComposer, ComposerField, ComposerSendButton } from "../components/message-composer";
import { InputGroupAddon, InputGroupText } from "../components/ui/input-group";
import { MessageNotice, MessageSource } from "../components/ui/message";
import { Checkbox } from "../components/ui/checkbox";
import { NativeSelect } from "../components/ui/native-select";
import { FieldDescription } from "../components/ui/field-description";
import { ConfirmationDisclosure, ConfirmationSummary } from "../components/ui/confirmation";
import { EmptyState, FormError, ConnectionNotice } from "../components/ui/status";
import { AttachmentGroup, AttachmentShelf } from "../components/ui/attachment";
import { ReferenceAttachment } from "./path-references/mention";
import { ManagementLayout, ManagementContent } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { TooltipProvider } from "../components/ui/tooltip";
import { ActionTooltip } from "../components/ui/action-tooltip";
import { IconButton } from "../components/ui/icon-button";
import { PendingFocusContext, revealPendingCard } from "./pending/focus";
import { GroupSidebar, GroupSidebarAvatar } from "./group-sidebar";
import { GroupDetailTabs } from "./group-detail-tabs";
import { GroupHeading, GroupThreadLayout, type GroupPane } from "./group-heading";
import { GroupMessageSearch } from "./group-message-search";
import {
  continuesGroupMessage,
  groupMessageDay,
  GroupThreadAuthorDetails,
  GroupMessageQuote,
  GroupThreadMessage,
} from "./group-thread-message";
import { usePageSidebarHidden } from "../components/ui/page-sidebar";
import { GroupMemberFacts } from "./group-member-details";
import { GroupProfileEditor } from "./group-profile";
import { ItemButton, ItemContent, ItemTitle, ItemDescription } from "../components/ui/item";
import { BrowserTakeoverCards } from "./pending/takeover-card";
import { type StoredPendingRequest } from "@cwb/runtime-core";
import { primaryPendingSource, requestKey } from "./pending/target";
import { AgentPauseNotice } from "./agent-pause";
import {
  plainGroupMessage,
  type Group,
  type GroupMessage,
  type GroupDelivery,
  type GroupProfile,
  type GroupProfileUpdate,
  type GroupSidebarMember,
  type GroupSidebarPreferencesPatch,
} from "@cwb/runtime-core";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
import { ActivityPanel } from "./requests";
interface GroupReadingPosition {
  top: number;
  follow: boolean;
  hasNew: boolean;
  anchor?: { id: string; offset: number };
}

function readingAnchor(list: HTMLOListElement): GroupReadingPosition["anchor"] {
  const top = list.getBoundingClientRect().top;
  let start = 0;
  let end = list.children.length;
  while (start < end) {
    const index = Math.floor((start + end) / 2);
    if (list.children[index]!.getBoundingClientRect().bottom <= top) start = index + 1;
    else end = index;
  }
  const child = list.children[start];
  return child?.id ? { id: child.id, offset: child.getBoundingClientRect().top - top } : undefined;
}

function restoreReadingPosition(list: HTMLOListElement, position: GroupReadingPosition) {
  if (position.anchor) {
    const { id, offset } = position.anchor;
    const anchor = Array.from(list.children).find((child) => child.id === id);
    const rect = anchor?.getBoundingClientRect();
    if (rect?.height) {
      list.scrollTop += rect.top - list.getBoundingClientRect().top - offset;
      return;
    }
  }
  list.scrollTop = position.top;
}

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
    <TooltipProvider>
      <GroupsPageView
        model={useGroupsModel(props)}
        onCronRun={onCronRun}
        onOpenGroup={onOpenGroup}
        preparePresentation={preparePresentation}
      />
    </TooltipProvider>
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
  const [managementView, setManagementView] = useState<{
    groupId: string;
    tab: GroupPane;
  }>();
  const [memberView, setMemberView] = useState<{ instanceId?: string; groupId: string; memberId: string }>();
  const [memberSearch, setMemberSearch] = useState<{
    groupId: string;
    text: string;
  }>();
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
  const startCreate = () => {
    setCreating(true);
    onSelect(undefined);
    clearError();
  };
  const selectGroup = (id: string) => {
    setCreating(false);
    clearError();
    return onSelect(id);
  };
  const sidebarProfile = (member: GroupSidebarMember) => {
    const workspace = member.hostId ? deviceState.workspaces[member.hostId] : undefined;
    const source = member.hostId
      ? workspace?.target.instanceId === member.instanceId
        ? workspace?.snapshot
        : undefined
      : snapshot;
    const agent = source?.agents.find(({ id }) => id === member.agentId);
    return { name: member.name, avatar: agent?.avatar };
  };
  const pane = managementView?.groupId === group?.id ? managementView?.tab : undefined;
  const groupTab = pane === "search" || pane === "message" || pane === "execution" ? undefined : pane;
  const [detailTarget, setDetailTarget] = useState<{ instanceId?: string; groupId: string; messageId: string }>();
  const [highlighted, setHighlighted] = useState<{ groupId: string; messageId: string }>();
  const sidebarHidden = usePageSidebarHidden("groups");
  const [searchBackGroup, setSearchBackGroup] = useState<string>();
  const pendingMessageJump = useRef<{ groupId: string; messageId: string; fromSearch: boolean } | undefined>(undefined);
  const [expandedMessages, setExpandedMessages] = useState<ReadonlySet<string>>(() => new Set());
  const messageKey = (groupId: string, id: string) => JSON.stringify([instanceId, groupId, id]);
  const memberQuery = memberSearch?.groupId === group?.id ? (memberSearch?.text ?? "") : "";
  const matchesMember = (member: (typeof members)[number]) =>
    memberName(member).toLocaleLowerCase().includes(memberQuery.trim().toLocaleLowerCase());
  const sidebarEntry = state.sidebar.find(({ group: value }) => value.id === group?.id);
  const groupPreferences = sidebarEntry?.preferences;
  const memberTarget =
    memberView && memberView.instanceId === instanceId && memberView.groupId === group?.id
      ? members.find(({ id }) => id === memberView.memberId)
      : undefined;
  const groupAvatar = (name: string, avatar?: string | null, large = false) => (
    <GroupSidebarAvatar
      name={name}
      avatar={avatar}
      members={sidebarEntry?.members ?? []}
      profile={sidebarProfile}
      large={large}
    />
  );
  const saveProfile = async (id: string, profile: GroupProfileUpdate) => {
    if (!instanceId || client.getSnapshot().instanceId !== instanceId)
      throw Object.assign(Error("执行设备已切换，请重新打开群设置。"), { statusCode: 400 });
    const saved = await bridge.updateGroupProfile({ groupId: id, profile });
    if (saved.lastRequestId === profile.requestId && saved.name === profile.name && saved.avatar === profile.avatar) {
      client.acceptProfile(instanceId, id, saved, profile.expectedRevision);
      if (client.getSnapshot().instanceId === instanceId) void client.reload(id).catch(() => {});
    }
    return saved;
  };
  const readProfile = async (id: string): Promise<GroupProfile> => {
    if (!instanceId || client.getSnapshot().instanceId !== instanceId) throw Error("执行设备已切换。");
    const value = await bridge.groupProfile(id);
    client.acceptProfile(instanceId, id, value);
    return value;
  };
  const updateGroupPreferences = (id: string, patch: GroupSidebarPreferencesPatch) =>
    void act(async () => {
      if (!instanceId || client.getSnapshot().instanceId !== instanceId) return;
      await bridge.updateGroupSidebar({ groupId: id, patch });
      if (patch.archived && id === selected) {
        setManagementView(undefined);
        onSelect(undefined);
      }
      await reload();
    });
  const list = useRef<HTMLOListElement>(null),
    positions = useRef<Record<string, GroupReadingPosition>>({}),
    loadedGroup = useRef<string | undefined>(undefined),
    loadedList = useRef<HTMLOListElement | null>(null),
    lastSeen = useRef<Record<string, string | undefined>>({}),
    firstSeen = useRef<Record<string, string | undefined>>({}),
    [newMessages, setNewMessages] = useState(false);
  const management = useRef<HTMLElement>(null);
  const managementToggle = useRef<HTMLButtonElement>(null);
  const memberCount = useRef<HTMLButtonElement>(null);
  const listSearch = useRef<HTMLInputElement>(null);
  const messageSearch = useRef<HTMLInputElement>(null);
  const memberInvoker = useRef<HTMLElement | null>(null);
  const memberListScroll = useRef(0);
  const memberDetails = useRef<HTMLElement | null>(null);
  const memberSearchInput = useRef<HTMLInputElement>(null);
  const memberFocus = useRef<"detail" | "list" | undefined>(undefined);
  const returnToMembers = () => {
    memberFocus.current = "list";
    setMemberView(undefined);
  };
  useLayoutEffect(() => {
    if (groupTab !== "members") return;
    const focus = memberFocus.current;
    memberFocus.current = undefined;
    if (memberTarget && focus === "detail") {
      if (management.current) management.current.scrollTop = 0;
      memberDetails.current?.focus({ preventScroll: true });
    }
    if (!memberTarget && focus === "list") {
      if (management.current) management.current.scrollTop = memberListScroll.current;
      const source = memberInvoker.current;
      const target = source?.isConnected ? source : memberSearchInput.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
    }
  }, [groupTab, memberTarget?.id]);
  useLayoutEffect(() => {
    if (groupTab !== "members" || !memberView || memberView.groupId !== group?.id || memberTarget) return;
    setMemberView(undefined);
    memberSearchInput.current?.focus({ preventScroll: true });
  }, [groupTab, group?.id, memberView, memberTarget]);
  const invoker = useRef<HTMLElement | null>(null);
  const closeFocus = useRef(false);
  const requestedEntry = useRef<{ groupId: string; request?: { id: string; source: string } } | undefined>(undefined);
  const openManagement = (
    groupId: string,
    tab: GroupPane,
    source?: HTMLElement,
    request?: { id: string; source: string },
  ) => {
    invoker.current = source ?? null;
    requestedEntry.current = { groupId, request };
    setManagementView({ groupId, tab });
  };
  const returnToThread = (restoreFocus = true) => {
    closeFocus.current = restoreFocus;
    if (!restoreFocus) invoker.current = null;
    setMemberView(undefined);
    memberFocus.current = undefined;
    requestedEntry.current = undefined;
    setManagementView(undefined);
    setDetailTarget(undefined);
  };
  useLayoutEffect(() => {
    if (pane || !closeFocus.current) return;
    closeFocus.current = false;
    const source = invoker.current;
    invoker.current = null;
    const target = source?.isConnected && !source.matches(":disabled") ? source : managementToggle.current;
    target?.focus({ preventScroll: true });
    if (target?.ownerDocument.activeElement !== target) {
      managementToggle.current?.focus({ preventScroll: true });
      if (managementToggle.current?.ownerDocument.activeElement !== managementToggle.current)
        memberCount.current?.focus({ preventScroll: true });
    }
  }, [pane]);
  useLayoutEffect(() => {
    const panel = management.current;
    const intent = requestedEntry.current;
    const owner = panel?.ownerDocument.defaultView;
    if (!active || !pane || !panel || !owner || !intent || intent.groupId !== group?.id) return;
    requestedEntry.current = undefined;
    const frame = owner.requestAnimationFrame(() => {
      if (!panel.isConnected || panel.hidden) return;
      const target =
        intent.request &&
        Array.from(panel.querySelectorAll<HTMLElement>("[data-slot=confirmation][data-pending-target]")).find(
          (element) =>
            element.dataset.pendingTarget === intent.request?.id &&
            element.dataset.pendingSource === intent.request?.source,
        );
      if (target) revealPendingCard(target);
      else {
        panel.scrollTop = 0;
        if (pane === "search") messageSearch.current?.focus({ preventScroll: true });
        else panel.focus({ preventScroll: true });
      }
    });
    return () => owner.cancelAnimationFrame(frame);
  }, [active, group?.id, pane, managementView]);
  const entryBox = useRef<HTMLTextAreaElement>(null);
  const pathsId = useId();
  const managementId = useId();
  const titleId = useId();
  const formId = useId();
  const messageFieldId = useId();
  const sendHintId = useId();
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
    if (!active || !focusedGroup) return;
    invoker.current = null;
    requestedEntry.current = undefined;
    setManagementView({ groupId: focusedGroup, tab: "collaboration" });
  }, [active, pendingFocus, focusedGroup]);
  useLayoutEffect(() => {
    const intent = state.detailIntent;
    if (
      active &&
      ready &&
      selected &&
      intent?.instanceId === instanceId &&
      intent?.groupId === selected &&
      client.takeDetail(intent)
    )
      openManagement(selected, intent.tab);
  }, [active, ready, selected, instanceId, state.detailIntent, client]);
  useEffect(() => {
    if (!highlighted) return;
    const timer = setTimeout(() => setHighlighted(undefined), 1600);
    return () => clearTimeout(timer);
  }, [highlighted]);
  const firstMessage = current?.messages[0]?.id;
  const lastMessage = current?.messages.at(-1)?.id;
  const readingKey = selected ? JSON.stringify([instanceId, selected]) : undefined;
  const hasCurrent = !!current;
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
    entryBox.current?.focus();
  };
  const roster = [...members, ...(current?.formerMembers ?? [])];
  const activeDeliveries =
    current?.deliveries.filter(
      ({ state, requests }) =>
        state === "pending" ||
        state === "dispatching" ||
        state === "active" ||
        state === "unknown" ||
        requests?.pendingInput ||
        requests?.pendingApproval,
    ) ?? [];
  const summaries = new Map(current?.summaries?.map((summary) => [summary.dispatchMessageId, summary]));
  const replies = new Map(
    current?.messages.filter((message) => message.deliveryId).map((message) => [message.deliveryId, message.id]),
  );
  const publicMessages = new Map(current?.messages.map((message) => [message.id, message]));
  const requestMessageJump = (messageId: string, backToLatest: boolean) => {
    if (!group || !publicMessages.has(messageId)) return;
    pendingMessageJump.current = { groupId: group.id, messageId, fromSearch: backToLatest };
    setExpandedMessages((prior) => new Set(prior).add(messageKey(group.id, messageId)));
    if (backToLatest) {
      setSearchBackGroup(group.id);
      returnToThread(false);
    }
  };
  const jumpToReply = (messageId: string) => requestMessageJump(messageId, pane === "execution");
  const jumpFromSearch = (messageId: string) => requestMessageJump(messageId, true);
  const jumpFromQuote = (messageId: string) => requestMessageJump(messageId, true);
  useLayoutEffect(() => {
    const requested = pendingMessageJump.current;
    if (!requested || (requested.fromSearch && pane)) return;
    pendingMessageJump.current = undefined;
    const element = list.current;
    if (!group || requested.groupId !== group.id || !element) return;
    const target = Array.from(element.children).find(
      (child): child is HTMLLIElement => child.id === `group-message-${requested.messageId}`,
    );
    if (!target) return;
    target.focus({ preventScroll: true });
    setHighlighted({ groupId: group.id, messageId: requested.messageId });
    const oversized = target.getBoundingClientRect().height > element.clientHeight;
    target.scrollIntoView?.({ block: oversized ? "start" : "nearest" });
    if (requested.fromSearch && readingKey) {
      positions.current[readingKey] = {
        top: element.scrollTop,
        follow: false,
        hasNew: false,
        anchor: readingAnchor(element),
      };
    }
  }, [pane, group?.id, readingKey, expandedMessages]);
  const backToGroups = () => {
    const target = listSearch.current;
    if (!target) return;
    if (pane) {
      invoker.current = target;
      returnToThread();
    } else target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
  };
  const jumpToRequest = (request: StoredPendingRequest, trigger: HTMLElement) => {
    if (!instanceId || !group) return;
    openManagement(group.id, "collaboration", trigger, {
      id: requestKey(request),
      source: primaryPendingSource(instanceId),
    });
  };
  useLayoutEffect(() => {
    if (!active) {
      loadedGroup.current = undefined;
      return;
    }
    if (!readingKey || !list.current || !hasCurrent) return;
    const element = list.current;
    const position = positions.current[readingKey];
    const messageChanged = lastSeen.current[readingKey] !== lastMessage;
    const historyChanged = firstSeen.current[readingKey] !== firstMessage;
    const entering = loadedGroup.current !== readingKey || loadedList.current !== element;
    if (entering) {
      loadedList.current = element;
      loadedGroup.current = readingKey;
      // A layout effect can run before FlexLayout reveals this pane. Restore the
      // reader's intent from their last visible scroll rather than measuring it here.
    }
    if ((entering || historyChanged) && position?.follow === false) restoreReadingPosition(element, position);
    if (entering || messageChanged) {
      if (position?.follow !== false) {
        element.scrollTop = element.scrollHeight;
        setNewMessages(false);
      } else {
        const hasNew = position.hasNew || messageChanged;
        positions.current[readingKey] = { ...position, hasNew };
        setNewMessages(hasNew);
      }
    }
    lastSeen.current[readingKey] = lastMessage;
    firstSeen.current[readingKey] = firstMessage;
  }, [active, hasCurrent, readingKey, firstMessage, lastMessage]);
  const deliveriesByMessage = new Map<string, GroupDelivery[]>();
  for (const delivery of current?.deliveries ?? []) {
    const sameMessage = deliveriesByMessage.get(delivery.triggerMessageId);
    if (sameMessage) sameMessage.push(delivery);
    else deliveriesByMessage.set(delivery.triggerMessageId, [delivery]);
  }
  const needsDeliverySummary = ({ state, requests }: GroupDelivery) =>
    state !== "completed" || !!requests?.pendingInput || !!requests?.pendingApproval;
  const detailMessage =
    detailTarget && detailTarget.groupId === group?.id && detailTarget.instanceId === instanceId
      ? publicMessages.get(detailTarget.messageId)
      : undefined;
  const detailDeliveries = detailMessage
    ? (current?.deliveries.filter(
        ({ id, triggerMessageId }) => triggerMessageId === detailMessage.id || id === detailMessage.deliveryId,
      ) ?? [])
    : [];
  const showMessageDetail = (message: GroupMessage, tab: "message" | "execution", source: HTMLElement) => {
    if (!group) return;
    setDetailTarget({ instanceId, groupId: group.id, messageId: message.id });
    openManagement(group.id, tab, source);
  };
  const messageActions = (message: GroupMessage, hasExecution: boolean): MessageAction[] => {
    const copy = (source: HTMLElement, text: string) => {
      void copyWorkbenchMessage(text, source.ownerDocument).then(
        () => toast.success("已复制消息。"),
        () => toast.error("无法复制消息。"),
      );
    };
    const markdown = message.author === "member";
    const disabled = settingsLocked || !!messageDraft?.unknown;
    return [
      {
        label: "复制正文",
        icon: Copy,
        primary: true,
        run: (source, selection) =>
          copy(source, selection ?? (markdown ? plainMarkdownText(message.text) : message.text)),
      },
      ...(markdown
        ? [{ label: "复制 Markdown", icon: FileCode, run: (source: HTMLElement) => copy(source, message.text) }]
        : []),
      {
        label: "引用",
        ariaLabel: `引用消息 #${message.sequence}`,
        icon: Quote,
        primary: true,
        movesFocus: true,
        disabled,
        run: () => quote(message, false),
      },
      ...(markdown
        ? [
            {
              label: "回复",
              ariaLabel: `回复消息 #${message.sequence}`,
              icon: Reply,
              primary: true,
              movesFocus: true,
              disabled,
              run: () => quote(message, true),
            },
          ]
        : []),
      {
        label: "消息详情",
        icon: Info,
        movesFocus: true,
        run: (source) => showMessageDetail(message, "message", source),
      },
      ...(hasExecution
        ? [
            {
              label: "执行详情",
              icon: Route,
              movesFocus: true,
              run: (source: HTMLElement) => showMessageDetail(message, "execution", source),
            },
          ]
        : []),
    ];
  };
  const renderDelivery = (delivery: GroupDelivery) => {
    if (!group) return null;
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
    const localRequest = !remote && snapshot?.pending.find((request) => request.executionId === delivery.executionId);
    const waiting =
      delivery.state === "pending" &&
      (group.paused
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
          ["queued", "running", "retrying", "configuration-blocked", "paused"].includes(execution.status)
            ? executionLabels[execution.status]
            : deliveryLabels[delivery.state]}
        </span>
        {waiting && !delivery.error && <FieldDescription>{waiting}</FieldDescription>}
        {delivery.error && ["pending", "unknown", "failed", "cancelled"].includes(delivery.state) && (
          <FormError>{delivery.error}</FormError>
        )}
        {delivery.requests?.pendingInput && <span> · 待你回答</span>}
        {delivery.requests?.answeredInput && <span> · 已回答</span>}
        {delivery.requests?.pendingApproval && <span> · 待审批</span>}
        {localRequest && (
          <Button
            type="button"
            size="sm"
            variant="ghost"

            onClick={(event) => jumpToRequest(localRequest, event.currentTarget)}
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
          steering={current?.steering ?? []}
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
  };
  const sequence = current?.messages.at(-1)?.sequence;
  const markVisibleLatest = () => {
    const element = list.current;
    const latest = element?.lastElementChild;
    if (
      !active ||
      !ready ||
      !selected ||
      !sequence ||
      loadedGroup.current !== readingKey ||
      !element?.clientHeight ||
      !latest ||
      (readingKey && positions.current[readingKey]?.follow === false) ||
      element.ownerDocument.defaultView?.getComputedStyle(element).visibility !== "visible" ||
      !element.ownerDocument.hasFocus() ||
      element.ownerDocument.visibilityState === "hidden"
    )
      return;
    const viewport = element.getBoundingClientRect();
    const message = latest.getBoundingClientRect();
    if (message.height > 0 && message.bottom <= viewport.bottom && message.bottom > viewport.top)
      client.markViewed(instanceId, selected, sequence);
  };
  useEffect(() => {
    const owner = list.current?.ownerDocument.defaultView;
    if (!active || !ready || !owner || !sequence) return;
    const frame = owner.requestAnimationFrame(markVisibleLatest);
    owner.addEventListener("focus", markVisibleLatest);
    return () => {
      owner.cancelAnimationFrame(frame);
      owner.removeEventListener("focus", markVisibleLatest);
    };
  }, [active, ready, selected, sequence, state.sidebar, pane]);
  return (
    <section
      className="@container/management flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden hidden:hidden"
      hidden={!active}
      aria-label="群聊工作区"
    >
      {(error || state.error) && <FormError>{error ?? state.error}</FormError>}
      {notice && <ConnectionNotice role="status">{notice}</ConnectionNotice>}
      <ManagementLayout>
        <GroupSidebar
          searchInput={listSearch}
          rows={state.sidebar}
          selected={selected}
          ready={ready}
          loaded={state.loaded}
          failed={!!state.error}
          busy={busy}
          profile={sidebarProfile}
          create={startCreate}
          reload={() => void act(reload)}
          select={selectGroup}
          openTab={onOpenGroup}
          settings={(id, trigger) => {
            if (id === group?.id) {
              selectGroup(id);
              openManagement(id, "settings", trigger);
            } else if (instanceId) {
              const intent = client.requestDetail(instanceId, id, "settings");
              const cancel = () => client.takeDetail(intent);
              void Promise.resolve(selectGroup(id)).then((accepted) => {
                if (accepted === false) cancel();
              }, cancel);
            }
          }}
          update={updateGroupPreferences}
        />
        {creating ? (
          <ManagementContent>
            <form
              className="grid min-w-0 gap-3"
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
              <PanelHeader>
                <h2>新建群聊</h2>
              </PanelHeader>
              <fieldset className="relative grid min-w-0 gap-3" disabled={locked || !!create.unknown}>
                <legend>群与本机成员</legend>
                <Field>
                  <Label htmlFor={`${formId}-group-name`}>群名称</Label>
                  <Input
                    id={`${formId}-group-name`}
                    required
                    maxLength={200}
                    value={create.name}
                    onChange={(event) => setCreate({ ...create, name: event.target.value })}
                  />
                  <FieldDescription>可先创建群，再添加本机或远端成员。</FieldDescription>
                </Field>
                {snapshot?.agents
                  .filter((agent) => !agent.archived || !!create.members[agent.id])
                  .map((agent) => {
                    const member = create.members[agent.id],
                      checkboxId = `${formId}-create-${agent.id}`;
                    return (
                      <div className="grid min-w-0 gap-2" key={agent.id}>
                        <div className="relative flex min-w-0 items-center gap-2">
                          <Checkbox
                            id={checkboxId}
                            disabled={locked || !!create.unknown}
                            checked={!!member}
                            onCheckedChange={(checked) =>
                              setCreate((existing) => {
                                const next = { ...existing, members: { ...existing.members } };
                                if (checked === true && !agent.archived)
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
                          <div className="grid min-w-0 gap-2">
                            <Field>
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
                            </Field>
                            <Field>
                              <Label htmlFor={`${checkboxId}-cwd`}>成员工作目录 · {agent.name ?? agent.id}</Label>
                              <FieldContent>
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
                                  aria-label={`选择成员目录 · ${agent.name ?? agent.id}`}
                                >
                                  选择成员目录
                                </Button>
                              </FieldContent>
                            </Field>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </fieldset>
              <Button
                className="justify-self-start"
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
          </ManagementContent>
        ) : group && current && messageDraft ? (
          <GroupThreadLayout
            detailOpen={!!pane}
            onKeyDown={(event) => {
              if (
                !pane ||
                event.key !== "Escape" ||
                event.defaultPrevented ||
                !event.currentTarget.contains(event.target as Node)
              )
                return;
              event.stopPropagation();
              if (groupTab === "members" && memberTarget && management.current?.contains(event.target as Node))
                returnToMembers();
              else returnToThread();
            }}
            heading={
              <GroupHeading
                group={group}
                avatar={sidebarEntry?.avatar}
                members={members.map((member) => {
                  const agent = memberAgent(member);
                  return { id: member.id, name: member.alias ?? agent?.name ?? member.agentId, avatar: agent?.avatar };
                })}
                pane={pane}
                titleId={titleId}
                panelId={managementId}
                memberButton={managementToggle}
                memberCount={memberCount}
                onOpen={(next, trigger) => {
                  if (pane === next) {
                    invoker.current = trigger;
                    returnToThread();
                  } else openManagement(group.id, next, trigger);
                }}
                onBack={sidebarHidden ? undefined : backToGroups}
                muted={groupPreferences?.muted}
                onMute={
                  !locked && groupPreferences
                    ? () => updateGroupPreferences(group.id, { muted: !groupPreferences.muted })
                    : undefined
                }
              />
            }
          >
            <section
              className={`@container flex min-h-0 min-w-0 flex-col overflow-auto ${pane ? "@max-detail-workspace/management:invisible" : ""}`}
              aria-labelledby={titleId}
            >
              <ol
                ref={list}
                className={`mx-auto grid w-full max-w-conversation-reading min-h-16 flex-1 grid-cols-1 overflow-auto overscroll-contain [overflow-anchor:none] p-3 pb-12 ${current.messages.length ? "content-start" : "content-center"}`}
                aria-label="群消息记录"
                tabIndex={0}
                onScroll={() => {
                  const element = list.current;
                  if (!active || !readingKey || !element || !element.clientHeight || loadedGroup.current !== readingKey)
                    return;
                  const follow = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
                  positions.current[readingKey] = {
                    top: element.scrollTop,
                    follow,
                    hasNew: !follow && !!positions.current[readingKey]?.hasNew,
                    anchor: follow ? undefined : readingAnchor(element),
                  };
                  if (follow) {
                    setNewMessages(false);
                    markVisibleLatest();
                  }
                }}
              >
                {current.messages.every(({ author }) => author === "system") && (
                  <li>
                    <div className="grid justify-items-center gap-2 text-center">
                      {groupAvatar(group.name, sidebarEntry?.avatar, true)}
                      <p>{group.name}</p>
                      {!!members.length && (
                        <FieldDescription>
                          {members
                            .map((member) => member.alias ?? memberAgent(member)?.name ?? member.agentId)
                            .join("、")}
                        </FieldDescription>
                      )}
                      <EmptyState>还没有消息。勾选成员或输入 @ 选择想邀请回复的人。</EmptyState>
                    </div>
                  </li>
                )}
                {current.messages.map((message, index) => {
                  const previous = current.messages[index - 1];
                  const continuation = continuesGroupMessage(message, previous);
                  const key = messageKey(group.id, message.id);
                  const forwarded = current.deliveries.some(
                      (delivery) =>
                        delivery.triggerMessageId === message.id && delivery.source === "assistant-dispatch",
                    ),
                    original = forwarded ? publicMessages.get(message.causeMessageId ?? "") : undefined;
                  const interrupted = message.steeringDeliveryId
                    ? publicMessages.get(message.causeMessageId ?? "")
                    : undefined;
                  const summary = summaries.get(message.id);
                  const deliveryRows = deliveriesByMessage.get(message.id) ?? [];
                  const actions = messageActions(message, deliveryRows.length > 0 || !!message.deliveryId);
                  const cronDelivery =
                    message.cronSource &&
                    current.deliveries.find((delivery) => delivery.triggerMessageId === message.id);
                  const cronHost =
                    cronDelivery && roster.find((member) => member.id === cronDelivery.memberId)?.remote?.hostId;
                  const authorMember = roster.find((member) => member.id === message.memberId);
                  const authorAgent = memberAgent(authorMember);
                  return (
                    <MessageActionEntry
                      key={message.id}
                      id={`group-message-${message.id}`}
                      className={continuation ? "mt-1" : "mt-3"}
                      data-author={message.author}
                      actions={actions}
                      align={message.author === "user" ? "end" : "start"}
                      highlighted={highlighted?.groupId === group.id && highlighted.messageId === message.id}
                      message={
                        <GroupThreadMessage
                          message={message}
                          text={original?.text ?? message.text}
                          agent={authorAgent}
                          memberName={message.authorName ?? memberName(authorMember)}
                          assistant={
                            message.author === "member" &&
                            message.memberId === group.assistantMemberId &&
                            members.some((member) => member.id === message.memberId)
                          }
                          continuation={continuation}
                          dateSeparator={
                            !previous || groupMessageDay(message.createdAt) !== groupMessageDay(previous.createdAt)
                          }
                          expanded={expandedMessages.has(key)}
                          onToggle={() =>
                            setExpandedMessages((prior) => {
                              const next = new Set(prior);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        >
                          {(original || message.steeringDeliveryId) && (
                            <MessageNotice>
                              {original ? `转交原消息 #${original.sequence}` : ""}
                              {message.steeringDeliveryId &&
                                `公开插话${interrupted ? ` · 原消息 #${interrupted.sequence}` : ""}`}
                            </MessageNotice>
                          )}
                          {message.mentions.length > 0 && (
                            <MessageNotice>
                              @{" "}
                              {message.mentions
                                .map((id) => memberName(roster.find((member) => member.id === id)))
                                .join("、")}
                            </MessageNotice>
                          )}
                          {message.quote && (
                            <MessageSource>
                              <GroupMessageQuote
                                quote={message.quote}
                                onSelect={
                                  publicMessages.has(message.quote.messageId)
                                    ? () => jumpFromQuote(message.quote!.messageId)
                                    : undefined
                                }
                              />
                            </MessageSource>
                          )}
                        </GroupThreadMessage>
                      }
                    >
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
                      {!!deliveryRows.length && deliveryRows.some(needsDeliverySummary) && (
                        <ul className="grid min-w-0 gap-2">{deliveryRows.map(renderDelivery)}</ul>
                      )}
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
                    </MessageActionEntry>
                  );
                })}
              </ol>
              {(newMessages || searchBackGroup === group.id) && (
                <Button
                  type="button"
                  variant="outline"

                  className="self-center"
                  onClick={() => {
                    if (list.current) {
                      list.current.scrollTop = list.current.scrollHeight;
                      if (readingKey)
                        positions.current[readingKey] = { top: list.current.scrollTop, follow: true, hasNew: false };
                      setNewMessages(false);
                      setSearchBackGroup(undefined);
                      markVisibleLatest();
                    }
                  }}
                >
                  {newMessages ? "有新消息，跳到最新" : "返回最新消息"}
                </Button>
              )}
              <MessageComposer
                aria-label="发送群消息"
                onSubmit={(event) => {
                  event.preventDefault();
                  send();
                }}
              >
                <fieldset className="relative grid min-w-0 gap-2" disabled={settingsLocked || !!messageDraft.unknown}>
                  <legend>显式@成员</legend>
                  <div className="flex max-h-20 flex-wrap items-center gap-2 overflow-auto p-1">
                    {members.map((member) => (
                      <div className="relative flex min-w-0 items-center gap-2" key={member.id}>
                        <Checkbox
                          id={`${messageFieldId}-mention-${member.id}`}
                          disabled={settingsLocked || !!messageDraft.unknown}
                          checked={messageDraft.mentions.includes(member.id)}
                          onCheckedChange={(checked) =>
                            updateMessage({
                              ...messageDraft,
                              mentions:
                                checked === true
                                  ? [...messageDraft.mentions, member.id]
                                  : messageDraft.mentions.filter((id) => id !== member.id),
                            })
                          }
                        />
                        <Label htmlFor={`${messageFieldId}-mention-${member.id}`}>{memberName(member)}</Label>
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
                  {!!messageDraft.mentions.some((id) => members.some((member) => member.id === id)) && (
                    <AttachmentGroup aria-label="已选提及">
                      {messageDraft.mentions.map((id) => {
                        const member = members.find((value) => value.id === id);
                        if (!member) return null;
                        const name = memberName(member);
                        const label = `移除提及 ${name}`;
                        return (
                          <ActionTooltip key={id} content={label}>
                            <Button
                              className="max-w-full min-w-0 shrink-0"
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={label}
                              disabled={settingsLocked || !!messageDraft.unknown}
                              onClick={() =>
                                updateMessage({
                                  ...messageDraft,
                                  mentions: messageDraft.mentions.filter((value) => value !== id),
                                })
                              }
                            >
                              <span className="min-w-0 truncate">@{name}</span>
                              <X aria-hidden className="shrink-0" />
                            </Button>
                          </ActionTooltip>
                        );
                      })}
                    </AttachmentGroup>
                  )}
                  {messageDraft.quoteMessageId && (
                    <MessageSource>
                      {excerpt ? (
                        <GroupMessageQuote quote={excerpt} onSelect={() => jumpFromQuote(excerpt.messageId)} />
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
                    </MessageSource>
                  )}
                  <ComposerField
                    label="群消息"
                    id={messageFieldId}
                    ref={entryBox}
                    aria-controls={pathPicker.match ? pathsId : undefined}
                    required={!messageDraft.paths.length}
                    maxLength={1000000}
                    value={messageDraft.text}
                    aria-describedby={sendHintId}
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
                <InputGroupAddon align="block-end">
                  <InputGroupText id={sendHintId} className="min-w-0 flex-1 wrap-anywhere">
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
                  </InputGroupText>
                  {messageDraft.unknown ? (
                    <div role="status">
                      <p>发送结果未确认，保留原消息身份；核对只读取，不会重发。</p>
                      <Button type="button" disabled={locked} onClick={checkMessage}>
                        核对原消息
                      </Button>
                    </div>
                  ) : (
                    <ComposerSendButton
                      label="发送群消息"
                      disabled={
                        settingsLocked ||
                        staleMentions.length > 0 ||
                        (!messageDraft.text.trim() && !messageDraft.paths.length)
                      }
                    />
                  )}
                </InputGroupAddon>
              </MessageComposer>
            </section>
            <aside
              ref={management}
              id={managementId}
              className="@container flex min-h-0 min-w-0 flex-col gap-3 overflow-auto overscroll-contain wrap-anywhere bg-background p-3 hidden:hidden @max-detail-workspace/management:absolute @max-detail-workspace/management:inset-0 @max-detail-workspace/management:z-10"
              aria-label={
                pane === "search"
                  ? "搜索群消息"
                  : pane === "message"
                    ? "消息详情"
                    : pane === "execution"
                      ? "执行详情"
                      : "群成员与设置"
              }
              tabIndex={-1}
              hidden={!pane}
            >
              <PanelHeader back={{ label: "返回群消息", onBack: () => returnToThread() }}>
                <h2>
                  {pane === "search"
                    ? "搜索群消息"
                    : pane === "message"
                      ? "消息详情"
                      : pane === "execution"
                        ? "执行详情"
                        : "群成员与设置"}
                </h2>
              </PanelHeader>
              <div hidden={pane !== "search"}>
                <GroupMessageSearch
                  key={JSON.stringify([instanceId, group.id])}
                  active={active && pane === "search"}
                  messages={current.messages}
                  input={messageSearch}
                  onSelect={jumpFromSearch}
                />
              </div>
              {(pane === "message" || pane === "execution") &&
                (detailMessage ? (
                  <>
                    <MessageNotice>
                      {detailMessage.author === "user"
                        ? "真人"
                        : detailMessage.author === "system"
                          ? "系统"
                          : (detailMessage.authorName ??
                            memberName(roster.find((member) => member.id === detailMessage.memberId)))}
                      {Number.isFinite(Date.parse(detailMessage.createdAt)) &&
                        ` · ${new Date(detailMessage.createdAt).toLocaleString()}`}
                    </MessageNotice>
                    {detailMessage.author === "member" && (
                      <GroupThreadAuthorDetails
                        message={detailMessage}
                        currentName={memberName(roster.find((member) => member.id === detailMessage.memberId))}
                        departed={!!current.formerMembers?.some((member) => member.id === detailMessage.memberId)}
                      />
                    )}
                    {detailMessage.author === "member" ? (
                      <MessageMarkdown text={detailMessage.text} />
                    ) : (
                      <MessageText>{detailMessage.text}</MessageText>
                    )}
                    {pane === "execution" ? (
                      detailDeliveries.length ? (
                        <ul className="grid min-w-0 gap-2">{detailDeliveries.map(renderDelivery)}</ul>
                      ) : (
                        <MessageNotice>当前群记录中没有可用的执行详情。</MessageNotice>
                      )
                    ) : (
                      !!detailDeliveries.length && (
                        <Button
                          variant="outline"
                          onClick={() => openManagement(group.id, "execution", invoker.current ?? undefined)}
                        >
                          执行详情
                        </Button>
                      )
                    )}
                  </>
                ) : (
                  <MessageNotice>原消息不可用。</MessageNotice>
                ))}
              <GroupDetailTabs
                key={group.id}
                hidden={!groupTab}
                value={groupTab ?? "members"}
                onChange={(tab) => setManagementView({ groupId: group.id, tab })}
                panels={{
                  members: (
                    <div className="grid min-w-0 gap-3">
                      {" "}
                      <div hidden={!!memberTarget} className="grid min-w-0 grid-cols-1 gap-3 hidden:hidden">
                        <Input
                          ref={memberSearchInput}
                          type="search"
                          aria-label="搜索群成员"
                          placeholder="搜索群成员"
                          value={memberQuery}
                          onChange={(event) => setMemberSearch({ groupId: group.id, text: event.target.value })}
                        />
                        {!members.some(matchesMember) && (
                          <p role="status">{memberQuery.trim() ? "没有匹配的群成员。" : "还没有群成员。"}</p>
                        )}
                        <ul className="grid min-w-0 grid-cols-1 gap-1">
                          {members.filter(matchesMember).map((member) => {
                            const name = memberName(member);
                            const agent = memberAgent(member);
                            return (
                              <li key={member.id} className="min-w-0">
                                <ItemButton
                                  size="compact"
                                  aria-label={name}
                                  title={name}
                                  onClick={(event) => {
                                    memberInvoker.current = event.currentTarget;
                                    memberListScroll.current = management.current?.scrollTop ?? 0;
                                    memberFocus.current = "detail";
                                    setMemberView({ instanceId, groupId: group.id, memberId: member.id });
                                  }}
                                >
                                  <AgentAvatar size="small" agent={agent ?? { name: member.alias ?? member.agentId }} />
                                  <ItemContent>
                                    <ItemTitle>{name}</ItemTitle>
                                    <ItemDescription>
                                      {[
                                        group.assistantMemberId === member.id ? "群助理" : undefined,
                                        member.paused ? "暂停接单" : undefined,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </ItemDescription>
                                  </ItemContent>
                                </ItemButton>
                              </li>
                            );
                          })}
                        </ul>
                        <ConfirmationDisclosure>
                          <ConfirmationSummary>添加本机成员</ConfirmationSummary>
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
                        </ConfirmationDisclosure>
                        <ConfirmationDisclosure>
                          <ConfirmationSummary>添加远端成员</ConfirmationSummary>
                          <GroupRemoteMember
                            key={group.id}
                            groupId={group.id}
                            bridge={bridge}
                            devices={devices}
                            value={remoteDrafts[group.id] ?? stableRemote.current[group.id]}
                            onChange={(value) =>
                              setRemoteDrafts((existing) => ({
                                ...existing,
                                [group.id]: value,
                              }))
                            }
                            run={act}
                            onDone={reload}
                            busy={locked}
                            onDevices={(hostId) => onDevices(hostId)}
                          />
                        </ConfirmationDisclosure>
                      </div>
                      {members.map((member) => {
                        const agent = memberAgent(member);
                        const selected = memberTarget?.id === member.id;
                        const workspace = member.remote ? deviceState.workspaces[member.remote.hostId] : undefined;
                        const remoteWorkspace =
                          member.remote &&
                          member.remote.state === "ready" &&
                          deviceState.states[member.remote.hostId]?.phase === "connected" &&
                          workspace?.target.hostId === member.remote.hostId &&
                          workspace.target.instanceId === member.remote.instanceId
                            ? workspace
                            : undefined;
                        const device = member.remote
                          ? (deviceState.hosts.find(({ id }) => id === member.remote?.hostId)?.name ?? "远端设备")
                          : "主 Server";
                        return (
                          <section
                            key={JSON.stringify([instanceId, group.id, member.id, member.conversationId])}
                            hidden={!selected}
                            ref={selected ? memberDetails : undefined}
                            tabIndex={-1}
                            aria-label="群成员详情"
                            className="grid min-w-0 gap-3 hidden:hidden"
                          >
                            <PanelHeader back={{ label: "返回成员列表", onBack: returnToMembers }}>
                              <h3>{member.alias ?? agent?.name ?? member.agentId}</h3>
                            </PanelHeader>
                            {member.duty && <FieldDescription>{member.duty}</FieldDescription>}
                            <GroupMemberFacts
                              member={member}
                              active={active && groupTab === "members" && selected}
                              instanceId={instanceId}
                              bridge={bridge}
                              devices={devices}
                              local={snapshot}
                              remote={remoteWorkspace}
                              device={device}
                              assistant={group.assistantMemberId === member.id}
                              groupPaused={group.paused}
                            />
                            {onConfigureAgent && agent && (!member.remote || remoteWorkspace) && (
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() =>
                                  onConfigureAgent(member.agentId, member.remote?.hostId, member.remote?.instanceId)
                                }
                              >
                                Agent 设置
                              </Button>
                            )}
                            <ManageGroupMember
                              key={member.id + member.conversationId}
                              group={group}
                              member={member}
                              displayName={member.alias ?? agent?.name ?? member.agentId}
                              bridge={bridge}
                              devices={devices}
                              target={remoteWorkspace?.target}
                              deliveries={current.deliveries}
                              run={act}
                              reload={reload}
                              busy={locked}
                            />
                            <AgentPauseNotice
                              agent={agent}
                              onConfigure={
                                (onConfigureAgent &&
                                  (!member.remote || remoteWorkspace) &&
                                  ((id) => onConfigureAgent(id, member.remote?.hostId, member.remote?.instanceId))) ||
                                undefined
                              }
                            />
                            <FieldDescription>
                              {member.remote
                                ? `远端绑定：${{ ready: "已确认", unknown: "待核对", creating: "登记中", rejected: "未接受" }[member.remote.state]}`
                                : "本机专用群会话"}
                            </FieldDescription>
                            {member.remote?.error && <FormError>{member.remote.error}</FormError>}
                            {member.remote?.outboxError && (
                              <FormError>工具消息同步：{member.remote.outboxError}</FormError>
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
                                    onDevices(
                                      member.remote!.hostId,
                                      member.conversationId,
                                      group.name,
                                      group.id,
                                      member.remote!.instanceId,
                                    )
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
                                      await bridge.reconcileRemoteGroupMember({
                                        groupId: group.id,
                                        memberId: member.id,
                                      });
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
                                    onClick={() => {
                                      returnToMembers();
                                      setRemoteDrafts((existing) => ({
                                        ...existing,
                                        [group.id]: {
                                          id: member.id,
                                          conversationId: member.conversationId,
                                          hostId: member.remote!.hostId,
                                          agentId: member.agentId,
                                        },
                                      }));
                                    }}
                                  >
                                    重选此成员目录
                                  </Button>
                                )}
                              </>
                            )}
                          </section>
                        );
                      })}
                    </div>
                  ),
                  collaboration: (
                    <div className="grid min-w-0 gap-3">
                      {" "}
                      <ConfirmationDisclosure open>
                        <ConfirmationSummary>协作额度与暂停</ConfirmationSummary>
                        <section className="grid min-w-0 gap-3 p-2">
                          <h3>自动协作额度</h3>
                          <Progress
                            max={50}
                            value={group.rounds?.used ?? 0}
                            aria-label="自动协作回合"
                            getValueLabel={(value, max) => `${value} / ${max} 回合`}
                          />
                          <p>{group.rounds?.used ?? 0} / 50 回合</p>
                          <p>
                            {group.rounds?.manualPaused ? "手动暂停后续派发，已入队继续。" : "未手动暂停。"}
                            {group.rounds?.limitPaused ? "自动回合额度用完，后续自动回复暂停。" : ""}
                          </p>
                          <FieldDescription>
                            真人新消息重置自动额度并解除上限暂停，保留手动暂停；真人显式@不扣额度。
                          </FieldDescription>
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
                              {group.rounds.manualPaused && (
                                <FieldDescription>先恢复手动暂停，再增加自动额度。</FieldDescription>
                              )}
                            </>
                          )}
                        </section>
                      </ConfirmationDisclosure>
                      {!!activeDeliveries.length && (
                        <ConfirmationDisclosure open>
                          <ConfirmationSummary>当前投递</ConfirmationSummary>
                          <ul className="grid gap-2 p-2">
                            {activeDeliveries.map((delivery) => (
                              <li key={delivery.id} className="flex min-w-0 flex-wrap items-center gap-2">
                                <span>{memberName(roster.find(({ id }) => id === delivery.memberId))}</span>
                                <Badge variant="outline">
                                  {delivery.requests?.pendingInput
                                    ? "待你回答"
                                    : delivery.requests?.pendingApproval
                                      ? "待审批"
                                      : deliveryLabels[delivery.state]}
                                </Badge>
                              </li>
                            ))}
                          </ul>
                        </ConfirmationDisclosure>
                      )}
                      <ConfirmationDisclosure>
                        <ConfirmationSummary>本机执行与授权</ConfirmationSummary>
                        <div className="grid min-w-0 gap-2 p-2">
                          <BrowserTakeoverCards
                            source={instanceId ? primaryPendingSource(instanceId) : undefined}
                            active={active && groupTab === "collaboration"}
                            groupId={group.id}
                          />
                          <ActivityPanel
                            embedded
                            label="本群本机执行与授权"
                            source={instanceId ? primaryPendingSource(instanceId) : undefined}
                            responseOwner={bridge}
                            focusRequests={active && groupTab === "collaboration"}
                            offline={!ready}
                            onContinueConfiguration={async (id) => {
                              await bridge.continueConfigurationConflict(id);
                            }}
                            conversations={snapshot?.conversations}
                            agents={snapshot?.agents}
                            onConfigureAgent={onConfigureAgent}
                            canReconcileFor={(execution) =>
                              !!snapshot?.engines.find(
                                (engine) =>
                                  engine.id === snapshot.agents.find((agent) => agent.id === execution.agentId)?.engine,
                              )?.readOnlyReconciliation
                            }
                            bridge={bridge}
                            disabled={!ready}
                            executions={
                              snapshot?.executions.filter(
                                (execution) =>
                                  snapshot.conversations.some(
                                    (value) =>
                                      value.id === execution.conversationId && value.purpose?.groupId === group.id,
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
                                    (value) =>
                                      value.id === request.conversationId && value.purpose?.groupId === group.id,
                                  ) ||
                                  members.some(
                                    (member) => !member.remote && member.conversationId === request.conversationId,
                                  ),
                              ) ?? []
                            }
                          />
                        </div>
                      </ConfirmationDisclosure>
                    </div>
                  ),
                  settings: (
                    <div className="grid min-w-0 gap-3">
                      {sidebarEntry && (
                        <GroupProfileEditor
                          key={JSON.stringify([instanceId, group.id])}
                          profile={{
                            name: sidebarEntry.group.name,
                            revision: sidebarEntry.group.revision,
                            avatar: sidebarEntry.avatar ?? null,
                          }}
                          disabled={locked}
                          preview={(name, avatar) => groupAvatar(name, avatar, true)}
                          save={(input) => saveProfile(group.id, input)}
                          read={() => readProfile(group.id)}
                        />
                      )}
                      <form
                        className="grid min-w-0 gap-2"
                        aria-label="群回复模式"
                        onSubmit={(event) => {
                          event.preventDefault();
                          control("routing");
                        }}
                      >
                        <fieldset className="grid min-w-0 gap-2" disabled={settingsLocked}>
                          <legend>后续新消息的回复模式</legend>
                          <Field>
                            <Label htmlFor={`${formId}-group-routing`}>回复模式</Label>
                            <NativeSelect
                              id={`${formId}-group-routing`}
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
                            </NativeSelect>
                          </Field>
                          {modeDraft!.mode === "assistant" && (
                            <Field>
                              <Label htmlFor={`${formId}-group-assistant`}>群助理</Label>
                              <NativeSelect
                                id={`${formId}-group-assistant`}
                                required
                                value={modeDraft!.assistantMemberId ?? ""}
                                onChange={(event) =>
                                  setRoutingDrafts((existing) => ({
                                    ...existing,
                                    [group.id]: {
                                      ...modeDraft!,
                                      assistantMemberId: event.target.value,
                                    },
                                  }))
                                }
                              >
                                <option value="">选择本群成员</option>
                                {members.map((member) => (
                                  <option key={member.id} value={member.id}>
                                    {memberName(member)}
                                  </option>
                                ))}
                              </NativeSelect>
                            </Field>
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
                                if (value)
                                  setComparisons((existing) => ({
                                    ...existing,
                                    [group.id]: value.group,
                                  }));
                              })
                            }
                          >
                            读取当前群设置核对
                          </Button>
                        </div>
                      )}
                      {comparisons[group.id] && (
                        <div className="grid min-w-0 gap-2" role="status">
                          <p>
                            已读取版本 {comparisons[group.id].revision}：
                            {comparisons[group.id].mode === "assistant" ? "助理分派" : "仅@"}，
                            {comparisons[group.id].rounds?.manualPaused ? "手动暂停" : "未手动暂停"}
                            。当前设置草稿已保留。
                          </p>
                          <Button
                            type="button"
                            disabled={locked}
                            onClick={() => {
                              setRoutingDrafts((existing) => ({
                                ...existing,
                                [group.id]: {
                                  ...modeDraft!,
                                  expectedRevision: comparisons[group.id].revision,
                                },
                              }));
                              setComparisons((existing) => {
                                const next = { ...existing };
                                delete next[group.id];
                                return next;
                              });
                              setSettingsUnknown((existing) => ({
                                ...existing,
                                [group.id]: false,
                              }));
                            }}
                          >
                            已比较，保留模式草稿
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"

                            disabled={locked}
                            onClick={() => {
                              setRoutingDrafts((existing) => ({
                                ...existing,
                                [group.id]: routing(comparisons[group.id]),
                              }));
                              setComparisons((existing) => {
                                const next = { ...existing };
                                delete next[group.id];
                                return next;
                              });
                              setSettingsUnknown((existing) => ({
                                ...existing,
                                [group.id]: false,
                              }));
                            }}
                          >
                            采用读取到的设置
                          </Button>
                        </div>
                      )}
                      {groupPreferences && (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={locked}
                            onClick={() =>
                              updateGroupPreferences(group.id, {
                                muted: !groupPreferences.muted,
                              })
                            }
                          >
                            {groupPreferences.muted ? "取消免打扰" : "免打扰"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={locked}
                            onClick={() =>
                              updateGroupPreferences(group.id, {
                                archived: !groupPreferences.archived,
                              })
                            }
                          >
                            {groupPreferences.archived ? "恢复群聊" : "归档群聊"}
                          </Button>
                        </div>
                      )}
                    </div>
                  ),
                }}
              />
            </aside>
          </GroupThreadLayout>
        ) : state.loaded && !state.error && !state.sidebar.some(({ preferences }) => !preferences.archived) ? (
          <ManagementContent className="grid place-items-center">
            <div className="grid justify-items-center gap-3 p-3 text-center">
              <GroupSidebarAvatar name="群聊" members={[]} profile={sidebarProfile} large />
              <h2>{state.sidebar.length ? "没有未归档的群聊" : "还没有群聊"}</h2>
              <Button disabled={locked} onClick={startCreate}>
                创建一个群聊
              </Button>
            </div>
          </ManagementContent>
        ) : (
          <EmptyState title={<h2>选择群聊或新建</h2>}>从列表选择一个群聊，也可以新建群聊。</EmptyState>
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
