import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { RemoteBootstrapTarget, ServerInstallPreview, ServerInstallReceipt } from "@cwb/runtime-core";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
export interface InstallDraft {
  sourcePath: string;
  hostname: string;
  port: number;
  username: string;
  authentication: RemoteBootstrapTarget["authentication"];
  identityFile: string;
  destination: string;
}
interface Intent {
  requestId: string;
  destination: string;
  hostname: string;
  username: string;
}
export interface InstallState {
  draft: InstallDraft;
  preview?: ServerInstallPreview;
  checked: boolean;
  pendingId?: string;
  selectedId?: string;
  intents: Intent[];
  records: Record<string, ServerInstallReceipt>;
  next?: string;
  busy?: "source" | "preview" | "confirm" | "inspect";
  reading: boolean;
  error?: string;
  readError?: string;
  indexError?: string;
}
/** Page-independent draft and original write identity. Polling never calls confirm. */
export class ServerInstallClient {
  private value: InstallState = {
    draft: {
      sourcePath: "",
      hostname: "",
      port: 22,
      username: "",
      authentication: "password",
      identityFile: "",
      destination: "",
    },
    checked: false,
    intents: [],
    records: {},
    reading: false,
  };
  private listeners = new Set<() => void>();
  private draftVersion = 0;
  private reads = new Map<string, number>();
  private indexVersion = 0;
  private updates = new Map<string, number>();
  constructor(readonly bridge: DesktopBridge) {}
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<InstallState>) {
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  locked() {
    return this.value.pendingId !== undefined;
  }
  edit(patch: Partial<InstallDraft>) {
    if (this.locked()) return;
    this.draftVersion++;
    this.set({ draft: { ...this.value.draft, ...patch }, preview: undefined, checked: false, error: undefined });
  }
  check(checked: boolean) {
    this.set({ checked });
  }
  async chooseSource() {
    if (this.locked() || this.value.busy) return;
    this.set({ busy: "source", error: undefined });
    try {
      const path = await this.bridge.chooseServerPackageDirectory();
      if (path) this.edit({ sourcePath: path });
    } catch (error) {
      this.set({ error: errorMessage(error, "包目录选择失败。") });
    } finally {
      this.set({ busy: undefined });
    }
  }
  async chooseIdentity() {
    if (this.locked() || this.value.busy) return;
    const version = this.draftVersion;
    this.set({ busy: "source", error: undefined });
    try {
      const path = await this.bridge.chooseSshIdentityFile();
      if (path && version === this.draftVersion) this.edit({ identityFile: path });
    } catch (error) {
      this.set({ error: errorMessage(error, "私钥来源选择失败。") });
    } finally {
      this.set({ busy: undefined });
    }
  }
  private target(): RemoteBootstrapTarget {
    const d = this.value.draft;
    return {
      hostname: d.hostname,
      port: d.port,
      username: d.username,
      authentication: d.authentication,
      ...(d.authentication === "identity-file" ? { identityFile: d.identityFile } : {}),
    };
  }
  async preview() {
    if (this.locked() || this.value.busy) return;
    const version = this.draftVersion,
      input = {
        sourcePath: this.value.draft.sourcePath,
        target: this.target(),
        destination: this.value.draft.destination,
      };
    this.set({ busy: "preview", error: undefined, preview: undefined, checked: false });
    try {
      const preview = await this.bridge.previewServerInstall(input);
      if (version === this.draftVersion) this.set({ preview });
    } catch (error) {
      if (version === this.draftVersion) this.set({ error: errorMessage(error, "安装预览失败。") });
    } finally {
      this.set({ busy: undefined });
    }
  }
  private remember(receipt: ServerInstallReceipt) {
    const previous = this.value.records[receipt.requestId];
    if (previous?.state === "confirmed" && receipt.state !== "confirmed") return;
    if (
      receipt.inspection?.state === "checking" &&
      previous?.verification &&
      previous.verification.checkedAt >= receipt.inspection.startedAt
    )
      return;
    this.updates.set(receipt.requestId, (this.updates.get(receipt.requestId) ?? 0) + 1);
    const intents = this.value.intents.some((value) => value.requestId === receipt.requestId)
      ? this.value.intents
      : [
          ...this.value.intents,
          {
            requestId: receipt.requestId,
            destination: receipt.destination,
            hostname: receipt.target.hostname,
            username: receipt.target.username,
          },
        ];
    this.set({ records: { ...this.value.records, [receipt.requestId]: receipt }, intents });
  }
  async confirm(password: string) {
    const preview = this.value.preview;
    if (!preview || !this.value.checked || this.locked() || this.value.busy) return;
    const requestId = randomId(),
      readVersion = this.reads.get(requestId) ?? 0,
      d = this.value.draft;
    this.set({
      pendingId: requestId,
      selectedId: requestId,
      busy: "confirm",
      error: undefined,
      readError: undefined,
      intents: [
        ...this.value.intents,
        { requestId, destination: preview.destination, hostname: d.hostname, username: d.username },
      ],
    });
    try {
      const result = await this.bridge.confirmServerInstall({
        requestId,
        previewId: preview.previewId,
        fingerprint: preview.fingerprint,
        ...(password ? { password } : {}),
      });
      if ((this.reads.get(requestId) ?? 0) === readVersion) this.remember(result);
    } catch (error) {
      this.set({ error: errorMessage(error, "安装提交结果未知，请只读核对原请求，不要重发。") });
    } finally {
      this.set({ busy: undefined });
    }
  }
  async refresh(requestId = this.value.selectedId) {
    if (!requestId) return;
    const version = (this.reads.get(requestId) ?? 0) + 1;
    this.reads.set(requestId, version);
    this.set({ reading: true });
    try {
      const receipt = await this.bridge.serverInstallReceipt(requestId);
      if (this.reads.get(requestId) !== version) return;
      if (receipt) {
        this.remember(receipt);
        if (this.value.selectedId === requestId) this.set({ readError: undefined });
      } else if (this.value.selectedId === requestId)
        this.set({ readError: "未找到原安装记录；这不证明提交未发生，不会自动重发。" });
    } catch (error) {
      if (this.reads.get(requestId) === version && this.value.selectedId === requestId)
        this.set({ readError: errorMessage(error, "原安装回执暂时无法读取。") });
    } finally {
      if (this.reads.get(requestId) === version && this.value.selectedId === requestId) this.set({ reading: false });
    }
  }
  async loadRecords(more = false) {
    const version = ++this.indexVersion;
    const reads = new Map(this.reads),
      updates = new Map(this.updates);
    try {
      const page = await this.bridge.serverInstallReceipts(
        more && this.value.next ? { after: this.value.next } : undefined,
      );
      if (version !== this.indexVersion) return;
      for (const receipt of page.receipts) {
        if (
          (this.reads.get(receipt.requestId) ?? 0) === (reads.get(receipt.requestId) ?? 0) &&
          (this.updates.get(receipt.requestId) ?? 0) === (updates.get(receipt.requestId) ?? 0)
        )
          this.remember(receipt);
      }
      this.set({ next: page.next, indexError: undefined });
    } catch (error) {
      if (version === this.indexVersion) this.set({ indexError: errorMessage(error, "安装索引暂时无法读取。") });
    }
  }
  select(requestId: string) {
    this.set({ selectedId: requestId, readError: undefined });
    void this.refresh(requestId);
  }
  async inspect(password: string) {
    const requestId = this.value.selectedId;
    if (!requestId || this.value.busy) return;
    const version = (this.reads.get(requestId) ?? 0) + 1;
    this.reads.set(requestId, version);
    this.set({ busy: "inspect", reading: false, readError: undefined });
    try {
      const result = await this.bridge.inspectServerInstall({ requestId, ...(password ? { password } : {}) });
      if (this.reads.get(requestId) === version) this.remember(result);
    } catch (error) {
      if (this.reads.get(requestId) === version)
        this.set({ readError: errorMessage(error, "目标未能核对；不会重新上传。") });
    } finally {
      this.set({ busy: undefined });
    }
  }
  finishEditing() {
    if (this.value.busy) return;
    this.draftVersion++;
    this.set({
      pendingId: undefined,
      preview: undefined,
      checked: false,
      selectedId: undefined,
      error: undefined,
      readError: undefined,
    });
  }
}
