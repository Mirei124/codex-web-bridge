import type { DesktopBridge } from "@cwb/desktop-contracts";
import {
  isNativeMcpImportPreview,
  isNativeMcpImportReceipt,
  isNativeMcpImportRecords,
  type NativeMcpSource,
  type NativeMcpImportPreview,
  type NativeMcpImportReceipt,
  type NativeMcpImportRecord,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type McpImportBridge = Pick<
  DesktopBridge,
  | "chooseNativeMcpFile"
  | "previewNativeMcpImport"
  | "confirmNativeMcpImport"
  | "nativeMcpImportReceipt"
  | "nativeMcpImportRecords"
>;
export interface McpImportIntent {
  previewId: string;
  source: NativeMcpSource;
  instanceId?: string;
}
type Intent = McpImportIntent;
interface State {
  source: NativeMcpSource;
  path: string;
  busy?: "choose" | "preview" | "confirm" | "verify";
  preview?: NativeMcpImportPreview;
  unknown?: Intent;
  receipt?: NativeMcpImportReceipt;
  checked: boolean;
  records: readonly NativeMcpImportRecord[];
  archives: readonly Intent[];
  loadingRecords: boolean;
  readError?: string;
  error?: string;
  notice?: string;
}
const known = (error: unknown) =>
  !!error &&
  typeof error === "object" &&
  "statusCode" in error &&
  typeof error.statusCode === "number" &&
  error.statusCode >= 400 &&
  error.statusCode < 500;
/** Owns the original confirmation intent across page changes; reads never retry a write. */
export class McpImportClient {
  private state: State = {
    source: "codex",
    path: "",
    checked: false,
    records: [],
    archives: [],
    loadingRecords: false,
  };
  private listeners = new Set<() => void>();
  private recordRead = 0;
  constructor(
    private readonly bridge: McpImportBridge,
    private readonly imported: () => Promise<unknown>,
  ) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  locked() {
    return !!this.state.unknown;
  }
  selectSource(source: NativeMcpSource) {
    if (this.state.busy || this.locked() || source === this.state.source) return;
    this.set({
      source,
      path: "",
      preview: undefined,
      receipt: undefined,
      checked: false,
      error: undefined,
      notice: undefined,
    });
  }
  async choose() {
    if (this.state.busy || this.locked()) return;
    const source = this.state.source;
    if (source === "json") return;
    this.set({ busy: "choose", error: undefined });
    try {
      const path = await this.bridge.chooseNativeMcpFile(source);
      if (path !== undefined)
        this.set({ path, preview: undefined, receipt: undefined, checked: false, notice: undefined });
    } catch (error) {
      this.set({ error: errorMessage(error, "无法选择此执行设备的 MCP 来源。") });
    } finally {
      this.set({ busy: undefined });
    }
  }
  async preview(json = "") {
    const { source, path } = this.state;
    if (this.state.busy || this.locked() || !(source === "json" ? json.trim() : path)) return false;
    const input = source === "json" ? ({ source, json } as const) : { source, path };
    this.set({
      busy: "preview",
      preview: undefined,
      receipt: undefined,
      error: undefined,
      notice: undefined,
      checked: false,
    });
    try {
      const preview = await this.bridge.previewNativeMcpImport(input);
      if (!isNativeMcpImportPreview(preview) || preview.source !== input.source) throw Error();
      this.set({ preview });
      return true;
    } catch (error) {
      this.set({
        error: known(error)
          ? errorMessage(error, "无法预览 MCP 配置。")
          : "MCP 预览未完成；没有自动提交确认，可重新读取预览。",
      });
      return false;
    } finally {
      this.set({ busy: undefined });
    }
  }
  clearPreview() {
    if (!this.state.busy && !this.locked())
      this.set({ preview: undefined, receipt: undefined, checked: false, error: undefined, notice: undefined });
  }
  private async accepted(receipt: NativeMcpImportReceipt & { state: "confirmed" }) {
    this.set({
      unknown: undefined,
      preview: undefined,
      receipt,
      checked: true,
      error: undefined,
      notice: `原确认已完成，登记 ${receipt.resources.length} 个 MCP 副本。${receipt.skippedNameConflicts ? `跳过 ${receipt.skippedNameConflicts} 个同名项目。` : ""}${receipt.unavailableResourceIds.length ? "部分原副本现已删除，不会恢复。" : ""}`,
    });
    try {
      await this.imported();
    } catch {
      this.set({ readError: "原确认已完成，但资源列表尚未刷新，请只读重新读取。" });
    }
    void this.refreshRecords();
  }
  async confirm() {
    const preview = this.state.preview;
    if (this.state.busy || this.locked() || !preview || !preview.items.some((item) => item.supported)) return;
    const intent = { previewId: preview.id, source: preview.source };
    this.set({ busy: "confirm", error: undefined, notice: undefined, checked: false });
    try {
      const receipt = await this.bridge.confirmNativeMcpImport(preview.id);
      if (
        !isNativeMcpImportReceipt(receipt) ||
        receipt.state !== "confirmed" ||
        receipt.previewId !== preview.id ||
        receipt.source !== preview.source
      )
        throw Error();
      await this.accepted(receipt);
    } catch (error) {
      if (known(error)) this.set({ preview: undefined, error: errorMessage(error, "确认被明确拒绝，请重新预览。") });
      else
        this.set({
          unknown: intent,
          receipt: undefined,
          checked: false,
          error: "确认结果未知。请只读核对原确认，不要再次提交。",
        });
    } finally {
      this.set({ busy: undefined });
    }
  }
  async verify() {
    const intent = this.state.unknown;
    if (!intent || this.state.busy) return;
    this.set({ busy: "verify", error: undefined, notice: undefined });
    try {
      const receipt = await this.bridge.nativeMcpImportReceipt(intent.previewId);
      if (
        !isNativeMcpImportReceipt(receipt) ||
        receipt.previewId !== intent.previewId ||
        (receipt.state !== "not_found" && receipt.source !== intent.source)
      )
        throw Error();
      if (receipt.state === "confirmed") await this.accepted(receipt);
      else
        this.set({
          receipt,
          checked: true,
          notice:
            receipt.state === "pending"
              ? "原确认已开始，但尚无完整成功回执；不会重放。"
              : "未查到成功回执不代表原请求未执行；仍不会重发。",
        });
    } catch {
      this.set({ checked: false, error: "无法核对原确认；保留结果未知和写入锁，请恢复连接后再只读核对。" });
    } finally {
      this.set({ busy: undefined });
    }
  }
  inspect(intent: Intent) {
    if (this.state.busy || this.locked()) return;
    this.set({
      unknown: { ...intent },
      preview: undefined,
      receipt: undefined,
      checked: false,
      error: undefined,
      notice: undefined,
    });
    void this.verify();
  }
  endUnknown() {
    const intent = this.state.unknown;
    if (!intent || this.state.busy || !this.state.checked) return;
    this.set({
      archives: [...this.state.archives.filter((item) => item.previewId !== intent.previewId), intent],
      unknown: undefined,
      preview: undefined,
      receipt: undefined,
      checked: false,
      error: undefined,
      notice: "已结束此编辑；不撤销原确认，也不重新发送。原 ID 仍可只读核对。",
    });
  }
  async refreshRecords() {
    const read = ++this.recordRead;
    this.set({ loadingRecords: true, readError: undefined });
    try {
      const records = await this.bridge.nativeMcpImportRecords();
      if (!isNativeMcpImportRecords(records)) throw Error();
      if (read === this.recordRead) this.set({ records });
    } catch {
      if (read === this.recordRead) this.set({ readError: "无法读取确认记录，已有原意图仍保留。" });
    } finally {
      if (read === this.recordRead) this.set({ loadingRecords: false });
    }
  }
}
