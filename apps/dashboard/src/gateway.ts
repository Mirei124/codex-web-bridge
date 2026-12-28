import {
  agentSetupBodyLimit,
  conversationImageBodyLimit,
  groupImageRequestBodyLimit,
  canonicalServerOrigin,
  runtimeRequestBodyLimit,
} from "@cwb/runtime-core";
import { workbenchOperations } from "@cwb/desktop-contracts";
import { dashboardAssets, defaultDashboardBundle, type DashboardBundle } from "./assets.js";
import { DashboardEvents } from "./events.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createWorkbenchBroker } from "@cwb/workbench-host";
import { operationStatus } from "@cwb/workbench-host/operation-errors";
import { DashboardHost } from "./host.js";
const token = () => randomBytes(32).toString("base64url");
const equal = (a: string, b: string) => {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
const sessionLifetime = 8 * 60 * 60 * 1000;
type Session = {
  id: string;
  csrfToken: string;
  expiresAt: number;
  broker: ReturnType<typeof createWorkbenchBroker>;
  streams: Set<() => void>;
};
class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
function origin(request: IncomingMessage, expected: string, privateOnly: boolean): string {
  const peer = request.socket.remoteAddress;
  if (privateOnly && !["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(peer ?? ""))
    throw new RequestError(403, "Only the private loopback entry is configured");
  try {
    if (canonicalServerOrigin(`${new URL(expected).protocol}//${request.headers.host ?? ""}`) === expected)
      return expected;
  } catch {
    /* Untrusted Host is never echoed. */
  }
  throw new RequestError(403, "Host is not permitted");
}
function sameOrigin(value: string | undefined, expected: string): boolean {
  try {
    return value !== undefined && canonicalServerOrigin(value) === expected;
  } catch {
    return false;
  }
}
function headers(response: ServerResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  );
  response.setHeader("Referrer-Policy", "no-referrer");
}
function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage, limit = runtimeRequestBodyLimit): Promise<Record<string, unknown>> {
  if (request.headers["content-type"] !== "application/json") throw new RequestError(415, "JSON body required");
  if (Number(request.headers["content-length"]) > limit) throw new RequestError(413, "Request too large");
  const chunks: Buffer[] = [];
  let length = 0;
  const deadline = setTimeout(() => request.destroy(), 10_000);
  deadline.unref();
  try {
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk);
      length += bytes.length;
      if (length > limit) throw new RequestError(413, "Request too large");
      chunks.push(bytes);
    }
  } finally {
    clearTimeout(deadline);
  }
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
    return value;
  } catch {
    throw new RequestError(400, "Invalid JSON object");
  }
}
const exact = (value: Record<string, unknown>, allowed: string[]) => {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new RequestError(400, "Unsupported request field");
};
const empty = (request: IncomingMessage) => {
  if (
    request.headers["transfer-encoding"] !== undefined ||
    (request.headers["content-length"] !== undefined && request.headers["content-length"] !== "0")
  )
    throw new RequestError(400, "This request accepts no body");
};
export async function startDashboard(options: {
  origin: string;
  token: string;
  socketPath?: string;
  port?: number;
  bind?: string;
  publicOrigin?: string;
  assets?: false | string | DashboardBundle;
}) {
  const bind = options.bind ?? "0.0.0.0";
  if (
    !["0.0.0.0", "127.0.0.1"].includes(bind) ||
    !Number.isInteger(options.port ?? 0) ||
    (options.port ?? 0) < 0 ||
    (options.port ?? 0) > 65535
  )
    throw Error("Invalid Dashboard listener options");
  const publicOrigin = options.publicOrigin === undefined ? undefined : canonicalServerOrigin(options.publicOrigin);
  let browserOrigin = publicOrigin;
  const secureCookie = publicOrigin?.startsWith("https:") ? "; Secure" : "";
  const serve = options.assets === false ? undefined : dashboardAssets(options.assets ?? defaultDashboardBundle());
  const host = new DashboardHost(options.origin, options.token, options.socketPath);
  const initial = await host.start().catch((error) => {
    host.close();
    throw error;
  });
  const events = new DashboardEvents(host, initial.sequence);
  const unwatch = host.watch(initial.sequence);
  let password = token(),
    closing = false;
  const cookieName = `cwb_dashboard_${randomBytes(8).toString("hex")}`,
    sessions = new Map<string, Session>();
  let attempts = 0,
    attemptWindow = Date.now();
  const destroy = (session: Session) => {
    sessions.delete(session.id);
    for (const close of session.streams) close();
    session.streams.clear();
    session.broker.close();
  };
  const find = (request: IncomingMessage) => {
    const cookies = (request.headers.cookie ?? "").split(";").map((v) => v.trim().split("="));
    const candidates = cookies.filter(([name]) => name === cookieName);
    const session = candidates.length === 1 ? sessions.get(candidates[0]![1] ?? "") : undefined;
    if (!session) throw new RequestError(401, "请登录当前 Dashboard。");
    if (session.expiresAt <= Date.now()) {
      destroy(session);
      throw new RequestError(401, "登录已过期，请重新输入临时口令。");
    }
    return session;
  };
  const active = (session: Session) => sessions.get(session.id) === session && session.expiresAt > Date.now();
  const server = createServer((request, response) => {
    void (async () => {
      headers(response);
      const expectedOrigin = origin(request, browserOrigin!, !publicOrigin),
        url = new URL(request.url ?? "/", expectedOrigin);
      if (
        request.headers["sec-fetch-site"] &&
        !["same-origin", "none"].includes(request.headers["sec-fetch-site"] as string)
      )
        throw new RequestError(403, "Cross-site request rejected");
      if (request.headers.origin !== undefined && !sameOrigin(request.headers.origin, expectedOrigin))
        throw new RequestError(403, "Origin rejected");
      if (request.method !== "GET" && !sameOrigin(request.headers.origin, expectedOrigin))
        throw new RequestError(403, "Same-origin request required");
      if (
        url.origin !== expectedOrigin ||
        (url.pathname !== "/api/events" && url.search) ||
        !request.url?.startsWith("/") ||
        request.url.startsWith("//") ||
        request.url.includes("\\") ||
        request.url !== url.pathname + url.search
      )
        throw new RequestError(400, "Unsupported request target");
      if (closing) throw new RequestError(503, "Dashboard closing");
      if (request.method === "POST" && url.pathname === "/api/login") {
        const input = await body(request);
        exact(input, ["password"]);
        if (Date.now() - attemptWindow >= 60000) {
          attempts = 0;
          attemptWindow = Date.now();
        }
        if (++attempts > 10) throw new RequestError(429, "登录尝试过多，请稍后重试。");
        if (typeof input.password !== "string" || input.password.length > 200 || !equal(input.password, password))
          throw new RequestError(401, "临时口令不正确。");
        for (const session of sessions.values()) if (!active(session)) destroy(session);
        if (sessions.size >= 32) throw new RequestError(429, "当前登录会话已达上限。");
        const id = token(),
          session: Session = {
            id,
            csrfToken: token(),
            expiresAt: Date.now() + sessionLifetime,
            broker: undefined!,
            streams: new Set(),
          };
        session.broker = createWorkbenchBroker({
          host,
          quit: () => {
            destroy(session);
            return true;
          },
        });
        sessions.set(id, session);
        response.setHeader(
          "Set-Cookie",
          `${cookieName}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secureCookie}`,
        );
        json(response, 200, { csrfToken: session.csrfToken, expiresAt: session.expiresAt });
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        const session = find(request);
        if (request.method === "GET" && url.pathname === "/api/session") {
          empty(request);
          json(response, 200, { csrfToken: session.csrfToken, expiresAt: session.expiresAt });
          return;
        }
        if (request.method === "GET" && url.pathname === "/api/events") {
          empty(request);
          if (
            [...url.searchParams.keys()].some((key) => key !== "after") ||
            url.searchParams.getAll("after").length > 1
          )
            throw new RequestError(400, "Unknown event cursor field");
          const cursor = url.searchParams.get("after") ?? "0";
          if (!/^[0-9]+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))
            throw new RequestError(400, "Invalid event cursor");
          if (session.streams.size >= 8) throw new RequestError(429, "当前会话打开的事件流过多。");
          let close = () => {};
          close = events.open(
            response,
            Number(cursor),
            () => session.streams.delete(close),
            () => active(session),
          );
          if (!response.writableEnded) session.streams.add(close);
          return;
        }
        if (
          typeof request.headers["x-cwb-csrf"] !== "string" ||
          !equal(request.headers["x-cwb-csrf"], session.csrfToken)
        )
          throw new RequestError(403, "CSRF rejected");
        if (request.method === "POST" && url.pathname === "/api/logout") {
          empty(request);
          destroy(session);
          response.setHeader(
            "Set-Cookie",
            `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie}`,
          );
          json(response, 200, { loggedOut: true });
          return;
        }
        const agentSetup = url.pathname === `/api/rpc/${workbenchOperations.setupAgent}`;
        const uploadImage = url.pathname === `/api/rpc/${workbenchOperations.uploadConversationImage}`;
        const uploadGroupImage = url.pathname === `/api/rpc/${workbenchOperations.uploadGroupImage}`;
        if (
          request.method === "POST" &&
          (url.pathname === "/api/rpc" || agentSetup || uploadImage || uploadGroupImage)
        ) {
          const input = await body(
            request,
            agentSetup
              ? agentSetupBodyLimit
              : uploadGroupImage
                ? groupImageRequestBodyLimit
                : uploadImage
                  ? conversationImageBodyLimit
                  : undefined,
          );
          exact(input, ["operation", "input"]);
          if (!active(session)) throw new RequestError(401, "登录已过期。");
          if (typeof input.operation !== "string" || !/^[a-z][a-z-]{0,99}$/.test(input.operation))
            throw new RequestError(400, "Unknown fixed operation");
          if (
            (agentSetup && input.operation !== workbenchOperations.setupAgent) ||
            (uploadImage && input.operation !== workbenchOperations.uploadConversationImage) ||
            (uploadGroupImage && input.operation !== workbenchOperations.uploadGroupImage)
          )
            throw new RequestError(400, "Unknown fixed operation");
          const action = session.broker.actions.get(`workbench:${input.operation}`);
          if (!action && (Object.values(workbenchOperations) as string[]).includes(input.operation))
            throw new RequestError(
              409,
              input.operation.startsWith("local-")
                ? "本机Server管理仅当前Electron可用，Dashboard不能控制浏览器所在设备。"
                : "独立 Server 浏览器宿主尚未接入，不能借用前端浏览器代替。",
            );
          if (!action || input.operation === "quit") throw new RequestError(400, "Unknown fixed operation");
          if (action.length === 0 && Object.hasOwn(input, "input"))
            throw new RequestError(400, "This operation accepts no input");
          // Authorization is checked again after asynchronous body parsing, before dispatch.
          if (!active(session)) throw new RequestError(401, "登录已过期。");
          try {
            const value = await action(input.input);
            if (!active(session))
              json(response, 200, { ok: false, message: "会话已关闭；原操作结果需要核对，未自动重发。" });
            else json(response, 200, { ok: true, value });
          } catch (error) {
            const statusCode = active(session) ? operationStatus(error) : undefined;
            json(response, 200, {
              ok: false,
              message:
                statusCode && error instanceof Error ? error.message : "原操作结果尚未确认，请只读核对；不会自动重发。",
              ...(statusCode ? { statusCode } : {}),
            });
          }
          return;
        }
        throw new RequestError(404, "Unknown Dashboard endpoint");
      }
      if (request.method === "GET" || request.method === "HEAD") {
        empty(request);
        if (serve?.(url.pathname, response, request.method === "HEAD")) return;
      }
      throw new RequestError(404, "Unknown Dashboard asset");
    })().catch((error) => {
      if (!response.headersSent)
        json(response, error instanceof RequestError ? error.status : 500, {
          message: error instanceof RequestError ? error.message : "Dashboard request failed",
        });
      else response.destroy();
    });
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  const expiry = setInterval(() => {
    for (const session of sessions.values()) if (!active(session)) destroy(session);
  }, 60000);
  expiry.unref();
  let closingPromise: Promise<void> | undefined;
  const close = () =>
    (closingPromise ??= (async () => {
      closing = true;
      clearInterval(expiry);
      for (const session of sessions.values()) destroy(session);
      unwatch();
      events.close();
      host.close();
      password = "";
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    })());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? 0, bind, () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          reject(Error("Dashboard listener unavailable"));
          return;
        }
        browserOrigin ??= new URL(`http://127.0.0.1:${address.port}`).origin;
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    clearInterval(expiry);
    unwatch();
    events.close();
    host.close();
    password = "";
    throw error;
  }
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Dashboard listener unavailable");
  return {
    origin: browserOrigin!,
    get password() {
      return password;
    },
    close,
  };
}
