import type { FastifyInstance } from "fastify";
import {
  isGroupMembershipChange,
  isGroupSidebarPreferencesPatch,
  isGroupProfileUpdate,
  knowledgeReferenceLimit,
  groupImageRequestBodyLimit,
  conversationImageCountLimit,
  validGroupImageIds,
  validKnowledgeReferences,
  validGroupMentionRanges,
  type GroupPathSearchInput,
  type GroupMessageInput,
  type GroupSteeringInput,
  type CreateGroupInput,
} from "@cwb/runtime-core";
import { isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import type { GroupService } from "./service.js";
import { RuntimeServiceError } from "../service-errors.js";
const id = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-zA-Z0-9_-]+$" } as const;
const object = (properties: object, required: string[]) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const params = object({ id }, ["id"]);
const referenceKeys = [
  "memberId",
  "conversationId",
  "sourceConversationId",
  "sourceHostId",
  "sourceInstanceId",
  "scopeId",
  "path",
  "kind",
];
const messageBody = object(
  {
    id,
    text: { type: "string", maxLength: 1_000_000 },
    mentions: { type: "array", maxItems: 20, uniqueItems: true, items: id },
    mentionAll: { const: true },
    imageIds: { type: "array", items: id, maxItems: conversationImageCountLimit, uniqueItems: true },
    mentionRanges: {
      type: "array",
      items: object({ memberId: id, start: { type: "integer" }, end: { type: "integer" } }, [
        "memberId",
        "start",
        "end",
      ]),
    },
    quoteMessageId: id,
    knowledgeReferences: {
      type: "array",
      maxItems: knowledgeReferenceLimit,
      uniqueItems: true,
      items: { type: "string" },
    },
    paths: {
      type: "array",
      maxItems: 20,
      items: object(
        {
          memberId: id,
          conversationId: id,
          sourceConversationId: id,
          sourceHostId: id,
          sourceInstanceId: id,
          scopeId: { type: "string", pattern: "^[a-f0-9]{64}$" },
          path: { type: "string", minLength: 1, maxLength: 4096 },
          kind: { type: "string", enum: ["file", "directory"] },
        },
        ["memberId", "conversationId", "scopeId", "path", "kind"],
      ),
    },
  },
  ["id", "text", "mentions"],
);
export function registerGroupApi(app: FastifyInstance, service: GroupService) {
  // Fastify's shared AJV removes additional properties. Reject group capability/author fields before that step.
  app.addHook("preValidation", async (request) => {
    const path = request.url.split("?")[0];
    const publication = /\/messages(?:\/proof)?$/.test(path);
    if (
      request.method !== "POST" ||
      !(
        publication ||
        path === "/groups" ||
        /^\/groups\/[^/]+\/(?:messages|paused|remote-members|continue|routing)$/.test(path)
      )
    )
      return;
    const body = request.body;
    const keys =
      path === "/groups"
        ? ["id", "name", "members", "remoteMembers", "assistantMemberId", "avatar"]
        : publication
          ? [
              "id",
              "text",
              "mentions",
              "quoteMessageId",
              "paths",
              "knowledgeReferences",
              "mentionRanges",
              "mentionAll",
              "imageIds",
            ]
          : path.endsWith("/remote-members")
            ? ["id", "hostId", "instanceId", "agentId", "conversationId", "selectionId", "alias"]
            : path.endsWith("/routing")
              ? ["expectedRevision", "mode", "assistantMemberId"]
              : path.endsWith("/continue")
                ? ["expectedRevision"]
                : ["expectedRevision", "paused"];
    const rejectExtras = (value: unknown, allowed: string[]) => {
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value).some((key) => !allowed.includes(key))
      )
        throw new RuntimeServiceError("群请求包含不支持的字段。", 400);
    };
    rejectExtras(body, keys);
    if (publication && body && typeof body === "object" && "imageIds" in body && !validGroupImageIds(body.imageIds))
      throw new RuntimeServiceError("群图片引用无效。", 400);
    if (publication && body && typeof body === "object" && "mentionAll" in body && body.mentionAll !== true)
      throw new RuntimeServiceError("全员提及标记无效。", 400);
    if (
      publication &&
      body &&
      typeof body === "object" &&
      "knowledgeReferences" in body &&
      !validKnowledgeReferences(body.knowledgeReferences)
    )
      throw new RuntimeServiceError("知识库引用格式无效。", 400);
    if (
      publication &&
      body &&
      typeof body === "object" &&
      "mentionRanges" in body &&
      (!("text" in body) ||
        typeof body.text !== "string" ||
        !("mentions" in body) ||
        !Array.isArray(body.mentions) ||
        !validGroupMentionRanges(body.mentionRanges, body.text, body.mentions))
    )
      throw new RuntimeServiceError("群消息的提及位置无效。", 400);
    if (publication && body && typeof body === "object" && "paths" in body && Array.isArray(body.paths))
      for (const reference of body.paths) rejectExtras(reference, referenceKeys);
    if (path === "/groups" && body && typeof body === "object") {
      const checkRows = (value: unknown, fields: string[]) => {
        if (!Array.isArray(value)) throw new RuntimeServiceError("群成员清单无效。", 400);
        for (const row of value) {
          rejectExtras(row, fields);
          if (
            !row ||
            typeof row !== "object" ||
            Array.isArray(row) ||
            Object.values(row).some((field) => typeof field !== "string")
          )
            throw new RuntimeServiceError("群成员字段无效。", 400);
        }
      };
      if ("members" in body) checkRows(body.members, ["id", "agentId", "conversationId", "cwd", "alias"]);
      if ("remoteMembers" in body)
        checkRows(body.remoteMembers, [
          "id",
          "hostId",
          "instanceId",
          "agentId",
          "conversationId",
          "selectionId",
          "alias",
          "cwd",
        ]);
      if (
        ["id", "name", "assistantMemberId", "avatar"].some(
          (field) => field in body && typeof (body as Record<string, unknown>)[field] !== "string",
        )
      )
        throw new RuntimeServiceError("群资料无效。", 400);
    }
  });
  app.post<{
    Params: { id: string };
    Body: { expectedRevision: number; mode: "mentions" | "assistant"; assistantMemberId?: string };
  }>(
    "/groups/:id/routing",
    {
      schema: {
        params,
        body: object(
          {
            expectedRevision: { type: "integer", minimum: 1 },
            mode: { type: "string", enum: ["mentions", "assistant"] },
            assistantMemberId: id,
          },
          ["expectedRevision", "mode"],
        ),
      },
    },
    async (request) =>
      service.configureRouting(
        request.params.id,
        request.body.expectedRevision,
        request.body.mode,
        request.body.assistantMemberId,
      ),
  );
  app.get<{ Querystring: { hostId?: string; instanceId?: string } }>(
    "/groups/path-targets",
    { schema: { querystring: object({ hostId: id, instanceId: id }, []) } },
    async ({ query }) => service.pathTargets(query.hostId, query.instanceId),
  );
  app.post<{ Params: { id: string }; Body: Omit<GroupPathSearchInput, "groupId"> }>(
    "/groups/:id/path-search",
    {
      schema: {
        params,
        body: object(
          {
            memberId: id,
            conversationId: id,
            query: { type: "string", maxLength: 256 },
          },
          ["memberId", "conversationId", "query"],
        ),
      },
    },
    async ({ params, body }) => service.searchPaths({ groupId: params.id, ...body }),
  );
  app.post<{ Params: { id: string }; Body: { expectedRevision: number } }>(
    "/groups/:id/continue",
    { schema: { params, body: object({ expectedRevision: { type: "integer", minimum: 1 } }, ["expectedRevision"]) } },
    async (request) => service.continue(request.params.id, request.body.expectedRevision),
  );
  app.post<{ Params: { id: string }; Body: import("@cwb/runtime-core").RemoteGroupMemberInput }>(
    "/groups/:id/remote-members",
    {
      schema: {
        params,
        body: object(
          {
            id,
            hostId: id,
            instanceId: id,
            agentId: id,
            conversationId: id,
            selectionId: id,
            alias: { type: "string", maxLength: 100 },
          },
          ["id", "hostId", "instanceId", "agentId", "conversationId", "selectionId"],
        ),
      },
    },
    async (request) => service.addRemote(request.params.id, request.body),
  );
  app.post<{ Params: { id: string; memberId: string } }>(
    "/groups/:id/members/:memberId/reconcile",
    { schema: { params: object({ id, memberId: id }, ["id", "memberId"]) } },
    async (request) => {
      if (
        request.body !== undefined &&
        (typeof request.body !== "object" || !request.body || Object.keys(request.body).length)
      )
        throw new RuntimeServiceError("只读核对不接受额外参数。", 400);
      return service.reconcileRemote(request.params.id, request.params.memberId);
    },
  );
  app.post<{ Params: { id: string } }>("/groups/:id/membership", { schema: { params } }, async (request) => {
    if (!isGroupMembershipChange(request.body)) throw new RuntimeServiceError("群成员操作格式无效。", 400);
    return service.manage(request.params.id, request.body);
  });
  app.get<{ Params: { id: string } }>("/groups/:id/profile", { schema: { params } }, async ({ params }) =>
    service.profile(params.id),
  );
  app.post<{ Params: { id: string } }>(
    "/groups/:id/profile",
    { schema: { params }, bodyLimit: 26_000 },
    async ({ params, body }) => {
      if (!isGroupProfileUpdate(body)) throw new RuntimeServiceError("群名称、头像或资料版本无效。", 400);
      return service.updateProfile(params.id, body);
    },
  );
  app.get("/groups/sidebar", async () => service.sidebar());
  app.post<{ Params: { id: string } }>(
    "/groups/:id/sidebar-preferences",
    { schema: { params }, bodyLimit: 2048 },
    async ({ params, body }) => {
      if (!isGroupSidebarPreferencesPatch(body)) throw new RuntimeServiceError("群列表偏好或已读位置无效。", 400);
      return service.updateSidebar(params.id, body);
    },
  );
  app.get("/groups", async () => service.list());
  app.post<{ Body: CreateGroupInput }>(
    "/groups",
    {
      schema: {
        body: object(
          {
            id,
            name: { type: "string", minLength: 1, maxLength: 200 },
            members: {
              type: "array",
              minItems: 0,
              maxItems: 20,
              items: object(
                {
                  id,
                  agentId: id,
                  conversationId: id,
                  cwd: { type: "string", minLength: 1, maxLength: 4096 },
                  alias: { type: "string", maxLength: 100 },
                },
                ["id", "agentId", "conversationId", "cwd"],
              ),
            },
            remoteMembers: {
              type: "array",
              maxItems: 20,
              items: object(
                {
                  id,
                  hostId: id,
                  instanceId: id,
                  agentId: id,
                  conversationId: id,
                  selectionId: id,
                  cwd: { type: "string", minLength: 1, maxLength: 4096 },
                  alias: { type: "string", maxLength: 100 },
                },
                ["id", "hostId", "instanceId", "agentId", "conversationId", "selectionId", "cwd"],
              ),
            },
            assistantMemberId: id,
            avatar: { type: "string", maxLength: 24000 },
          },
          ["id", "name", "members"],
        ),
      },
    },
    async (request, reply) => {
      if (!request.body.name.trim()) throw new RuntimeServiceError("群名称不可为空。", 400);
      for (const member of request.body.members) {
        if (!isAbsolute(member.cwd) || !(await stat(member.cwd).catch(() => undefined))?.isDirectory())
          throw new RuntimeServiceError("群会话工作目录必须是本机已有绝对目录。", 400);
      }
      return reply.code(201).send(await service.createPrepared(request.body));
    },
  );
  app.get<{ Params: { id: string } }>("/groups/:id/snapshot", { schema: { params } }, async (request) =>
    service.snapshot(request.params.id),
  );
  app.post<{ Params: { id: string; deliveryId: string } }>(
    "/groups/:id/deliveries/:deliveryId/withdraw",
    { schema: { params: object({ id, deliveryId: id }, ["id", "deliveryId"]) } },
    async ({ params }) => service.withdraw(params.id, params.deliveryId),
  );
  app.post<{
    Params: { id: string; deliveryId: string };
    Body: Omit<GroupSteeringInput, "groupId" | "deliveryId">;
  }>(
    "/groups/:id/deliveries/:deliveryId/steering",
    {
      schema: {
        params: object({ id, deliveryId: id }, ["id", "deliveryId"]),
        body: object(
          {
            id,
            attempt: { type: "integer", minimum: 1 },
            nativeTurnId: { type: "string", minLength: 1, maxLength: 200 },
            input: { type: "string", minLength: 1, maxLength: 16_000 },
          },
          ["id", "attempt", "nativeTurnId", "input"],
        ),
      },
    },
    async ({ params, body }) => service.steer({ ...body, groupId: params.id, deliveryId: params.deliveryId }),
  );
  const imagePath = "/groups/:id/messages/:messageId/images/:imageId";
  const imageParams = object({ id, messageId: id, imageId: id }, ["id", "messageId", "imageId"]);
  app.post<{ Params: { id: string; messageId: string; imageId: string }; Body: { data: string; thumbnail: string } }>(
    imagePath,
    {
      bodyLimit: groupImageRequestBodyLimit,
      schema: { params: imageParams },
    },
    async ({ params, body }) => {
      if (!body || typeof body !== "object" || Object.keys(body).length !== 2)
        throw new RuntimeServiceError("图片上传格式无效。", 400);
      return service.uploadImage({
        groupId: params.id,
        messageId: params.messageId,
        imageId: params.imageId,
        data: body.data,
        thumbnail: body.thumbnail,
      });
    },
  );
  app.get<{ Params: { id: string; messageId: string; imageId: string } }>(
    imagePath,
    { schema: { params: imageParams } },
    async ({ params }) =>
      service.thumbnail({ groupId: params.id, messageId: params.messageId, imageId: params.imageId }),
  );
  app.post<{ Params: { id: string }; Body: GroupMessageInput }>(
    "/groups/:id/messages",
    { schema: { params, body: messageBody } },
    async ({ params, body }) => service.publish(params.id, body),
  );
  app.post<{ Params: { id: string }; Body: GroupMessageInput }>(
    "/groups/:id/messages/proof",
    { schema: { params, body: messageBody } },
    async ({ params, body }) => service.pathMessageProof(params.id, body),
  );
  app.post<{ Params: { id: string }; Body: { expectedRevision: number; paused: boolean } }>(
    "/groups/:id/paused",
    {
      schema: {
        params,
        body: object({ expectedRevision: { type: "integer", minimum: 1 }, paused: { type: "boolean" } }, [
          "expectedRevision",
          "paused",
        ]),
      },
    },
    async (request) => service.pause(request.params.id, request.body.expectedRevision, request.body.paused),
  );
}
