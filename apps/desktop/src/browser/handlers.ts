import type { DesktopBridge } from "@cwb/desktop-contracts";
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
const object = (value: unknown, keys: string[]): Record<string, unknown> => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key)) ||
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
    | "browserReview"
    | "confirmBrowserReview"
    | "browserReviewReceipt"
    | "browserPages"
    | "browserPage"
    | "takeOverBrowser"
    | "finishBrowser"
    | "browserOperation"
    | "reconcileBrowser"
  >,
  presenter?: BrowserPresenter,
): void {
  if (!presenter) {
    const register = handle;
    handle = (channel) =>
      register(channel, () => {
        throw Object.assign(Error("独立 Server 浏览器宿主尚未接入，不能使用本机浏览器代替。"), { statusCode: 409 });
      });
  }
  const view = () => {
    if (!presenter) return invalid("浏览器展示不可用。");
    return presenter;
  };
  handle("workbench:browser-review", (value) => host.browserReview(id(value)));
  handle("workbench:browser-review-receipt", (value) => host.browserReviewReceipt(id(value)));
  handle("workbench:confirm-browser-review", (value) => {
    const input = object(value, ["agentId", "requestId", "fingerprint"]);
    id(input.agentId);
    id(input.requestId);
    if (typeof input.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.fingerprint))
      invalid("浏览器核对版本无效。");
    view().transition(input.agentId as string);
    return host.confirmBrowserReview(input as unknown as Parameters<DesktopBridge["confirmBrowserReview"]>[0]);
  });
  handle("workbench:browser-pages", (value) => {
    if (value !== undefined) invalid("浏览器列表不接受参数。");
    return host.browserPages();
  });
  handle("workbench:browser-page-metadata", (value) => view().metadata(id(value)));
  handle("workbench:browser-page", (value) => host.browserPage(id(value)));
  handle("workbench:browser-operation", (value) => host.browserOperation(id(value)));
  handle("workbench:take-over-browser", (value) => {
    const input = object(value, ["agentId", "id", "expectedRevision", "expectedLeaseId"]);
    id(input.agentId);
    id(input.id);
    id(input.expectedLeaseId);
    revision(input.expectedRevision);
    view().transition(input.agentId as string);
    return host.takeOverBrowser(input as unknown as Parameters<DesktopBridge["takeOverBrowser"]>[0]);
  });
  handle("workbench:finish-browser", (value) => {
    const input = object(value, ["agentId", "takeoverId", "requestId", "expectedRevision"]);
    id(input.agentId);
    id(input.takeoverId);
    id(input.requestId);
    revision(input.expectedRevision);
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
  handle("workbench:select-browser-panel", (value, frame) => {
    object(value, ["agentId", "panelNonce"]);
    return view().select(frame, value as Parameters<BrowserPresenter["select"]>[1]);
  });
  handle("workbench:cancel-browser-panel", (value, frame) => view().cancel(frame, id(value)));
  handle("workbench:hide-browser-panel", (value, frame) => {
    object(value, ["ticket", "panelNonce"]);
    return view().hide(frame, value as Parameters<BrowserPresenter["hide"]>[1]);
  });
  handle("workbench:layout-browser-panel", (value, frame) => {
    const input = object(value, ["ticket", "panelNonce", "sequence", "viewport", "rect"]);
    const viewport = object(input.viewport, ["width", "height"]);
    const rect = object(input.rect, ["x", "y", "width", "height"]);
    if (![...Object.values(viewport), ...Object.values(rect)].every((v) => typeof v === "number" && Number.isFinite(v)))
      invalid("浏览器显示区域无效。");
    return view().layout(frame, value as Parameters<BrowserPresenter["layout"]>[1]);
  });
  handle("workbench:navigate-browser-panel", (value, frame) => {
    const input = object(value, ["ticket", "panelNonce", "id", "expectedTakeoverId", "expectedRevision", "navigation"]);
    id(input.id);
    id(input.expectedTakeoverId);
    revision(input.expectedRevision);
    const nav = input.navigation as { kind?: string; url?: string } | undefined;
    if (!nav || !["back", "forward", "reload", "url"].includes(nav.kind ?? "")) invalid("浏览器导航类型无效。");
    if (nav?.kind === "url") {
      try {
        browserUrl(nav.url as string);
      } catch {
        invalid("网页地址无效。");
      }
    }
    object(nav, nav?.kind === "url" ? ["kind", "url"] : ["kind"]);
    return view().navigate(frame, value as Parameters<BrowserPresenter["navigate"]>[1]);
  });
  handle("workbench:inspect-browser-navigation", (value, frame) => {
    object(value, ["ticket", "panelNonce", "id"]);
    return view().inspectNavigation(frame, value as Parameters<BrowserPresenter["inspectNavigation"]>[1]);
  });
}
