import type { PendingFocus } from "../pending/target";

const namespace = "cwb-dashboard-notifications";

export function notificationCardVisible(target: PendingFocus) {
  if (document.visibilityState !== "visible" || !document.hasFocus()) return false;
  for (const card of document.querySelectorAll<HTMLElement>("[data-pending-target][data-pending-source]")) {
    if (
      card.dataset.pendingTarget !== target.key ||
      card.dataset.pendingSource !== target.source ||
      card.dataset.pendingConversation !== target.conversationId ||
      !card.getClientRects().length ||
      getComputedStyle(card).visibility !== "visible"
    )
      continue;
    const rect = card.getBoundingClientRect();
    let left = Math.max(0, rect.left);
    let top = Math.max(0, rect.top);
    let right = Math.min(window.innerWidth, rect.right);
    let bottom = Math.min(window.innerHeight, rect.bottom);
    for (let parent = card.parentElement; parent; parent = parent.parentElement) {
      const bounds = parent.getBoundingClientRect();
      const style = getComputedStyle(parent);
      if (style.overflowX && style.overflowX !== "visible") {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (style.overflowY && style.overflowY !== "visible") {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }
    if (right > left && bottom > top) return true;
  }
  return false;
}

export function browserNotificationSupport() {
  if (!window.isSecureContext) return "系统通知需要 HTTPS 或浏览器认可的本机安全地址。";
  if (!window.Notification || !navigator.locks || !window.BroadcastChannel) return "当前浏览器不支持此页面的系统通知。";
}

type VisibilityMessage = { id: string; target?: PendingFocus };

export class BrowserNotificationGate {
  private readonly channel = new BroadcastChannel(namespace);
  private readonly probes = new Map<string, boolean>();
  private closed = false;

  constructor(private readonly isVisible = notificationCardVisible) {
    this.channel.onmessage = ({ data }: MessageEvent<VisibilityMessage>) => {
      if (!data || typeof data.id !== "string") return;
      if (data.target) {
        const target = data.target;
        const reply = () => {
          if (!this.closed && this.isVisible(target)) this.channel.postMessage({ id: data.id });
        };
        if (this.isVisible(target)) reply();
        else if (document.visibilityState === "visible" && document.hasFocus())
          requestAnimationFrame(() => requestAnimationFrame(reply));
      } else if (this.probes.has(data.id)) this.probes.set(data.id, true);
    };
  }

  async deliver(target: PendingFocus, send: () => void) {
    const key = JSON.stringify([target.source, target.key]);
    const id = crypto.randomUUID();
    const visible = this.isVisible(target);
    if (!visible) {
      this.probes.set(id, false);
      this.channel.postMessage({
        id,
        target: { source: target.source, key: target.key, conversationId: target.conversationId },
      });
      // Give foreground tabs a task to reply after the snapshot commits its cards.
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    const suppress = visible || this.probes.get(id) || this.isVisible(target);
    this.probes.delete(id);
    if (this.closed) return;
    await navigator.locks.request(namespace, () => {
      if (this.closed) return;
      const stored = JSON.parse(localStorage.getItem(namespace) ?? "[]") as string[];
      if (stored.includes(key)) return;
      localStorage.setItem(namespace, JSON.stringify([...stored.slice(-999), key]));
      if (!suppress && !this.isVisible(target)) send();
    });
  }

  close() {
    this.closed = true;
    this.channel.close();
    this.probes.clear();
  }
}
