import type { GroupAttachmentAccessService } from "./attachment-access.js";
import { readGroupThumbnail, stageGroupImage } from "./images.js";
import { prepareGroupWorkers } from "./create-remote.js";
import { nativeGroupSteering, projectGroupSteering, type NativeGroupSteering } from "./interactions.js";
import { requestHash } from "../remotes/runtime-actions.js";
import { RemoteError } from "../remotes/types.js";
import { groupSummaryStatus, prepareGroupSummary } from "./summaries.js";
import { isAbsolute } from "node:path";
import { realpath, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  groupAliasKey,
  isAgentAvatar,
  validKnowledgeReferences,
  validGroupMentionRanges,
  validGroupImageIds,
  sameGroupMentionRanges,
  groupTurn,
  groupTurnFits,
  groupAttachmentReferences,
  plainGroupMessage,
  type GroupMessage,
  type GroupMessageInput,
  type GroupImageTarget,
  type GroupAttachmentPreview,
  type GroupAttachmentSource,
  type GroupImageUpload,
  type GroupLabeledPath,
  type GroupKnowledgeReference,
  type GroupPathReference,
  type GroupPathSearchInput,
  type GroupPathTarget,
  type GroupSteering,
  type GroupSteeringInput,
  type StoredSteering,
  type CreateGroupInput,
  type Group,
  type GroupDelivery,
  type GroupMember,
  type GroupSnapshot,
  type GroupMembershipChange,
} from "@cwb/runtime-core";
import type { RemoteHostService } from "../remotes/service.js";
import { RemoteGroupCoordinator } from "./remote.js";
import type { RemoteGroupMemberInput } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineConfigurationError } from "../engine-configuration/types.js";
import type { WorkspaceService, GroupWorkspaceBinding } from "../workspaces/service.js";
import { RuntimeServiceError } from "../service-errors.js";

interface Options {
  readonly store: RuntimeStorage;
  readonly attachments?: GroupAttachmentAccessService;
  readonly enabled?: boolean;
  readonly workspaces?: WorkspaceService;
  readonly readKnowledge?: (id: string) => string;
  readonly describeKnowledge?: (id: string) => { documentKey: string; title: string; summary: string };
  readonly remotes: RemoteHostService;
  readonly fault: (error: unknown) => void;
  readonly assertWritable: () => void;
  readonly write: <T>(operation: () => T) => T;
  readonly create: (
    input: CreateGroupInput,
    group: Group,
    members: readonly GroupMember[],
    intentHash?: string,
  ) => void;
  readonly preflightCreate?: (input: CreateGroupInput) => void;
  readonly bindLocal: (
    value: { id: string; agentId: string; cwd: string; title: string },
    bind: () => void,
    existing?: boolean,
  ) => void;
  readonly admit: (delivery: GroupDelivery) => boolean;
  readonly onCronBindingFrozen?: (conversationId: string) => void;
  readonly steer?: (input: NativeGroupSteering) => Promise<StoredSteering>;
}
function publicationDigest({ paths, knowledgeReferences, imageIds }: GroupMessageInput) {
  if (imageIds?.length)
    return requestHash({ paths: paths ?? [], knowledgeReferences: knowledgeReferences ?? [], imageIds });
  if (knowledgeReferences?.length) return requestHash({ paths: paths ?? [], knowledgeReferences });
  return paths?.length ? requestHash(paths) : undefined;
}

function publicDelivery({
  pathReferences,
  knowledgeReferences,
  input,
  toolContext,
  ...delivery
}: GroupDelivery): GroupDelivery {
  const { attachmentIds, localAttachmentPaths: _privatePaths, ...publicContext } = toolContext ?? {};
  return {
    ...delivery,
    ...(toolContext ? { toolContext: publicContext as typeof toolContext } : {}),
    ...(!pathReferences && !knowledgeReferences && !attachmentIds && input ? { input } : {}),
  };
}

