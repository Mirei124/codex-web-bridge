import { createContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge, PrimarySourceListing, PrimarySourcePurpose } from "@cwb/desktop-contracts";
import { SourcePickerDialog, restoreSourceFocus } from "../components/ui/source-picker";
import { PortalContainer } from "../components/ui/portal-container";
import { errorMessage } from "../client";
import { useWorkbenchClients } from "../clients-context";
const titles: Record<PrimarySourcePurpose, string> = {
  "server-package": "选择主 Server 正式包目录",
  cwd: "选择工作目录",
  skill: "选择 Skill 原目录",
  "codex-config": "选择 Codex config.toml",
  "claude-config": "选择 Claude settings.json",
  "codex-auth": "选择 Codex auth.json",
  "ssh-identity": "选择 SSH 身份文件",
  "codex-mcp": "选择 Codex MCP 配置文件",
  "claude-mcp": "选择 Claude MCP JSON 文件（通常为 ~/.claude.json）",
};
export const PrimarySourceChooserContext = createContext<PrimarySourceChooser | undefined>(undefined);
export class PrimarySourceChooser {
  private generation = 0;
  private serial = 0;
  private active = true;
  private lastFocused: HTMLElement | null = null;
  rememberInvoker = (target: EventTarget | null) => {
    const node = target as Element | null;
    const element = node?.closest?.("button,input,textarea,select,a,[tabindex]");
    const owner = element?.ownerDocument;
    if (
      owner &&
      element instanceof (owner.defaultView?.HTMLElement ?? HTMLElement) &&
      element !== owner.body &&
      !element.closest('[role="dialog"],[role="menu"]')
    )
      this.lastFocused = element as HTMLElement;
  };
  getInvoker = () => this.lastFocused;
  private preparePresentation?: () => Promise<() => void>;
  presentationGuard(prepare: () => Promise<() => void>) {
    this.preparePresentation = prepare;
    return () => {
      if (this.preparePresentation === prepare) this.preparePresentation = undefined;
    };
  }
  mount() {
    this.active = true;
    // External-store callers may disable their invoker synchronously before choose().
    // Remember focus even if the asynchronous caller temporarily disables its invoker.
    const remember = (event: FocusEvent) => this.rememberInvoker(event.target);
    document.addEventListener("focusin", remember);
    return () => {
      document.removeEventListener("focusin", remember);
      this.lastFocused = null;
      this.active = false;
      this.generation++;
      this.finish();
    };
  }
  private listeners = new Set<() => void>();
  private pending?: {
    id: number;
    purpose: PrimarySourcePurpose;
    invoker: HTMLElement | null;
    releasePresentation?: () => void;
    resolve(value: string | undefined): void;
  };
  readonly bridge: DesktopBridge;
  constructor(readonly original: DesktopBridge) {
    this.bridge = {
      ...original,
      chooseServerPackageDirectory: () => this.choose("server-package", () => original.chooseServerPackageDirectory()),
      chooseNativeMcpFile: (source) =>
        this.choose(source === "codex" ? "codex-mcp" : "claude-mcp", () => original.chooseNativeMcpFile(source)),
      chooseDirectory: () => this.choose("cwd", () => original.chooseDirectory()),
      chooseSkillDirectory: () => this.choose("skill", () => original.chooseSkillDirectory()),
      chooseNativeEngineFile: (kind) =>
        this.choose(kind === "config" ? "codex-config" : kind === "auth" ? "codex-auth" : "claude-config", () =>
          original.chooseNativeEngineFile(kind),
        ),
      chooseSshIdentityFile: () => this.choose("ssh-identity", () => original.chooseSshIdentityFile()),
    };
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getState = () => this.pending;
  chooseDirectoryFrom(invoker: HTMLElement) {
    return this.choose("cwd", () => this.original.chooseDirectory(), invoker);
  }
  private async choose(
    purpose: PrimarySourcePurpose,
    native: () => Promise<string | undefined>,
    requestedInvoker?: HTMLElement,
  ) {
    const generation = this.generation;
    const owner = this.lastFocused?.ownerDocument.hasFocus() ? this.lastFocused.ownerDocument : document;
    const focused = owner.activeElement;
    const invoker =
      requestedInvoker ??
      (focused instanceof (owner.defaultView?.HTMLElement ?? HTMLElement) &&
      focused !== owner.body &&
      focused !== owner.documentElement
        ? (focused as HTMLElement)
        : this.lastFocused);
    const state = await this.original.state();
    if (
      !this.active ||
      generation !== this.generation ||
      (requestedInvoker && (!requestedInvoker.isConnected || requestedInvoker.ownerDocument.defaultView?.closed))
    )
      return undefined;
    if (state.ownership !== "attached") return native();
    if (this.pending) throw Error("请先完成当前来源选择。");
    const releasePresentation = await this.preparePresentation?.();
    if (
      !this.active ||
      generation !== this.generation ||
      (requestedInvoker && (!requestedInvoker.isConnected || requestedInvoker.ownerDocument.defaultView?.closed))
    ) {
      releasePresentation?.();
      return undefined;
    }
    if (this.pending) {
      releasePresentation?.();
      throw Error("请先完成当前来源选择。");
    }
    return new Promise<string | undefined>((resolve) => {
      this.pending = { id: ++this.serial, purpose, invoker, resolve, releasePresentation };
      for (const fn of this.listeners) fn();
    });
  }
  finish(value?: string, id?: number) {
    const pending = this.pending;
    if (id !== undefined && pending?.id !== id) return;
    this.pending = undefined;
    pending?.releasePresentation?.();
    pending?.resolve(value);
    for (const fn of this.listeners) fn();
    const generation = this.generation;
    restoreSourceFocus(pending?.invoker, () => this.active && !this.pending && generation === this.generation);
  }
}
export function ConnectedPrimarySourceDialog({ chooser }: { chooser: PrimarySourceChooser }) {
  const { browserClient } = useWorkbenchClients();
  useLayoutEffect(() => chooser.presentationGuard(() => browserClient.coverPresentation()), [chooser, browserClient]);
  return <PrimarySourceDialog chooser={chooser} />;
}
export function PrimarySourceDialog({ chooser }: { chooser: PrimarySourceChooser }) {
  const pending = useSyncExternalStore(chooser.subscribe, chooser.getState);
  useEffect(() => chooser.mount(), [chooser]);
  return pending ? (
    <PortalContainer.Provider value={pending.invoker?.ownerDocument.body}>
      <Picker
        key={pending.id}
        chooser={chooser}
        purpose={pending.purpose}
        requestId={pending.id}
        sourceInvoker={pending.invoker ?? undefined}
      />
    </PortalContainer.Provider>
  ) : null;
}
function Picker({
  chooser,
  purpose,
  requestId,
  sourceInvoker,
}: {
  chooser: PrimarySourceChooser;
  purpose: PrimarySourcePurpose;
  requestId: number;
  sourceInvoker?: HTMLElement;
}) {
  const ticket = useRef(0);
  const [listing, setListing] = useState<PrimarySourceListing>(),
    [path, setPath] = useState(""),
    [selected, setSelected] = useState<string>(),
    [busy, setBusy] = useState(true),
    [error, setError] = useState<string>();
  const directory = purpose === "server-package" || purpose === "cwd" || purpose === "skill";
  const load = async (next?: string, cursor?: string) => {
    const current = ++ticket.current;
    setBusy(true);
    setError(undefined);
    setSelected(undefined);
    try {
      const value = await chooser.original.primarySourceList({
        purpose,
        ...(next ? { path: next } : {}),
        ...(cursor ? { cursor } : {}),
      });
      if (current === ticket.current) {
        setListing(value);
        setPath(value.path);
      }
    } catch (failure) {
      if (current === ticket.current) setError(errorMessage(failure, "无法读取主 Server 来源。"));
    } finally {
      if (current === ticket.current) setBusy(false);
    }
  };
  useEffect(() => {
    void load();
    return () => {
      ticket.current++;
    };
  }, []);
  const close = () => {
    ticket.current++;
    chooser.finish(undefined, requestId);
  };
  const select = async () => {
    const candidate = directory ? listing?.path : selected;
    if (!candidate) return;
    const current = ++ticket.current;
    setBusy(true);
    setError(undefined);
    try {
      const value = await chooser.original.selectPrimarySource({ purpose, path: candidate });
      if (current === ticket.current) {
        chooser.finish(value.path, requestId);
      }
    } catch (failure) {
      if (current === ticket.current) setError(errorMessage(failure, "无法选择主 Server 来源。"));
    } finally {
      if (current === ticket.current) setBusy(false);
    }
  };
  return (
    <SourcePickerDialog
      title={titles[purpose]}
      description={`浏览主 Server 执行设备，文件内容不会下载到当前工作台。${purpose === "skill" ? "持续引用原目录，外部修改在下一轮读取。" : ""}`}
      pathLabel="主 Server 来源目录"
      path={path}
      onPath={setPath}
      onLoad={(next, cursor) => void load(next, cursor)}
      listing={listing}
      busy={busy}
      error={error}
      selected={selected}
      onSelectFile={setSelected}
      selectedLabel={directory ? undefined : "已选文件"}
      listLabel="主 Server 目录与文件"
      pageLabel="下一页"
      emptyLabel="此目录没有可浏览的目录或文件。"
      onCancel={close}
      confirmLabel={directory ? "选择此目录" : "选择此文件"}
      onConfirm={() => void select()}
      restoreInvoker={false}
      sourceInvoker={sourceInvoker}
    />
  );
}
