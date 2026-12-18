import type { FastifyInstance, FastifyRequest } from "fastify";
import { isConversationTraceQuery, type ConversationTraceQuery } from "@cwb/runtime-core";
import { RuntimeServiceError, type RuntimeService } from "./service.js";
export function traceHttpInput(
  conversationId: string,
  value: unknown,
  extra: readonly string[] = [],
): ConversationTraceQuery {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) => !["executionId", "after", "limit", "through", "contextAttempt", "activity", ...extra].includes(key),
    )
  )
    throw new RuntimeServiceError("轨迹查询字段无效。", 400);
  const raw = value as Record<string, unknown>,
    query: Record<string, unknown> = { conversationId };
  if (raw.executionId !== undefined) query.executionId = raw.executionId;
  for (const key of ["after", "limit", "through", "contextAttempt", "activity"])
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== "string" || !/^(0|[1-9][0-9]*)$/.test(raw[key]))
        throw new RuntimeServiceError("轨迹游标无效。", 400);
      query[key] = Number(raw[key]);
    }
  if (!isConversationTraceQuery(query)) throw new RuntimeServiceError("轨迹查询无效。", 400);
  return query;
}
export async function noTraceBody(request: FastifyRequest) {
  if (
    (request.headers["content-length"] !== undefined && request.headers["content-length"] !== "0") ||
    request.headers["transfer-encoding"] !== undefined
  )
    throw new RuntimeServiceError("轨迹读取不接受正文。", 400);
}
export function registerTraceApi(app: FastifyInstance, service: RuntimeService) {
  app.get<{ Params: { conversationId: string }; Querystring: unknown }>(
    "/conversations/:conversationId/traces",
    { preValidation: noTraceBody },
    async (request) => {
      const { conversationId, ...query } = traceHttpInput(request.params.conversationId, request.query);
      return service.tracePageWithContext(conversationId, query);
    },
  );
}
