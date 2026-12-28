import {
  isGroupMembershipChange,
  isAgentAvatar,
  validKnowledgeReferences,
  validGroupMentionRanges,
  validGroupImageIds,
  isImageUploadId,
  groupImageRequestBodyLimit,
  isGroupProfileUpdate,
  isGroupSidebarPreferencesPatch,
  type CreateGroupInput,
  type GroupPathReference,
  type RemoteDirectorySelection,
  type RemoteGroupMemberInput,
} from "@cwb/runtime-core";
class GroupInputError extends Error {
  readonly statusCode = 400;
}
const object = (value: unknown, keys: readonly string[]) => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new GroupInputError("群请求包含不支持的字段。");
  return value as Record<string, unknown>;
};
export const groupId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value))
    throw new GroupInputError("群、成员或执行身份无效。");
  return value;
};
export function groupProfileInput(value: unknown) {
  const input = object(value, ["groupId", "profile"]);
  if (!isGroupProfileUpdate(input.profile)) throw new GroupInputError("群名称、头像或资料版本无效。");
  return { groupId: groupId(input.groupId), profile: input.profile };
}
export function groupSidebarInput(value: unknown) {
  const input = object(value, ["groupId", "patch"]);
  if (!isGroupSidebarPreferencesPatch(input.patch)) throw new GroupInputError("群列表偏好或已读位置无效。");
  return { groupId: groupId(input.groupId), patch: input.patch };
}
const uuid = (value: unknown) => {
  const id = groupId(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    throw new GroupInputError("设备或目录凭据身份无效。");
  return id;
};
const revision = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw new GroupInputError("群配置版本无效。");
  return value as number;
};
export function createGroupInput(
  value: unknown,
  directories: ReadonlySet<string>,
  selections: ReadonlyMap<string, RemoteDirectorySelection> = new Map(),
): CreateGroupInput {
  const input = object(value, ["id", "name", "members", "remoteMembers", "assistantMemberId", "avatar"]);
  const id = groupId(input.id);
  const remoteRows = input.remoteMembers;
  if (remoteRows !== undefined && (!Array.isArray(remoteRows) || remoteRows.length > 20))
    throw new GroupInputError("远端成员清单无效。");
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 200 ||
    !Array.isArray(input.members) ||
    input.members.length + (remoteRows?.length ?? 0) > 20
  )
    throw new GroupInputError("群名称或成员清单无效。");
  const members = input.members.map((value) => {
    const member = object(value, ["id", "agentId", "conversationId", "cwd", "alias"]);
    if (typeof member.cwd !== "string" || !directories.has(member.cwd))
      throw new GroupInputError("请先使用原生选择器选择成员工作目录。");
    return {
      id: groupId(member.id),
      agentId: groupId(member.agentId),
      conversationId: groupId(member.conversationId),
      cwd: member.cwd,
      ...aliasField(member.alias),
    };
  });
  if (
    ["id", "agentId", "conversationId"].some(
      (key) => new Set(members.map((member) => member[key as keyof typeof member])).size !== members.length,
    )
  )
    throw new GroupInputError("群成员、Agent或专用会话身份重复。");
  const remoteMembers = remoteRows?.map((value) => {
    const { cwd, ...raw } = object(value, [
      "id",
      "hostId",
      "instanceId",
      "agentId",
      "conversationId",
      "selectionId",
      "alias",
      "cwd",
    ]);
    const { groupId: _group, ...remote } = remoteGroupMemberInput({ ...raw, groupId: id }, selections);
    if (typeof cwd !== "string" || selections.get(remote.selectionId)?.path !== cwd)
      throw new GroupInputError("远端工作目录与选择不一致。");
    return { ...remote, cwd };
  });
  const assistantMemberId = input.assistantMemberId === undefined ? undefined : groupId(input.assistantMemberId);
  const avatar = input.avatar;
  if (avatar !== undefined && (!isAgentAvatar(avatar) || !avatar.startsWith("data:image/png;")))
    throw new GroupInputError("群头像无效。");
  return {
    id,
    name: input.name,
    members,
    ...(remoteMembers ? { remoteMembers } : {}),
    ...(assistantMemberId ? { assistantMemberId } : {}),
    ...(avatar ? { avatar } : {}),
  };
}
export function groupMessageInput(value: unknown) {
  const input = object(value, [
    "groupId",
    "id",
    "text",
    "mentions",
    "imageIds",
    "quoteMessageId",
    "paths",
    "knowledgeReferences",
    "mentionRanges",
    "mentionAll",
  ]);
  const imageIds = input.imageIds;
  if (imageIds !== undefined && !validGroupImageIds(imageIds)) throw new GroupInputError("群图片引用无效。");
  const references = input.knowledgeReferences;
  if (references !== undefined && !validKnowledgeReferences(references))
    throw new GroupInputError("知识库引用格式无效。");
  if (
    typeof input.text !== "string" ||
    (!input.text.trim() &&
      !(Array.isArray(input.paths) && input.paths.length) &&
      !references?.length &&
      !imageIds?.length) ||
    Buffer.byteLength(input.text, "utf8") > 1000000 ||
    !Array.isArray(input.mentions) ||
    input.mentions.length > 20 ||
    new Set(input.mentions).size !== input.mentions.length
  )
    throw new GroupInputError("群消息或@成员清单无效。");
  if (input.mentionAll !== undefined && input.mentionAll !== true) throw new GroupInputError("全员提及标记无效。");
  const ranges = input.mentionRanges;
  if (ranges !== undefined && !validGroupMentionRanges(ranges, input.text, input.mentions))
    throw new GroupInputError("群消息的提及位置无效。");
  if (input.paths !== undefined && (!Array.isArray(input.paths) || input.paths.length > 20))
    throw new GroupInputError("路径引用数量无效。");
  const paths = (input.paths as unknown[] | undefined)?.map((raw): GroupPathReference => {
    const item = object(raw, [
      "memberId",
      "conversationId",
      "sourceConversationId",
      "sourceHostId",
      "sourceInstanceId",
      "scopeId",
      "path",
      "kind",
    ]);
    if (
      (item.kind !== "file" && item.kind !== "directory") ||
      typeof item.scopeId !== "string" ||
      !/^[a-f0-9]{64}$/.test(item.scopeId) ||
      typeof item.path !== "string" ||
      !item.path.length ||
      item.path.length > 4096 ||
      item.path.includes("\0")
    )
      throw new GroupInputError("路径引用作用域或类型无效。");
    return {
      memberId: groupId(item.memberId),
      conversationId: groupId(item.conversationId),
      kind: item.kind,
      path: item.path,
      scopeId: item.scopeId,
      ...(item.sourceConversationId === undefined ? {} : { sourceConversationId: groupId(item.sourceConversationId) }),
      ...(item.sourceHostId === undefined ? {} : { sourceHostId: uuid(item.sourceHostId) }),
      ...(item.sourceInstanceId === undefined ? {} : { sourceInstanceId: uuid(item.sourceInstanceId) }),
    };
  });
  return {
    groupId: groupId(input.groupId),
    id: groupId(input.id),
    text: input.text,
    ...(paths?.length ? { paths } : {}),
    ...(references?.length ? { knowledgeReferences: references } : {}),
    mentions: input.mentions.map(groupId),
    ...(imageIds?.length ? { imageIds } : {}),
    ...(input.mentionAll === true ? { mentionAll: true as const } : {}),
    ...(ranges?.length ? { mentionRanges: ranges } : {}),
    ...(input.quoteMessageId !== undefined ? { quoteMessageId: groupId(input.quoteMessageId) } : {}),
  };
}
export function groupPathSearchInput(value: unknown) {
  const input = object(value, ["groupId", "memberId", "conversationId", "query"]);
  if (typeof input.query !== "string" || input.query.length > 256 || input.query.includes("\0"))
    throw new GroupInputError("路径搜索无效。");
  return {
    ...groupMemberInput({ groupId: input.groupId, memberId: input.memberId }),
    conversationId: groupId(input.conversationId),
    query: input.query,
  };
}
export function groupPathTargetsInput(value: unknown) {
  const input = object(value, ["remote"]);
  if (input.remote === undefined) return {};
  const remote = object(input.remote, ["hostId", "instanceId"]);
  return { remote: { hostId: uuid(remote.hostId), instanceId: uuid(remote.instanceId) } };
}
export function groupSteeringInput(value: unknown) {
  const input = object(value, ["groupId", "deliveryId", "id", "attempt", "nativeTurnId", "input"]);
  if (
    typeof input.input !== "string" ||
    !input.input.trim() ||
    input.input.length > 16_000 ||
    typeof input.nativeTurnId !== "string" ||
    !input.nativeTurnId.trim() ||
    input.nativeTurnId.length > 200
  )
    throw new GroupInputError("原生回合身份或插话正文无效。");
  return {
    groupId: groupId(input.groupId),
    deliveryId: groupId(input.deliveryId),
    id: groupId(input.id),
    attempt: revision(input.attempt),
    nativeTurnId: input.nativeTurnId,
    input: input.input,
  };
}
export function groupDeliveryInput(value: unknown) {
  const input = object(value, ["groupId", "deliveryId"]);
  return { groupId: groupId(input.groupId), deliveryId: groupId(input.deliveryId) };
}
export function groupPauseInput(value: unknown) {
  const input = object(value, ["groupId", "expectedRevision", "paused"]);
  if (typeof input.paused !== "boolean") throw new GroupInputError("群暂停状态无效。");
  return { groupId: groupId(input.groupId), expectedRevision: revision(input.expectedRevision), paused: input.paused };
}
export function groupContinueInput(value: unknown) {
  const input = object(value, ["groupId", "expectedRevision"]);
  return { groupId: groupId(input.groupId), expectedRevision: revision(input.expectedRevision) };
}
export function groupRoutingInput(value: unknown) {
  const input = object(value, ["groupId", "expectedRevision", "mode", "assistantMemberId"]);
  if (
    (input.mode !== "mentions" && input.mode !== "assistant") ||
    (input.mode === "assistant" && input.assistantMemberId === undefined) ||
    (input.mode === "mentions" && input.assistantMemberId !== undefined)
  )
    throw new GroupInputError("群路由模式或助理选择无效。");
  return {
    groupId: groupId(input.groupId),
    expectedRevision: revision(input.expectedRevision),
    mode: input.mode as "mentions" | "assistant",
    ...(input.assistantMemberId !== undefined ? { assistantMemberId: groupId(input.assistantMemberId) } : {}),
  };
}
export function remoteGroupMemberInput(
  value: unknown,
  selections: ReadonlyMap<string, RemoteDirectorySelection>,
): RemoteGroupMemberInput & { groupId: string } {
  const input = object(value, [
      "groupId",
      "id",
      "hostId",
      "instanceId",
      "agentId",
      "conversationId",
      "selectionId",
      "alias",
    ]),
    hostId = uuid(input.hostId),
    instanceId = uuid(input.instanceId),
    selectionId = uuid(input.selectionId),
    selection = selections.get(selectionId);
  if (
    !selection ||
    selection.hostId !== hostId ||
    selection.instanceId !== instanceId ||
    !Number.isFinite(Date.parse(selection.expiresAt)) ||
    Date.parse(selection.expiresAt) <= Date.now()
  )
    throw new GroupInputError("请先在当前远端设备实例选择工作目录。");
  return {
    groupId: groupId(input.groupId),
    id: groupId(input.id),
    hostId,
    instanceId,
    agentId: groupId(input.agentId),
    conversationId: groupId(input.conversationId),
    selectionId,
    ...aliasField(input.alias),
  };
}
export function groupMemberInput(value: unknown) {
  const input = object(value, ["groupId", "memberId"]);
  return { groupId: groupId(input.groupId), memberId: groupId(input.memberId) };
}

