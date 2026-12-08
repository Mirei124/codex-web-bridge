import { isBrowserReturnDetails } from "@cwb/runtime-core";
import { validateConfigureBrowserChrome, type DesktopBridge } from "@cwb/desktop-contracts";
import type { RuntimeHost } from "../runtime-host.js";
import { browserUrl } from "./commands.js";
import type { BrowserPresenter } from "./presenter.js";
const invalid = (message: string): never => {
  throw Object.assign(Error(message), { statusCode: 400 });
};
const revision = (value: unknown): void => {
  if (!Number.isSafeInteger(value) || (value as number) < 1) invalid("浏览器版本无效。");
};
const text = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const object = (value: unknown, keys: string[], optional: string[] = []): Record<string, unknown> => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key) && !optional.includes(key)) ||
    keys.some((key) => !(key in value))
  )
    invalid("浏览器请求包含无效字段。");
  return value as Record<string, unknown>;
};
const id = (value: unknown): string => {
  if (!text(value)) invalid("浏览器身份无效。");
  return value as string;
};
/** Fixed local service endpoints and main presentation only; no caller-selected owner, channel, or host. */
export function registerBrowserHandlers(
  handle: (channel: string, action: (value: unknown, frame: string) => unknown) => void,
  host: Pick<
    RuntimeHost,
    | "state"
    | "controlBrowserHumanSession"
    | "confirmBrowserReview"
    | "takeOverBrowser"
    | "finishBrowser"
    | "reconcileBrowser"
  >,
  presenter?: BrowserPresenter | (() => BrowserPresenter | undefined),
): void {
  const current = () => (typeof presenter === "function" ? presenter() : presenter);
  const register = handle;
  handle = (channel, action) =>
    register(channel, (value, frame) => {
      // Teardown may only hide an already-owned frame/nonce; it cannot show or input a page.
      const teardown = channel === "workbench:cancel-browser-panel" || channel === "workbench:hide-browser-panel";
      const captured = current();
      const initial = captured && !teardown ? host.state() : undefined;
      const instanceId = initial?.instanceId;
      if (!captured || (!teardown && initial?.browserControl !== "native"))
        throw Object.assign(Error("当前客户端只能读取浏览器状态；人工操作和网页显示仅允许可信本机提供者。"), {
          statusCode: 409,
        });
      const result = action(value, frame);
      return Promise.resolve(result).then((value) => {
        if (
          captured !== current() ||
          (!teardown && (instanceId !== host.state().instanceId || host.state().browserControl !== "native"))
        )
          throw Error("原浏览器宿主代次已结束，结果待核对；不会在新页面重放。");
        return value;
      });
    });
  const view = () => {
    const selected = current();
    if (!selected) return invalid("浏览器展示不可用。");
    return selected;
  };
  handle("workbench:confirm-browser-review", (value) => {
    const input = object(value, ["agentId", "requestId", "fingerprint"]);
    id(input.agentId);
    id(input.requestId);
    if (typeof input.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.fingerprint))
      invalid("浏览器核对版本无效。");
    view().transition(input.agentId as string);
    return host.confirmBrowserReview(input as unknown as Parameters<DesktopBridge["confirmBrowserReview"]>[0]);
  });
  handle("workbench:browser-page-metadata", (value) => view().metadata(id(value)));
  handle("workbench:take-over-browser", (value) => {
    const input = object(value, ["agentId", "id", "expectedRevision", "expectedLeaseId"], ["cancelRequestId"]);
    id(input.agentId);
    id(input.id);
    id(input.expectedLeaseId);
    if (input.cancelRequestId !== undefined) id(input.cancelRequestId);
    revision(input.expectedRevision);
    view().transition(input.agentId as string);
    return host.takeOverBrowser(input as unknown as Parameters<DesktopBridge["takeOverBrowser"]>[0]);
  });
  const returnDetails = (agentId: string, value: unknown) => {
    if (value !== undefined && (!isBrowserReturnDetails(value) || value.position !== undefined))
      return invalid("归还备注无效。");
    const position = view().returnPosition(agentId);
    return position || value
      ? { ...(value as { note?: string } | undefined), ...(position ? { position } : {}) }
      : undefined;
  };
  handle("workbench:control-browser-human-session", (value) => {
    const candidate = value as { action?: string; handoff?: boolean } | undefined;
    const fields =
      candidate?.action === "open"
        ? ["action", "agentId", "sessionId", "expectedRevision"]
        : candidate?.action === "close"
          ? [
              "action",
              "agentId",
              "sessionId",
              "requestId",
              "expectedRevision",
              ...(candidate?.handoff !== undefined ? ["handoff"] : []),
            ]
          : candidate?.action === "inspect"
            ? ["action", "agentId", "sessionId"]
            : [];
    if (!fields.length) invalid("手动浏览动作无效。");
    const input = object(
      value,
      fields,
      candidate?.action === "close" ? ["details", "targetConversationId", "previousTarget"] : [],
    );
    id(input.agentId);
    id(input.sessionId);
    if (input.action === "close") {
      id(input.requestId);
      if (input.handoff !== undefined && typeof input.handoff !== "boolean") invalid("交接意图无效。");
    }
    if (
      input.action !== "inspect" &&
      (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 0)
    )
      invalid("手动浏览版本无效。");
    if (input.targetConversationId !== undefined) id(input.targetConversationId);
    if (input.previousTarget !== undefined && typeof input.previousTarget !== "boolean") invalid("归还目标无效。");
    if (input.action === "close" && input.handoff) {
      const details = returnDetails(input.agentId as string, input.details);
      if (details) input.details = details;
    } else if (input.details !== undefined) invalid("仅交给 Agent 时接受归还备注。");
    view().transition(input.agentId as string);
    return host.controlBrowserHumanSession(
      input as unknown as Parameters<DesktopBridge["controlBrowserHumanSession"]>[0],
    );
  });
  handle("workbench:finish-browser", (value) => {
    const input = object(value, ["agentId", "takeoverId", "requestId", "expectedRevision"], ["details"]);
    id(input.agentId);
    id(input.takeoverId);
    id(input.requestId);
    revision(input.expectedRevision);
    const details = returnDetails(input.agentId as string, input.details);
    if (details) input.details = details;
    view().transition(input.agentId as string);
    return host.finishBrowser(input as unknown as Parameters<DesktopBridge["finishBrowser"]>[0]);
  });
  handle("workbench:reconcile-browser", (value) => {
    const input = object(value, ["agentId", "id"]);
    id(input.agentId);
    id(input.id);
    view().transition(input.agentId as string);
    return host.reconcileBrowser(input as unknown as Parameters<DesktopBridge["reconcileBrowser"]>[0]);
  });
  handle("workbench:read-browser-chrome-layout", (value, frame) => {
    if (value !== undefined) invalid("布局读取不接受额外字段。");
    return view().readChrome(frame);
  });
  handle("workbench:configure-browser-chrome", (value, frame) => {
    object(value, ["requestId", "expectedGeneration", "preferences", "sidebarVisible"]);
    return view().configureChrome(
      frame,
      validateConfigureBrowserChrome(value as Parameters<BrowserPresenter["configureChrome"]>[1]),
    );
  });
  handle("workbench:select-browser-panel", (value, frame) => {
    object(value, ["agentId", "panelNonce", "chromeGeneration"]);
    if (
      !Number.isSafeInteger((value as { chromeGeneration: number }).chromeGeneration) ||
      (value as { chromeGeneration: number }).chromeGeneration < 1
    )
      invalid("布局版本无效。");
    return view().select(frame, value as Parameters<BrowserPresenter["select"]>[1]);
  });
  handle("workbench:cancel-browser-panel", (value, frame) => view().cancel(frame, id(value)));
  handle("workbench:hide-browser-panel", (value, frame) => {
    object(value, ["ticket", "panelNonce"]);
    return view().hide(frame, value as Parameters<BrowserPresenter["hide"]>[1]);
  });
  handle("workbench:layout-browser-panel", (value, frame) => {
    const input = object(value, ["ticket", "panelNonce", "sequence", "chromeGeneration", "viewport", "rect"]);
    const viewport = object(input.viewport, ["width", "height"]);
    const rect = object(input.rect, ["x", "y", "width", "height"]);
    if (![...Object.values(viewport), ...Object.values(rect)].every((v) => typeof v === "number" && Number.isFinite(v)))
      invalid("浏览器显示区域无效。");
    return view().layout(frame, value as Parameters<BrowserPresenter["layout"]>[1]);
  });
  handle("workbench:navigate-browser-panel", (value, frame) => {
    const manual = !!value && typeof value === "object" && "expectedHumanSessionId" in value;
    const input = object(value, [
      "ticket",
      "panelNonce",
      "id",
      manual ? "expectedHumanSessionId" : "expectedTakeoverId",
      "expectedRevision",
      "navigation",
    ]);
    id(input.id);
    id(manual ? input.expectedHumanSessionId : input.expectedTakeoverId);
    revision(input.expectedRevision);
    const nav = input.navigation as { kind?: string; url?: string; tabId?: string } | undefined;
    if (
      !nav ||
      !["back", "forward", "reload", "url", "tabs_create", "tabs_select", "tabs_close"].includes(nav.kind ?? "")
    )
      invalid("浏览器导航类型无效。");
    if (nav?.kind === "url") {
      try {
        browserUrl(nav.url as string);
      } catch {
        invalid("网页地址无效。");
      }
    }
    const tab = nav?.kind === "tabs_select" || nav?.kind === "tabs_close";
    if (tab) id(nav.tabId);
    object(nav, nav?.kind === "url" ? ["kind", "url"] : tab ? ["kind", "tabId"] : ["kind"]);
    return view().navigate(frame, value as Parameters<BrowserPresenter["navigate"]>[1]);
  });
  handle("workbench:inspect-browser-navigation", (value, frame) => {
    object(value, ["ticket", "panelNonce", "id"]);
    return view().inspectNavigation(frame, value as Parameters<BrowserPresenter["inspectNavigation"]>[1]);
  });
}