/** Durable group messages are inputs, not background memory or an observer-owned event log. */
export class GroupService {
  private sealed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private ticking = false;
  private error?: string;
  private readonly remote: RemoteGroupCoordinator;
  constructor(private readonly options: Options) {
    this.remote = new RemoteGroupCoordinator(options);
    const ledger = options.store.groups;
    for (const group of ledger.groups()) {
      const members = ledger.members(group.id);
      const used = new Set(members.flatMap((member) => (member.alias ? [groupAliasKey(member.alias)] : [])));
      for (const member of members) {
        if (member.alias) continue;
        const base = ledger.memberName(member).trim().slice(0, 90) || member.id;
        let alias = base;
        for (let suffix = 2; used.has(groupAliasKey(alias)); suffix++) alias = `${base} (${suffix})`;
        used.add(groupAliasKey(alias));
        options.write(() =>
          ledger.atomic(() => {
            ledger.freezeAuthor(member);
            ledger.saveMember({
              ...member,
              alias,
              cwd: member.remote?.cwd ?? options.store.conversation(member.conversationId)?.cwd,
            });
          }),
        );
      }
    }
  }
  addRemote(groupId: string, input: RemoteGroupMemberInput) {
    this.assertWritable();
    return this.remote.add(groupId, input);
  }
  reconcileRemote(groupId: string, memberId: string) {
    this.assertWritable();
    const member = this.options.store.groups.member(memberId);
    if (!member || member.departedAt || member.groupId !== groupId)
      throw new RuntimeServiceError("群成员不存在。", 404);
    return this.remote.reconcile(member);
  }
  pathMember(groupId: string, memberId: string, conversationId: string) {
    const ledger = this.options.store.groups;
    const member = ledger.member(memberId);
    if (!member || member.groupId !== groupId || member.departedAt || member.conversationId !== conversationId)
      throw new RuntimeServiceError("成员已离群或更换目录，请重新选择。", 409);
    const cwd = member.remote?.cwd ?? member.cwd ?? this.options.store.conversation(conversationId)?.cwd;
    if (!cwd) throw new RuntimeServiceError("成员目录尚不可用。", 409);
    const binding: GroupWorkspaceBinding = { groupId, memberId, conversationId, cwd };
    return { member, binding };
  }
  async searchPaths(input: GroupPathSearchInput) {
    if (this.options.enabled === false) throw new RuntimeServiceError("请从群所在的主 Server 查找路径。", 409);
    const { member, binding } = this.pathMember(input.groupId, input.memberId, input.conversationId);
    const remote = member.remote;
    const result = remote
      ? await this.options.remotes.groupPathSearch(remote, binding.conversationId, input.query)
      : await this.options.workspaces?.searchGroupPaths(binding, input.query);
    const current = this.pathMember(input.groupId, input.memberId, input.conversationId);
    if (!result || current.binding.cwd !== binding.cwd || current.member.remote?.bindingId !== remote?.bindingId)
      throw new RuntimeServiceError("成员目录已变化，请重新选择。", 409);
    return result;
  }
  pathTargets(hostId?: string, instanceId?: string): GroupPathTarget[] {
    if (this.options.enabled === false) return [];
    if (!!hostId !== !!instanceId) throw new RuntimeServiceError("请选择完整的文件来源设备。", 400);
    if (hostId) {
      const state = this.options.remotes.state(hostId);
      if (!instanceId || state.phase !== "connected" || state.runtime?.instanceId !== instanceId)
        throw new RuntimeServiceError("原文件设备已变化，请重新打开。", 409);
    }
    const ledger = this.options.store.groups;
    return ledger.groups().flatMap((group) =>
      ledger
        .members(group.id)
        .filter((member) =>
          hostId
            ? member.remote?.hostId === hostId &&
              member.remote?.instanceId === instanceId &&
              member.remote.state === "ready"
            : !member.remote,
        )
        .map((member) => ({
          groupId: group.id,
          groupName: group.name,
          memberId: member.id,
          memberName: ledger.memberName(member),
          conversationId: member.conversationId,
        })),
    );
  }
  list() {
    return this.options.store.groups.groups();
  }
  sidebar() {
    return this.options.store.groups.sidebar();
  }
  updateSidebar(id: string, patch: import("@cwb/runtime-core").GroupSidebarPreferencesPatch) {
    this.assertWritable();
    this.needGroup(id);
    if (!this.options.store.groups.updateSidebar(id, patch))
      throw new RuntimeServiceError("已读位置不属于当前群聊。", 400);
    return { saved: true as const };
  }
  profile(id: string) {
    this.needGroup(id);
    return this.options.store.groups.profile(id)!;
  }
  updateProfile(id: string, input: import("@cwb/runtime-core").GroupProfileUpdate) {
    this.assertWritable();
    this.needGroup(id);
    const result = this.options.write(() => this.options.store.groups.updateProfile(id, input));
    if (!result) throw new RuntimeServiceError("群资料或配置版本已变化，请重新读取核对。", 409);
    return result;
  }
  snapshot(id: string): GroupSnapshot {
    const group = this.needGroup(id),
      ledger = this.options.store.groups;
    const creationName = ledger.creationName(id);
    return {
      error: this.error,
      group,
      ...(creationName && creationName !== group.name ? { creationName } : {}),
      members: ledger.members(id),
      formerMembers: ledger.allMembers(id).filter((member) => member.departedAt),
      messages: ledger.messages(id),
      deliveries: ledger
        .deliveries(id)
        .map(publicDelivery)
        .map((delivery) =>
          ledger.memberForDelivery(delivery)?.remote
            ? delivery
            : { ...delivery, requests: this.options.store.groupRequestActivity(delivery.executionId) },
        ),
      summaries: ledger.groupSummaries(id).map((entry) => groupSummaryStatus(ledger, entry)),
      steering: ledger.groupSteering(id),
      capabilities: { localMentions: true, automaticRouting: true, crossDevice: true, memberTools: true },
    };
  }
  private readonly creating = new Set<string>();
  async createPrepared(input: CreateGroupInput): Promise<GroupSnapshot> {
    if (input.remoteMembers === undefined && input.avatar === undefined && input.assistantMemberId === undefined)
      return this.create(input);
    this.assertWritable();
    const ledger = this.options.store.groups;
    const intent = requestHash({
      ...input,
      remoteMembers: (input.remoteMembers ?? []).map(({ selectionId: _selection, ...member }) => member),
    });
    const existing = ledger.group(input.id);
    if (existing) {
      if (ledger.creationIntentHash(input.id) !== intent)
        throw new RuntimeServiceError("群创建身份已存在但内容不同。", 409);
      return this.snapshot(input.id);
    }
    if (this.creating.has(input.id)) throw new RuntimeServiceError("原建群请求正在处理，请稍后核对。", 423);
    const remote = input.remoteMembers ?? [];
    const all = [...input.members, ...remote];
    if (
      !input.name.trim() ||
      /[\u0000-\u001f\u007f]/u.test(input.name) ||
      all.length > 20 ||
      new Set(all.map(({ id }) => id)).size !== all.length ||
      new Set(input.members.map(({ agentId }) => agentId)).size !== input.members.length ||
      new Set(input.members.map(({ conversationId }) => conversationId)).size !== input.members.length ||
      new Set(remote.map(({ hostId, agentId }) => JSON.stringify([hostId, agentId]))).size !== remote.length ||
      new Set(remote.map(({ hostId, conversationId }) => JSON.stringify([hostId, conversationId]))).size !==
        remote.length ||
      (input.assistantMemberId !== undefined && !all.some(({ id }) => id === input.assistantMemberId)) ||
      (input.avatar !== undefined && (!isAgentAvatar(input.avatar) || !input.avatar.startsWith("data:image/png;")))
    )
      throw new RuntimeServiceError("群资料、成员或群助理无效。", 400);
    if (all.some(({ id }) => ledger.member(id))) throw new RuntimeServiceError("群成员身份已使用。", 409);
    const names = new Set<string>();
    const members = all.map((member, index) => {
      const fallback =
        index < input.members.length
          ? this.options.store.agents().find(({ id }) => id === member.agentId)?.name
          : undefined;
      const alias = this.alias(member.alias, fallback ?? member.agentId);
      if (names.has(groupAliasKey(alias))) throw new RuntimeServiceError("群成员名称已使用，请指定唯一别名。", 409);
      names.add(groupAliasKey(alias));
      return {
        id: member.id,
        agentId: member.agentId,
        conversationId: member.conversationId,
        groupId: input.id,
        cwd: member.cwd,
        alias,
        completedThrough: 0,
      };
    });
    const group: Group = {
      id: input.id,
      name: input.name,
      revision: 1,
      paused: false,
      mode: input.assistantMemberId ? "assistant" : "mentions",
      ...(input.assistantMemberId ? { assistantMemberId: input.assistantMemberId } : {}),
    };
    this.options.preflightCreate?.(input);
    this.creating.add(input.id);
    try {
      const workers = await prepareGroupWorkers({
        remotes: this.options.remotes,
        input,
        members,
        coordinatorId: ledger.identity(),
        assertWritable: () => this.assertWritable(),
      });
      this.assertWritable();
      this.options.create(input, group, [...members.slice(0, input.members.length), ...workers], intent);
      return this.snapshot(input.id);
    } finally {
      this.creating.delete(input.id);
    }
  }

