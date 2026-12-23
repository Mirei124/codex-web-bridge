import { IndependentServerClient } from "./independent-client";
import type { DesktopBridge, OwnedServerState, OwnedServerReceipt } from "@cwb/desktop-contracts";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
interface View {
  status?: OwnedServerState;
  pendingId?: string;
  receipt?: OwnedServerReceipt;
  submitting: boolean;
  reading: boolean;
  error?: string;
  readError?: string;
}
/** Electron-main status/receipts only. No network URL, credential, provider object or automatic lifecycle retry. */
export class OwnedServerClient {
  private value: View = { submitting: false, reading: false };
  private listeners = new Set<() => void>();
  private reads = 0;
  private receiptReads = 0;
  readonly independent: IndependentServerClient;
  constructor(readonly bridge: DesktopBridge) {
    this.independent = new IndependentServerClient(bridge);
  }
  getState = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<View>) {
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  async refresh() {
    const version = ++this.reads;
    this.set({ reading: true });
    try {
      const status = await this.bridge.localOwnedServerState();
      if (version === this.reads) this.set({ status, readError: undefined });
    } catch (error) {
      if (version === this.reads) this.set({ readError: errorMessage(error, "无法读取Electron本机管理状态。") });
    } finally {
      if (version === this.reads) this.set({ reading: false });
    }
  }
  async run(action: "start" | "stop") {
    const status = this.value.status;
    if (!status || this.value.submitting || this.value.receipt?.state === "sending") return;
    const requestId = randomId(),
      version = this.receiptReads;
    this.set({ pendingId: requestId, receipt: undefined, submitting: true, error: undefined });
    try {
      const receipt = await this.bridge.localOwnedServerCommand({
        requestId,
        action,
        expectedRevision: status.revision,
      });
      if (version === this.receiptReads && receipt.requestId === requestId) this.set({ receipt });
    } catch (error) {
      if (this.value.pendingId === requestId && this.value.receipt?.state !== "confirmed")
        this.set({ error: errorMessage(error, "原本机操作结果未确认，请只读核对，不要重发。") });
    } finally {
      this.set({ submitting: false });
      void this.refresh();
    }
  }
  async receipt() {
    const id = this.value.pendingId;
    if (!id) return;
    const version = ++this.receiptReads;
    try {
      const receipt = await this.bridge.localOwnedServerReceipt(id);
      if (version !== this.receiptReads || id !== this.value.pendingId) return;
      if (receipt?.requestId === id) {
        if (receipt.state === "confirmed" || this.value.receipt?.state !== "confirmed")
          this.set({ receipt, ...(receipt.state === "confirmed" ? { error: undefined } : {}) });
      } else this.set({ readError: "未找到原操作回执；不证明操作未执行。请核对当前本机状态。" });
    } catch (error) {
      if (version === this.receiptReads && id === this.value.pendingId)
        this.set({ readError: errorMessage(error, "本机原操作暂时无法核对。") });
    } finally {
      if (version === this.receiptReads && id === this.value.pendingId) void this.refresh();
    }
  }
}
