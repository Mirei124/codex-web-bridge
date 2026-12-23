import type {
  DesktopBridge,
  LocalInstallPreview,
  LocalPackageSelection,
  LocalServerDetection,
  LocalServerOperation,
  LocalServiceStatus,
} from "@cwb/desktop-contracts";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
interface View {
  detection?: LocalServerDetection;
  selection?: LocalPackageSelection;
  preview?: LocalInstallPreview;
  records: LocalServerOperation[];
  selectedInstall?: string;
  status?: LocalServiceStatus;
  observed: boolean;
  pendingId?: string;
  busy: boolean;
  reading: boolean;
  error?: string;
  readError?: string;
  fileVerification?: string;
  serviceNext?: string;
}
/** Main-only receipts/metadata. Polling never invokes the selected executable or replays a write. */
export class IndependentServerClient {
  private value: View = { records: [], busy: false, reading: false, observed: false };
  private listeners = new Set<() => void>();
  private recordVersions = new Map<string, number>();
  private reads = 0;
  private statusReads = 0;
  private errorRequestId?: string;
  constructor(readonly bridge: DesktopBridge) {}
  getState = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<View>, errorRequestId?: string) {
    if ("error" in patch) this.errorRequestId = errorRequestId;
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  private remember(record: LocalServerOperation) {
    this.recordVersions.set(record.requestId, (this.recordVersions.get(record.requestId) ?? 0) + 1);
    this.set({
      records: [...this.value.records.filter((item) => item.requestId !== record.requestId), record],
      ...(record.state === "confirmed" && this.errorRequestId === record.requestId ? { error: undefined } : {}),
    });
  }
  private reportOperationFailure(requestId: string, error: string) {
    // A concurrent receipt or refreshed index may already have confirmed this write.
    if (!this.value.records.some((record) => record.requestId === requestId && record.state === "confirmed"))
      this.set({ error }, requestId);
  }
  async refresh() {
    const read = ++this.reads,
      versions = new Map(this.recordVersions);
    this.set({ reading: true });
    try {
      const [detection, services] = await Promise.all([
        this.bridge.localServerDetect(),
        this.bridge.localServerOperations({ kind: "service" }),
      ]);
      if (read !== this.reads) return;
      for (const record of [...detection.installations, ...services.operations]) {
        if ((versions.get(record.requestId) ?? 0) === (this.recordVersions.get(record.requestId) ?? 0))
          this.remember(record);
      }
      this.set({ detection, serviceNext: services.next, readError: undefined });
    } catch (error) {
      if (read === this.reads) this.set({ readError: errorMessage(error, "无法读取此Electron的本机管理记录。") });
    } finally {
      if (read === this.reads) this.set({ reading: false });
    }
  }
  async more() {
    if (this.value.reading) return;
    const next = this.value.detection?.next,
      serviceNext = this.value.serviceNext;
    if (!next && !serviceNext) return;
    const read = ++this.reads,
      versions = new Map(this.recordVersions);
    this.set({ reading: true });
    try {
      const [detection, services] = await Promise.all([
        next ? this.bridge.localServerDetect(next) : undefined,
        serviceNext ? this.bridge.localServerOperations({ kind: "service", after: serviceNext }) : undefined,
      ]);
      if (read !== this.reads) return;
      for (const record of [...(detection?.installations ?? []), ...(services?.operations ?? [])]) {
        if ((versions.get(record.requestId) ?? 0) === (this.recordVersions.get(record.requestId) ?? 0))
          this.remember(record);
      }
      this.set({
        ...(detection ? { detection } : {}),
        ...(services ? { serviceNext: services.next } : {}),
        readError: undefined,
      });
    } catch (error) {
      if (read === this.reads) this.set({ readError: errorMessage(error, "更多原记录暂时无法读取。") });
    } finally {
      if (read === this.reads) this.set({ reading: false });
    }
  }
  async choose() {
    if (this.value.busy) return;
    this.set({ busy: true, error: undefined });
    try {
      const selection = await this.bridge.localServerChoosePackage();
      if (selection) this.set({ selection, preview: undefined, pendingId: undefined });
    } catch (error) {
      this.set({ error: errorMessage(error, "完整安装包选择未确认。") });
    } finally {
      this.set({ busy: false });
    }
  }
  async preview() {
    if (this.value.busy || !this.value.selection) return;
    this.set({ busy: true, error: undefined });
    try {
      this.set({ preview: await this.bridge.localServerInstallPreview(this.value.selection.selectionId) });
    } catch (error) {
      this.set({ error: errorMessage(error, "无法预览本机复制，请重新选择包。") });
    } finally {
      this.set({ busy: false });
    }
  }
  async install() {
    const preview = this.value.preview;
    if (
      this.value.busy ||
      !preview ||
      this.value.pendingId ||
      this.value.records.some((item) => item.requestId === preview.requestId)
    )
      return;
    const original: LocalServerOperation = {
      requestId: preview.requestId,
      installId: preview.requestId,
      action: "install",
      state: "sending",
      createdAt: new Date().toISOString(),
      directory: preview.directory,
      source: preview.source,
    };
    this.remember(original);
    const version = this.recordVersions.get(preview.requestId) ?? 0;
    this.set({ busy: true, pendingId: preview.requestId, error: undefined });
    try {
      const record = await this.bridge.localServerInstall({
        previewId: preview.previewId,
        requestId: preview.requestId,
      });
      if ((this.recordVersions.get(record.requestId) ?? 0) === version) this.remember(record);
      this.selectInstall(record.installId);
    } catch (error) {
      if ((this.recordVersions.get(preview.requestId) ?? 0) === version)
        this.remember({ ...original, state: "unknown", reason: "copy-unconfirmed" });
      this.reportOperationFailure(preview.requestId, errorMessage(error, "原复制结果待核对，不会重发。"));
    } finally {
      this.set({ busy: false });
    }
  }
  finishEditing() {
    if (!this.value.busy)
      this.set({ selection: undefined, preview: undefined, pendingId: undefined, error: undefined });
  }
  selectInstall(installId: string) {
    ++this.statusReads;
    this.set({ selectedInstall: installId, status: undefined, observed: false, fileVerification: undefined });
  }
  async receipt(requestId: string) {
    const version = this.recordVersions.get(requestId) ?? 0;
    try {
      const record = await this.bridge.localServerReceipt(requestId);
      if ((this.recordVersions.get(requestId) ?? 0) !== version) return;
      if (record?.requestId === requestId) {
        this.remember(record);
        this.set({ readError: undefined });
      } else this.set({ readError: "未找到原操作，不证明未执行；不会重发原ID。" });
    } catch (error) {
      if ((this.recordVersions.get(requestId) ?? 0) === version)
        this.set({ readError: errorMessage(error, "原本机操作暂时无法核对。") });
    }
  }
  async inspectFiles() {
    const id = this.value.selectedInstall;
    if (!id || this.value.busy) return;
    this.set({ busy: true, error: undefined });
    try {
      const result = await this.bridge.localServerInspect(id);
      if (this.value.selectedInstall === id)
        this.set({ fileVerification: `安装包文件与原包SHA一致：${result.source.bundleHash}` });
    } catch (error) {
      this.set({ fileVerification: undefined, error: errorMessage(error, "当前安装文件未确认一致；不会执行。") });
    } finally {
      this.set({ busy: false });
    }
  }
  async status() {
    const id = this.value.selectedInstall;
    if (!id || this.value.busy) return;
    const version = ++this.statusReads;
    this.set({ busy: true, error: undefined });
    try {
      const status = await this.bridge.localServerStatus(id);
      if (version === this.statusReads && id === this.value.selectedInstall) this.set({ status, observed: true });
    } catch (error) {
      if (version === this.statusReads)
        this.set({ observed: false, error: errorMessage(error, "当前独立primary状态未确认。") });
    } finally {
      this.set({ busy: false });
    }
  }
  async command(action: "start" | "stop") {
    const id = this.value.selectedInstall,
      status = this.value.status;
    if (!id || !this.value.observed || !status || this.value.busy || (action === "stop" && !status.instanceId)) return;
    const requestId = randomId();
    const original: LocalServerOperation = {
      requestId,
      installId: id,
      action,
      state: "sending",
      createdAt: new Date().toISOString(),
      ...(action === "stop" ? { expectedInstanceId: status.instanceId } : {}),
    };
    this.remember(original);
    const version = this.recordVersions.get(requestId) ?? 0;
    this.set({ busy: true, pendingId: requestId, status: undefined, observed: false, error: undefined });
    try {
      const record = await this.bridge.localServerCommand({
        requestId,
        installId: id,
        action,
        ...(action === "stop" ? { expectedInstanceId: status.instanceId } : {}),
      });
      if ((this.recordVersions.get(requestId) ?? 0) === version) this.remember(record);
    } catch (error) {
      if ((this.recordVersions.get(requestId) ?? 0) === version)
        this.remember({ ...original, state: "unknown", reason: "command-unconfirmed" });
      this.reportOperationFailure(
        requestId,
        errorMessage(error, "原启停结果待核对，请读取原回执及当前状态，不会重发。"),
      );
    } finally {
      this.set({ busy: false });
    }
  }
}
