import { isIP } from "node:net";
import {
  type NativeApprovalDecision,
  type NativeSessionCacheView,
  type NativeWireActivity,
  type NativeWireEvent,
  type NativeWirePending,
  type NativeWireState,
} from "@cwb/runtime-core";
import type { NativeExecutionNotice } from "./execution.js";
import type { NativeExecutionControl } from "./control.js";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
type Request = Extract<NativeExecutionNotice, { type: "request" }>["request"];

function exactText(value: unknown, maximum: number) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    ? value
    : undefined;
}

function networkScope(value: unknown) {
  const { host, protocol, port } = object(value);
  const name = exactText(host, 240);
  if (!name) return;
  const ipv6 = isIP(name) === 6;
  const bracketedIpv6 = name.startsWith("[") && name.endsWith("]") && isIP(name.slice(1, -1)) === 6;
  if (!ipv6 && !bracketedIpv6 && !/^[a-z0-9._-]+$/i.test(name)) return;
  if (protocol != null && (typeof protocol !== "string" || !/^[a-z][a-z0-9+.-]*$/i.test(protocol))) return;
  const portText = typeof port === "number" || typeof port === "string" ? String(port) : "";
  if (port != null && (!/^\d{1,5}$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535)) return;
  return exactText(
    `${protocol == null ? "" : protocol + "://"}${ipv6 ? `[${name}]` : name}${portText ? ":" + portText : ""}`,
    240,
  );
}

export function nativePending(executionRequestId: string, request: Request): NativeWirePending {
  const claude = "input" in request;
  const message = claude ? request.input : object(request.params);
  const kind =
    request.method === "user.questions" || /requestUserInput/.test(request.method) ? "questions" : "approval";
  const rawQuestions = Array.isArray(message.questions) && message.questions.length <= 16 ? message.questions : [];
  const questions =
    kind === "questions"
      ? rawQuestions.flatMap((value, index) => {
          const question = object(value);
          const rawId = claude ? `q${index}` : question.id;
          const id = typeof rawId === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(rawId) ? rawId : undefined;
          const text = exactText(question.question, 1200);
          const rawOptions = Array.isArray(question.options) && question.options.length <= 20 ? question.options : [];
          const options = rawOptions.map((option) =>
            exactText(typeof option === "string" ? option : object(option).label, 250),
          );
          if (!id || !text || options.some((label) => !label)) return [];
          return [
            {
              id,
              question: text,
              options: options as string[],
              ...(typeof question.multiSelect === "boolean" ? { multiSelect: question.multiSelect } : {}),
            },
          ];
        })
      : undefined;
  const tool = claude ? exactText(request.toolName, 100) : undefined;
  const completeTool = tool && /^[a-zA-Z0-9_-]+$/.test(tool) ? tool : undefined;
  const command = exactText(message.command, 8192);
  const path = exactText(message.file_path ?? message.path ?? message.grantRoot, 4096);
  const hasNetworkScope = message.networkApprovalContext != null;
  const host = hasNetworkScope ? networkScope(message.networkApprovalContext) : networkScope({ host: message.domain });
  const reason = exactText(
    message.reason ?? (request.method === "mcpServer/elicitation/request" ? message.message : undefined),
    1200,
  );
  const isMcp = completeTool?.startsWith("mcp__");
  const emptyMcp =
    completeTool && /^mcp__[a-zA-Z0-9_-]+__[a-zA-Z0-9_-]+$/.test(completeTool) && Object.keys(message).length === 0;
  const canApprove =
    (claude
      ? !!completeTool && (isMcp ? !!emptyMcp : !!(command || path || host))
      : request.method === "item/commandExecution/requestApproval"
        ? !!(command || host)
        : request.method === "item/fileChange/requestApproval" && message.grantRoot == null && !!path) &&
    (!hasNetworkScope || !!host);
  const available = !claude && Array.isArray(message.availableDecisions) ? message.availableDecisions : undefined;
  const decisions: NativeApprovalDecision[] = ["accept", "decline", "cancel"];
  const offered = decisions.filter(
    (decision) => (decision !== "accept" || canApprove) && (!available || available.includes(decision)),
  );
  return {
    executionRequestId,
    requestId: request.requestId,
    nativeTurnId: request.nativeTurnId,
    kind,
    title: completeTool || (kind === "questions" ? "原生引擎提问" : "原生工具需要批准"),
    ...(questions?.length && questions.length === rawQuestions.length ? { questions } : {}),
    ...(kind === "approval"
      ? {
          approval: {
            ...(command ? { command } : {}),
            ...(path ? { path } : {}),
            ...(host ? { host } : {}),
            ...(reason ? { reason } : {}),
            decisions: offered,
          },
        }
      : {}),
  };
}

export function nativeWireEvent(notice: NativeExecutionNotice & { executionRequestId: string }): NativeWireEvent {
  switch (notice.type) {
    case "request":
      return { type: "request", request: nativePending(notice.executionRequestId, notice.request) };
    case "linked":
      return { type: "linked", association: notice.association };
    case "started":
      return { type: "started", nativeId: notice.nativeId, nativeTurnId: notice.nativeTurnId };
    case "output":
      return { type: "output", delta: notice.delta };
    case "permission":
      return { type: "permission", mode: notice.mode };
    case "settings":
      return { type: "settings", actual: notice.actual };
    case "request-resolved":
      return { type: "request-resolved", requestId: notice.requestId, nativeTurnId: notice.nativeTurnId };
  }
}

export function displayNativeCache(view: NativeSessionCacheView): NativeSessionCacheView {
  const cache = view.cache;
  return {
    associationId: view.associationId,
    state: view.state,
    watching: view.watching,
    ...(cache
      ? {
          cache: {
            session: cache.session,
            turns: cache.turns.map(({ items }) => ({
              items: items.map((item) => {
                if (item.kind === "tool" || !item.embeddedImages) return item;
                const { embeddedImages: _, ...message } = item;
                return message;
              }),
            })),
            version: cache.version,
            confirmedAt: cache.confirmedAt,
            ...(cache.hasOtherBranches ? { hasOtherBranches: true as const } : {}),
          },
        }
      : {}),
  };
}

export function displayNativeActivity(state: ReturnType<NativeExecutionControl["activity"]>): NativeWireActivity {
  return {
    revision: state.revision,
    actualPermission: state.actualPermission,
    pause: state.pause,
    queue: state.queue,
    pending: state.pending.map(({ executionRequestId, request }) => nativePending(executionRequestId, request)),
  };
}

export function displayNativeState(
  state: Awaited<ReturnType<NativeExecutionControl["read"]>>,
  confirmation?: string,
): NativeWireState {
  return { ...displayNativeActivity(state), history: displayNativeCache(state.history), historyVersion: confirmation };
}