  create(input: CreateGroupInput): GroupSnapshot {
    this.assertWritable();
    const ledger = this.options.store.groups,
      existing = ledger.group(input.id);
    if (this.creating.has(input.id) || ledger.creationIntentHash(input.id))
      throw new RuntimeServiceError("群创建身份已有原请求。", 409);
    if (existing) {
      const members = ledger.members(input.id);
      if (
        (ledger.creationName(existing.id) ?? existing.name) !== input.name ||
        members.length !== input.members.length ||
        input.members.some((m, i) => {
          const old = members[i],
            conversation = this.options.store.conversations().find((c) => c.id === old?.conversationId);
          return (
            !old ||
            old.id !== m.id ||
            old.agentId !== m.agentId ||
            old.conversationId !== m.conversationId ||
            conversation?.cwd !== m.cwd
          );
        })
      )
        throw new RuntimeServiceError("群创建身份已存在但内容不同。", 409);
      return this.snapshot(input.id);
    }
    const group: Group = { id: input.id, name: input.name, revision: 1, paused: false, mode: "mentions" };
    const names = new Set<string>();
    const members = input.members.map((m) => {
      const alias = this.alias(
        m.alias,
        this.options.store.agents().find((agent) => agent.id === m.agentId)?.name ?? m.agentId,
      );
      if (names.has(groupAliasKey(alias))) throw new RuntimeServiceError("群成员名称已使用，请指定唯一别名。", 409);
      names.add(groupAliasKey(alias));
      return {
        id: m.id,
        groupId: group.id,
        agentId: m.agentId,
        conversationId: m.conversationId,
        cwd: m.cwd,
        alias,
        completedThrough: 0,
      };
    });
    this.options.create(input, group, members);
    return this.snapshot(group.id);
  }
  private alias(input: string | undefined, fallback: string) {
    const value = (input ?? fallback).trim();
    if (!value || value.length > 100 || /[\u0000-\u001f\u007f]/u.test(value))
      throw new RuntimeServiceError("群成员名称无效。", 400);
    return value;
  }
  private async directory(path: string | undefined) {
    try {
      if (!path || !isAbsolute(path) || path.length > 4096) throw Error();
      const directory = await realpath(path);
      if (!(await stat(directory)).isDirectory()) throw Error();
      return directory;
    } catch {
      throw new RuntimeServiceError("群成员工作目录必须是已有的本机目录。", 400);
    }
  }
  async manage(id: string, input: GroupMembershipChange) {
    this.assertWritable();
    const ledger = this.options.store.groups;
    const validatedGroup = () => {
      this.assertWritable();
      const group = this.needGroup(id);
      if (group.revision !== input.expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
      return group;
    };
    const group = validatedGroup();
    if (input.action === "add") {
      const cwd = await this.directory(input.cwd);
      validatedGroup();
      const agent = this.options.store.agents().find((entry) => entry.id === input.agentId);
      if (!agent || agent.archived) throw new RuntimeServiceError("本机 Agent 不可加入群。", 409);
      if (
        ledger.member(input.id) ||
        ledger.members(id).some((member) => !member.remote && member.agentId === input.agentId)
      )
        throw new RuntimeServiceError("群成员身份已使用。", 409);
      const alias = this.alias(input.alias, agent.name ?? agent.id);
      this.uniqueAlias(id, alias);
      const member = {
        id: input.id,
        groupId: id,
        agentId: input.agentId,
        conversationId: input.conversationId,
        cwd,
        alias,
        completedThrough: 0,
      };
      this.options.bindLocal(
        { id: member.conversationId, agentId: member.agentId, cwd, title: `${group.name} · 群会话` },
        () => {
          const joined = ledger.system(id, `${alias} 加入了群。`);
          ledger.addMember({ ...member, completedThrough: joined.sequence - 1, historyAfter: joined.sequence - 1 });
          ledger.touch(id);
        },
      );
      return this.snapshot(id);
    }
    const member = ledger.member(input.memberId);
    if (!member || member.groupId !== id || member.departedAt) throw new RuntimeServiceError("当前群成员不存在。", 404);
    if (member.pendingMove || member.remote?.state === "creating")
      throw new RuntimeServiceError("成员绑定正在核对。", 409);
    if (input.action === "edit") {
      const alias = this.alias(input.alias, "");
      this.uniqueAlias(id, alias, member.id);
      if (input.duty.length > 400 || /[\u0000-\u001f\u007f]/u.test(input.duty))
        throw new RuntimeServiceError("群内职责无效。", 400);
      this.options.write(() =>
        ledger.atomic(() => {
          const oldName = ledger.memberName(member);
          ledger.freezeAuthor(member);
          ledger.saveMember({ ...member, alias, duty: input.duty.trim() || undefined, paused: input.paused });
          if (oldName !== alias) ledger.system(id, `${oldName} 更名为 ${alias}。`);
          if ((member.duty ?? "") !== input.duty.trim())
            ledger.system(
              id,
              `${alias} ${input.duty.trim() ? `的职责更新为 ${input.duty.trim()}` : "清除了群内职责"}。`,
            );
          ledger.touch(id);
        }),
      );
      if (!input.paused) this.wake();
      return this.snapshot(id);
    }
    if (input.action === "remove") {
      this.options.write(() =>
        ledger.atomic(() => {
          ledger.freezeAuthor(member);
          ledger.departMember(member, new Date().toISOString());
          if (!member.remote) this.options.store.pauseGroupConversationPlans(member.conversationId, true);
          ledger.system(id, `${ledger.memberName(member)} 离开了群。`);
          if (group.assistantMemberId === member.id) {
            ledger.configureRouting(id, group.revision, "mentions");
            ledger.system(id, "原助理已离群，群已切换为仅 @。");
          } else ledger.touch(id);
        }),
      );
      if (!member.remote) this.options.onCronBindingFrozen?.(member.conversationId);
      return this.snapshot(id);
    }
    if (member.remote) {
      await this.remote.move(member, input);
      return this.snapshot(id);
    }
    if (input.selectionId || input.instanceId) throw new RuntimeServiceError("本机成员目录参数无效。", 400);
    const cwd = await this.directory(input.cwd);
    validatedGroup();
    if (cwd === (member.cwd ?? this.options.store.conversation(member.conversationId)?.cwd))
      throw new RuntimeServiceError("请选择不同的目录。", 409);
    this.options.bindLocal(
      { id: input.conversationId, agentId: member.agentId, cwd, title: `${group.name} · 群会话` },
      () => {
        this.options.store.pauseGroupConversationPlans(member.conversationId);
        const changed = ledger.system(id, `${ledger.memberName(member)} 已更换工作目录。`);
        ledger.moveMember(member, {
          ...member,
          cwd,
          conversationId: input.conversationId,
          completedThrough: changed.sequence,
          historyAfter: changed.sequence,
        });
        ledger.touch(id);
      },
      true,
    );
    this.options.onCronBindingFrozen?.(member.conversationId);
    return this.snapshot(id);
  }
  private uniqueAlias(groupId: string, alias: string, id?: string) {
    const ledger = this.options.store.groups;
    if (
      ledger
        .members(groupId)
        .some((member) => member.id !== id && groupAliasKey(ledger.memberName(member)) === groupAliasKey(alias))
    )
      throw new RuntimeServiceError("群成员名称已使用，请指定唯一别名。", 409);
  }
  async pause(id: string, expectedRevision: number, paused: boolean): Promise<Group> {
    this.assertWritable();
    const group = this.needGroup(id);
    if (group.revision !== expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    const value = this.options.write(() => this.options.store.groups.pause(id, expectedRevision, paused));
    if (!paused) this.wake();
    if (paused) await this.remote.wait(id);
    return value;
  }
  configureRouting(id: string, expectedRevision: number, mode: "mentions" | "assistant", assistantMemberId?: string) {
    this.assertWritable();
    const group = this.needGroup(id),
      ledger = this.options.store.groups;
    if (group.revision !== expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    if (
      (mode !== "mentions" && mode !== "assistant") ||
      (mode === "assistant" && !ledger.members(id).some((member) => member.id === assistantMemberId)) ||
      (mode === "mentions" && assistantMemberId !== undefined)
    )
      throw new RuntimeServiceError("助理模式必须选择本群成员，仅@模式不设置助理。", 400);
    return this.options.write(() =>
      ledger.atomic(() => {
        const next = ledger.configureRouting(id, expectedRevision, mode, assistantMemberId);
        if (group.assistantMemberId !== assistantMemberId)
          ledger.system(
            id,
            assistantMemberId
              ? `${ledger.memberName(ledger.member(assistantMemberId)!)} 接任群助理。`
              : "群已切换为仅 @。",
          );
        return next;
      }),
    );
  }
  continue(id: string, expectedRevision: number): Group {
    this.assertWritable();
    const group = this.needGroup(id);
    if (group.revision !== expectedRevision) throw new RuntimeServiceError("群配置已变化，请重新读取。", 409);
    const value = this.options.write(() => this.options.store.groups.continue(id, expectedRevision));
    this.wake();
    return value;
  }
  withdraw(groupId: string, deliveryId: string) {
    this.assertWritable();
    const ledger = this.options.store.groups;
    const delivery = ledger.delivery(deliveryId);
    if (!delivery || delivery.groupId !== groupId) throw new RuntimeServiceError("群投递不存在。", 404);
    if (delivery.state === "cancelled") return publicDelivery(delivery);
    if (delivery.state !== "pending") throw new RuntimeServiceError("投递已入队或仍待确认，请从原执行停止。", 409);
    const cancelled = { ...delivery, state: "cancelled" as const, error: "真人已撤回未入队投递。" };
    this.options.write(() => ledger.save(cancelled));
    this.wake();
    return publicDelivery(cancelled);
  }
  async steer(input: GroupSteeringInput) {
    this.assertWritable();
    const ledger = this.options.store.groups;
    if (!input.input.trim() || Buffer.byteLength(input.input) > 64_000)
      throw new RuntimeServiceError("插话不能为空或超过 64 KB。", 400);
    const old = ledger.steering(input.id);
    if (old) {
      if (Object.entries(input).some(([key, value]) => old[key as keyof GroupSteeringInput] !== value))
        throw new RuntimeServiceError("原插话身份已记录不同内容，请核对。", 409);
      return old;
    }
    if (ledger.message(input.id) || this.options.store.steeringById(input.id))
      throw new RuntimeServiceError("原插话身份已被使用。", 409);
    if (
      ledger
        .groupSteering(input.groupId)
        .some(
          (entry) =>
            entry.deliveryId === input.deliveryId &&
            entry.attempt === input.attempt &&
            ["sending", "unknown"].includes(entry.state),
        )
    )
      throw new RuntimeServiceError("本轮已有插话待核对，请按原请求身份读取。", 409);
    const delivery = ledger.delivery(input.deliveryId);
    if (!delivery || delivery.groupId !== input.groupId) throw new RuntimeServiceError("群投递不存在。", 404);
    if (delivery.state !== "active") throw new RuntimeServiceError("原群投递不在运行状态。", 409);
    const member = ledger.memberForDelivery(delivery);
    if (!member) throw new RuntimeServiceError("原成员会话不存在。", 409);
    const remote = member.remote;
    const instanceId = remote && this.options.remotes.state(remote.hostId).runtime?.instanceId;
    if (
      remote &&
      (this.options.remotes.state(remote.hostId).phase !== "connected" ||
        !instanceId ||
        instanceId !== remote.instanceId)
    )
      throw new RuntimeServiceError("原执行设备未连接，请核对设备。", 409);
    if (!remote && !this.options.steer) throw new RuntimeServiceError("原执行设备不支持插话。", 409);
    const intent: GroupSteering = {
      ...input,
      conversationId: member.conversationId,
      executionId: delivery.executionId,
      ...(remote ? { bindingId: remote.bindingId } : {}),
      state: "sending",
    };
    this.options.write(() => ledger.createSteering(intent));
    this.wake();
    try {
      const receipt = remote
        ? await this.options.remotes.groupSteering(
            remote.hostId,
            instanceId!,
            remote.bindingId,
            remote.coordinatorId,
            intent,
            true,
          )
        : await this.options.steer!(nativeGroupSteering(intent));
      return this.options.write(() => projectGroupSteering(this.options.store, intent, receipt));
    } catch (error) {
      if (!(error instanceof RuntimeServiceError || error instanceof RemoteError)) throw error;
      const state =
        error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408 ? "rejected" : "unknown";
      return this.options.write(() => ledger.settleSteering({ ...intent, state, error: error.message }));
    }
  }
  private matchPublication(groupId: string, input: GroupMessageInput, digest?: string): GroupMessage | undefined {
    const ledger = this.options.store.groups;
    const old = ledger.message(input.id);
    if (!old) return;
    if (
      old.groupId !== groupId ||
      old.author !== "user" ||
      old.steeringDeliveryId !== undefined ||
      old.text !== input.text ||
      old.quote?.messageId !== input.quoteMessageId ||
      old.mentionAll !== input.mentionAll ||
      JSON.stringify(old.mentions) !== JSON.stringify(input.mentions) ||
      !sameGroupMentionRanges(old.mentionRanges, input.mentionRanges) ||
      ledger.pathPublicationProof(input.id) !== digest
    )
      throw new RuntimeServiceError("消息身份已存在但内容不同。", 409);
    return old;
  }
  uploadImage(input: GroupImageUpload) {
    this.assertWritable();
    this.needGroup(input.groupId);
    return stageGroupImage(this.options.store, input);
  }
  thumbnail(input: GroupImageTarget) {
    return readGroupThumbnail(this.options.store, input);
  }
  pathMessageProof(groupId: string, input: GroupMessageInput) {
    return { accepted: !!this.matchPublication(groupId, input, publicationDigest(input)) };
  }
  async publish(groupId: string, input: GroupMessageInput) {
    const { paths: refs, knowledgeReferences: knowledgeIds, ...message } = input;
    if (input.imageIds !== undefined && !validGroupImageIds(input.imageIds))
      throw new RuntimeServiceError("群图片引用无效。", 400);
    if (!input.text.trim() && !refs?.length && !knowledgeIds?.length && !input.imageIds?.length)
      throw new RuntimeServiceError("群消息不能为空。", 400);
    if (knowledgeIds !== undefined && !validKnowledgeReferences(knowledgeIds))
      throw new RuntimeServiceError("知识库引用无效或超过数量上限。", 400);
    const digest = publicationDigest(input);
    if (!digest) return this.post(groupId, message);
    this.assertWritable();
    this.needGroup(groupId);
    const previous = this.matchPublication(groupId, input, digest);
    if (previous) return previous;
    if ((refs?.length ?? 0) > 20) throw new RuntimeServiceError("本条消息的路径引用超过上限。", 400);
    // Resolve device paths first. Read saved knowledge at publication, after rechecking any racing receipt.
    const paths: GroupLabeledPath[] = [];
    for (const reference of refs ?? []) paths.push(await this.resolvePathReference(groupId, reference));
    this.assertWritable();
    const published = this.matchPublication(groupId, input, digest);
    if (published) return published;
    for (const ref of refs ?? []) this.pathMember(groupId, ref.memberId, ref.conversationId);
    return this.post(groupId, message, {
      digest,
      paths,
      references: this.options.attachments ? refs : undefined,
      knowledgeIds,
    });
  }
  private freezeKnowledge(ids: readonly string[]): GroupKnowledgeReference[] {
    const read = this.options.readKnowledge;
    if (!read) throw new RuntimeServiceError("当前群无法读取知识库引用。", 409);
    const documents: GroupKnowledgeReference[] = [];
    let bytes = 0;
    for (const id of ids) {
      let text: string;
      try {
        text = read(id.slice(0, -3));
      } catch {
        throw new RuntimeServiceError("知识库文档已不可用或超出限制，请重新选择。", 409);
      }
      bytes += Buffer.byteLength(text);
      if (bytes > 1_000_000) throw new RuntimeServiceError("知识库引用超过分派输入上限，请减少引用。", 400);
      documents.push({ id, text });
    }
    return documents;
  }
  async resolvePathReference(groupId: string, reference: GroupPathReference): Promise<GroupLabeledPath> {
    const { member, binding } = this.pathMember(groupId, reference.memberId, reference.conversationId);
    const remote = member.remote;
    const source = reference.sourceConversationId ?? binding.conversationId;
    if (!reference.sourceConversationId && (reference.sourceHostId || reference.sourceInstanceId))
      throw new RuntimeServiceError("路径来源设备身份无效。", 400);
    if (
      reference.sourceConversationId &&
      (reference.sourceHostId !== remote?.hostId || reference.sourceInstanceId !== remote?.instanceId)
    )
      throw new RuntimeServiceError("文件树来源与所选收件组的来源设备不一致，请重新选择。", 409);
    const path = remote
      ? await this.options.remotes.groupPathReference(remote, reference)
      : await this.options.workspaces?.validateGroupPath(
          source,
          reference.scopeId,
          reference,
          reference.sourceConversationId ? undefined : binding,
        );
    if (!path) throw new RuntimeServiceError("原文件作用域不可用，请重新选择。", 409);
    const current = this.pathMember(groupId, reference.memberId, reference.conversationId);
    if (current.binding.cwd !== binding.cwd || current.member.remote?.bindingId !== remote?.bindingId)
      throw new RuntimeServiceError("原成员目录已变化，请重新选择。", 409);
    return {
      ...path,
      sourceDevice: remote ? this.options.remotes.store.host(remote.hostId).name : "主 Server",
      ...(remote ? { sourceHostId: remote.hostId } : {}),
    };
  }
  post(
    groupId: string,
    input: Omit<GroupMessageInput, "paths" | "knowledgeReferences">,
    privateReferences?: {
      digest: string;
      paths: readonly GroupLabeledPath[];
      references?: readonly GroupPathReference[];
      knowledgeIds?: readonly string[];
    },
  ) {
    this.assertWritable();
    this.needGroup(groupId);
    const ledger = this.options.store.groups,
      members = ledger.members(groupId);
    const old = this.matchPublication(groupId, input, privateReferences?.digest);
    if (old) return old;
    if (
      new Set(input.mentions).size !== input.mentions.length ||
      input.mentions.some((id) => !members.some((m) => m.id === id))
    )
      throw new RuntimeServiceError("@ 成员不属于本群或重复。", 400);
    if (input.mentionRanges !== undefined && !validGroupMentionRanges(input.mentionRanges, input.text, input.mentions))
      throw new RuntimeServiceError("群消息的提及位置无效。", 400);
    const imageIds = input.imageIds ?? [];
    if (imageIds.some((imageId) => !this.options.store.groupImages.has({ groupId, messageId: input.id, imageId })))
      throw new RuntimeServiceError("群图片还没有上传，或不属于这条消息。", 400);
    if (ledger.steering(input.id)) throw new RuntimeServiceError("消息身份已被群插话使用。", 409);
    const { quoteMessageId } = input;
    const quoted = quoteMessageId ? ledger.message(quoteMessageId) : undefined;
    if (quoteMessageId && (!quoted || quoted.groupId !== groupId))
      throw new RuntimeServiceError("引用必须来自本群公开消息。", 400);
    const group = this.needGroup(groupId),
      router =
        !input.mentionAll && input.mentions.length === 0 && group.mode === "assistant"
          ? group.assistantMemberId
          : undefined;
    const recipients = input.mentionAll ? members.map(({ id }) => id) : router ? [router] : input.mentions;
    const knowledgeIds = privateReferences?.knowledgeIds;
    const previews: GroupAttachmentPreview[] = imageIds.map((id) => ({ kind: "image", id }));
    const sources: GroupAttachmentSource[] = imageIds.map((imageId) => ({ kind: "image", id: randomUUID(), imageId }));
    for (const [index, reference] of (privateReferences?.references ?? []).entries()) {
      const id = randomUUID();
      previews.push({ kind: reference.kind, id, path: reference.path });
      sources.push({
        kind: "workspace",
        id: randomUUID(),
        reference,
        sourceDevice: privateReferences!.paths[index]!.sourceDevice,
      });
    }
    for (const path of knowledgeIds ?? []) {
      let document: ReturnType<NonNullable<Options["describeKnowledge"]>> | undefined;
      try {
        document = this.options.describeKnowledge?.(path.slice(0, -3));
      } catch {
        throw new RuntimeServiceError("知识库文档已不可用，请重新选择。", 409);
      }
      if (!document) continue;
      const id = randomUUID();
      previews.push({ kind: "knowledge", id, title: document.title, summary: document.summary });
      sources.push({ kind: "knowledge", id: randomUUID(), documentKey: document.documentKey, sourcePath: path });
    }
    const knowledgeReferences =
      knowledgeIds?.length && !this.options.describeKnowledge ? this.freezeKnowledge(knowledgeIds) : undefined;
    const deliveries = recipients.map((memberId) => ({
      id: randomUUID(),
      groupId,
      memberId,
      triggerMessageId: input.id,
      executionId: randomUUID(),
      state: "pending" as const,
      source: router ? ("assistant-router" as const) : ("user-mention" as const),
      purpose: router ? ("router" as const) : ("reply" as const),
      ...(!privateReferences?.references?.length && privateReferences?.paths.length
        ? { pathReferences: privateReferences.paths }
        : {}),
      ...(knowledgeReferences ? { knowledgeReferences } : {}),
    }));
    const publication: Omit<GroupMessage, "sequence"> = {
      id: input.id,
      text: input.text,
      mentions: input.mentions,
      ...(previews.length ? { attachments: previews } : {}),
      ...(input.mentionAll ? { mentionAll: true } : {}),
      ...(input.mentionRanges?.length ? { mentionRanges: input.mentionRanges } : {}),
      groupId,
      author: "user",
      ...(quoted ? { quote: plainGroupMessage(quoted) } : {}),
      routing: { mode: group.mode, ...(router ? { assistantMemberId: router } : {}) },
      createdAt: new Date().toISOString(),
    };
    if (
      deliveries.some(
        ({ memberId }) =>
          !groupTurnFits(
            { ...publication, sequence: Number.MAX_SAFE_INTEGER },
            memberId,
            privateReferences?.references?.length ? undefined : privateReferences?.paths,
            knowledgeReferences,
            groupAttachmentReferences(sources),
          ),
      )
    )
      throw new RuntimeServiceError("本次消息连同引用超过分派输入上限，请缩短正文。", 400);
    const message = this.options.write(() =>
      ledger.atomic(() => {
        const publicMessage = ledger.post(publication, deliveries, true);
        if (privateReferences) ledger.setPathPublicationProof(publicMessage.id, privateReferences.digest);
        this.options.store.groupImages.claim(groupId, input.id, imageIds);
        this.options.store.groupImages.saveSources(groupId, input.id, sources);
        return publicMessage;
      }),
    );
    this.wake();
    return message;
  }
  /** Bootstrap invokes only after API is listening. Polling reads persisted execution state. */
  start() {
    this.assertWritable();
    this.tick();
    this.arm();
  }
  seal(): Promise<void> {
    this.sealed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    return this.remote.seal();
  }
  private arm() {
    if (this.sealed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try {
        this.tick();
        this.arm();
      } catch (error) {
        this.error = "群投递暂不可用，请核对服务状态。";
        void this.seal().catch(() => {});
        this.options.fault(error);
      }
    }, 200);
    this.timer.unref();
  }
  private wake() {
    if (!this.sealed) this.arm();
  }
  /** Kept explicit for deterministic tests; no live observer writes the ledger. */
  tick() {
    if (this.sealed || this.ticking) return;
    this.ticking = true;
    try {
      this.options.assertWritable();
      const ledger = this.options.store.groups;
      for (const intent of ledger.unconfirmedSteering()) {
        const receipt = this.options.store.steeringById(intent.id);
        if (receipt && receipt.state !== "sending")
          this.options.write(() => projectGroupSteering(this.options.store, intent, receipt));
      }
      for (const entry of ledger.pendingOutbox())
        this.options.write(() =>
          ledger.atomic(() => {
            ledger.importOutbox(entry);
            ledger.acknowledgeOutbox(entry.id, ledger.outboxPublication(entry.id));
            ledger.acknowledgeImport(entry.id);
          }),
        );
      for (const group of ledger.groups())
        for (const member of [...ledger.allMembers(group.id), ...ledger.oldBindings(group.id)])
          if (member.remote) this.remote.poll(member);
      for (const summary of ledger.waitingSummaries()) {
        const origin = ledger.member(summary.memberId);
        if (!origin || origin.departedAt || origin.conversationId !== summary.conversationId) {
          const reason = origin && !origin.departedAt ? "原助理成员已更换会话。" : "原助理成员已离群。";
          this.options.write(() => ledger.finishSummary(summary, reason));
          continue;
        }
        const prepared = prepareGroupSummary(ledger, summary, origin);
        if (typeof prepared === "string") this.options.write(() => ledger.finishSummary(summary, prepared));
        else if (prepared) {
          const delivery = this.freeze(prepared.delivery, origin, prepared.cutoff, prepared.rendered);
          this.options.write(() => ledger.finishSummary(summary, delivery));
        }
      }
      for (const delivery of ledger.unfinished()) {
        const member = ledger.memberForDelivery(delivery)!;
        if (member.remote && delivery.state !== "pending") {
          this.remote.schedule(member, delivery);
          continue;
        }
        if (delivery.state !== "pending") {
          this.project(delivery);
          continue;
        }
        const summaryOriginError = ledger.summaryOriginError(delivery);
        if (summaryOriginError) {
          this.options.write(() => ledger.save({ ...delivery, state: "cancelled", error: summaryOriginError }));
          continue;
        }
        if (!ledger.canAdmit(delivery)) continue;
        const head = ledger.admissionHead(delivery.groupId, delivery.memberId);
        if (head?.id !== delivery.id) continue;
        if (
          ledger
            .deliveries(delivery.groupId)
            .some((d) => d.memberId === delivery.memberId && ["dispatching", "active", "unknown"].includes(d.state))
        )
          continue;
        if (delivery.summary) {
          this.admitFrozen(member, delivery);
          continue;
        }
        const trigger = ledger.message(delivery.triggerMessageId)!;
        const cutoff = delivery.continuation?.cutoffSequence ?? trigger.sequence;
        const attachmentReferences = groupAttachmentReferences(this.attachmentSources(delivery));
        const rendered =
          delivery.source === "cron"
            ? { messages: [] as GroupMessage[], input: delivery.input! }
            : delivery.browserReady
              ? {
                  messages: [] as GroupMessage[],
                  input: JSON.stringify({
                    type: "browser-ready",
                    groupId: delivery.groupId,
                    memberId: member.id,
                    sessionId: delivery.browserReady.sessionId,
                    page: delivery.browserReady.details,
                    notice: "浏览器已可用。这是仅发给你的应用系统通知，请重新读取浏览器状态。",
                  }),
                }
              : groupTurn(
                  {
                    groupId: delivery.groupId,
                    replyingToMessageId: trigger.id,
                    memberId: member.id,
                    ...(attachmentReferences.length ? { attachmentReferences } : {}),
                    ...(delivery.pathReferences ? { pathReferences: delivery.pathReferences } : {}),
                    ...(delivery.knowledgeReferences ? { knowledgeReferences: delivery.knowledgeReferences } : {}),
                    ...(delivery.continuation
                      ? {
                          continuation: {
                            type: "browser-continuation",
                            intentId: delivery.continuation.intentId,
                            sourceDeliveryId: delivery.continuation.sourceDeliveryId,
                            notice: delivery.continuation.notice,
                            page: delivery.continuation.details,
                            cutoffSequence: cutoff,
                            originalTrigger: trigger,
                          },
                        }
                      : {}),
                  },
                  trigger,
                  ledger.turnHistory(delivery.groupId, member.completedThrough, cutoff, member.id, trigger.id),
                );
        if (!rendered) {
          this.options.write(() => ledger.save({ ...delivery, state: "failed", error: "触发消息超过分派输入上限。" }));
          continue;
        }
        this.admitFrozen(member, this.freeze(delivery, member, cutoff, rendered));
      }
    } finally {
      this.ticking = false;
    }
  }
  private attachmentSources(delivery: GroupDelivery) {
    return !delivery.continuation &&
      !delivery.browserReady &&
      ["user-mention", "assistant-router"].includes(delivery.source ?? "user-mention")
      ? this.options.store.groupImages.sources(delivery.groupId, delivery.triggerMessageId)
      : [];
  }
  private freeze(
    delivery: GroupDelivery,
    member: GroupMember,
    cutoff: number,
    rendered: { input: string; messages: GroupMessage[] },
  ): GroupDelivery {
    const ledger = this.options.store.groups;
    const root = delivery.continuation ? ledger.browserRootDelivery(delivery) : undefined;
    const attachmentIds = this.attachmentSources(delivery).map(({ id }) => id);
    return {
      ...delivery,
      fromSequence: member.completedThrough,
      throughSequence:
        delivery.browserReady || delivery.source === "cron"
          ? member.completedThrough
          : delivery.continuation
            ? Math.max(member.completedThrough, cutoff)
            : cutoff,
      input: rendered.input,
      toolContext: {
        coordinatorId: ledger.identity(),
        groupId: delivery.groupId,
        memberId: member.id,
        triggerMessageId: delivery.triggerMessageId,
        sourceEpochId: this.needGroup(delivery.groupId).rounds!.epochId,
        ...(attachmentIds.length ? { attachmentIds } : {}),
        ...(delivery.browserReady
          ? {}
          : {
              history: { after: ledger.historyAfter(member), through: cutoff },
            }),
        readableMessageIds: [
          ...new Set([
            ...(delivery.browserReady ? [] : [delivery.triggerMessageId]),
            ...rendered.messages.slice(-512).map((message) => message.id),
          ]),
        ],
        purpose: delivery.purpose ?? "reply",
        roster: ledger.members(delivery.groupId).map((peer) => ({
          id: peer.id,
          name: ledger.memberName(peer),
          ...(peer.duty ? { duty: peer.duty } : {}),
          accepting:
            !peer.paused &&
            !this.needGroup(delivery.groupId).paused &&
            (peer.remote
              ? peer.remote.state === "ready" && this.options.remotes.state(peer.remote.hostId).phase === "connected"
              : !this.options.store.agents().find((agent) => agent.id === peer.agentId)?.manuallyPaused),
        })),
        ...(root?.purpose === "router" ? { dispatchRootExecutionId: root.executionId } : {}),
      },
    };
  }
  private admitFrozen(member: GroupMember, frozen: GroupDelivery) {
    const ledger = this.options.store.groups;
    if (member.remote) {
      this.remote.schedule(member, frozen);
      return;
    }
    try {
      this.options.admit(frozen);
    } catch (error) {
      // Validation can fail before admission. If a queued record exists, preserve and inspect it.
      const execution = this.options.store.execution(frozen.executionId);
      if (execution) this.project(ledger.delivery(frozen.id)!);
      else if (error instanceof RuntimeServiceError || error instanceof EngineConfigurationError)
        this.options.write(() => ledger.save({ ...frozen, state: "failed", error: error.message }));
      else throw error;
    }
  }
  private project(delivery: GroupDelivery) {
    const ledger = this.options.store.groups,
      execution = this.options.store.execution(delivery.executionId);
    if (!execution) {
      if (delivery.state !== "unknown")
        this.options.write(() =>
          ledger.save({ ...delivery, state: "unknown", error: "投递执行记录未找到，请核对；不会自动重发。" }),
        );
      return;
    }
    const member = ledger.memberForDelivery(delivery)!;
    if (execution.conversationId !== member.conversationId || execution.input !== delivery.input)
      throw new Error("Group execution identity changed");
    if (delivery.continuation && execution.attempts === 0 && !execution.nativeTurnId) {
      const intent = this.options.store.browsers.continuation(delivery.continuation.intentId);
      if (intent && (execution.status === "paused" || (execution.status === "cancelled" && intent.shutdownDeferred)))
        return;
    }
    if (execution.status === "completed") {
      this.options.write(() =>
        ledger.complete(delivery, {
          id: randomUUID(),
          groupId: delivery.groupId,
          author: "member",
          memberId: delivery.memberId,
          causeMessageId: delivery.triggerMessageId,
          deliveryId: delivery.id,
          text: execution.output ?? "",
          mentions: [],
          createdAt: new Date().toISOString(),
        }),
      );
    } else if (["failed", "cancelled", "unknown", "paused"].includes(execution.status)) {
      const state = execution.status === "paused" ? "unknown" : (execution.status as GroupDelivery["state"]);
      if (delivery.state !== state)
        this.options.write(() =>
          ledger.save({
            ...delivery,
            state,
            error: execution.error ?? (state === "unknown" ? "执行需核对，不自动恢复或重发。" : undefined),
          }),
        );
    }
  }
  private needGroup(id: string) {
    const group = this.options.store.groups.group(id);
    if (!group) throw new RuntimeServiceError("群不存在。", 404);
    return group;
  }
  private assertWritable() {
    if (this.options.enabled === false)
      throw new RuntimeServiceError("远端托管服务不协调群聊，请由本机服务操作。", 409);
    if (this.sealed) throw new RuntimeServiceError("群聊已停止分派。", 503);
    this.options.assertWritable();
  }
}