const aliasField = (value: unknown) => {
  if (value === undefined) return {};
  if (typeof value !== "string" || !value.trim() || value.length > 100) throw new GroupInputError("群成员名称无效。");
  return { alias: value };
};
export function manageGroupMemberInput(
  value: unknown,
  directories: ReadonlySet<string>,
  selections: ReadonlyMap<string, RemoteDirectorySelection>,
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new GroupInputError("群成员操作格式无效。");
  const { groupId: group, ...input } = value as Record<string, unknown>;
  if (!isGroupMembershipChange(input)) throw new GroupInputError("群成员操作格式无效。");
  if ((input.action === "add" || input.action === "move") && input.cwd && !directories.has(input.cwd))
    throw new GroupInputError("请先选择成员工作目录。");
  if (input.action === "move" && input.selectionId) {
    const selection = selections.get(input.selectionId);
    if (!selection || selection.instanceId !== input.instanceId || !(Date.parse(selection.expiresAt) > Date.now()))
      throw new GroupInputError("请先在当前远端设备实例选择工作目录。");
  }
  return { groupId: groupId(group), ...input };
}

const groupImageKeys = ["groupId", "messageId", "imageId"];
export function groupImageTarget(value: unknown) {
  const input = object(value, groupImageKeys);
  if (!isImageUploadId(input.imageId)) throw new GroupInputError("群图片身份无效。");
  return { groupId: groupId(input.groupId), messageId: groupId(input.messageId), imageId: input.imageId };
}

export function groupImageUpload(value: unknown) {
  const input = object(value, [...groupImageKeys, "data", "thumbnail"]);
  if (
    typeof input.data !== "string" ||
    typeof input.thumbnail !== "string" ||
    input.data.length + input.thumbnail.length > groupImageRequestBodyLimit
  )
    throw new GroupInputError("群图片上传格式无效或超过大小限制。");
  const { data, thumbnail, ...target } = input;
  return { ...groupImageTarget(target), data, thumbnail };
}
