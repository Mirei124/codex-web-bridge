import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge, PrimarySourceListing, PrimarySourcePurpose } from "@cwb/desktop-contracts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "../components/ui/dialog";
import { File, Folder, ArrowUp } from "lucide-react";
import { errorMessage } from "../client";
import { useWorkbenchClients } from "../clients-context";
import "./primary-sources.css";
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
export class PrimarySourceChooser {
  private generation = 0;
  private serial = 0;
  private active = true;
  private lastFocused: HTMLElement | null = null;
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
    const remember = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target !== document.body && !target.closest('[role="dialog"]'))
        this.lastFocused = target;
    };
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
  private async choose(purpose: PrimarySourcePurpose, native: () => Promise<string | undefined>) {
    const generation = this.generation;
    const focused = document.activeElement;
    const invoker =
      focused instanceof HTMLElement && focused !== document.body && focused !== document.documentElement
        ? focused
        : this.lastFocused;
    const state = await this.original.state();
    if (!this.active || generation !== this.generation) return undefined;
    if (state.ownership !== "attached") return native();
    if (this.pending) throw Error("请先完成当前来源选择。");
    const releasePresentation = await this.preparePresentation?.();
    if (!this.active || generation !== this.generation) {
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
    // A caller can disable its fieldset before our asynchronous dialog opens.
    // Let Semi restore focus first, then wait briefly for that invoker to re-enable.
    const invoker = pending?.invoker,
      generation = this.generation;
    let frames = 0;
    const restore = () => {
      if (!this.active || this.pending || generation !== this.generation || !invoker?.isConnected) return;
      if (invoker.matches(":disabled")) {
        if (++frames < 30) requestAnimationFrame(restore);
        return;
      }
      if (document.activeElement === document.body || document.activeElement === document.documentElement)
        invoker.focus();
    };
    if (invoker) requestAnimationFrame(restore);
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
    <Picker key={pending.id} chooser={chooser} purpose={pending.purpose} requestId={pending.id} />
  ) : null;
}
function Picker({
  chooser,
  purpose,
  requestId,
}: {
  chooser: PrimarySourceChooser;
  purpose: PrimarySourcePurpose;
  requestId: number;
}) {
  const prefix = useId(),
    ticket = useRef(0);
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="primary-source-picker max-w-[680px]"
        aria-describedby={undefined}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogTitle>{titles[purpose]}</DialogTitle>
        <p className="muted">
          浏览主 Server 执行设备，文件内容不会下载到当前工作台。
          {purpose === "skill" ? "持续引用原目录，外部修改在下一轮读取。" : ""}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void load(path);
          }}
        >
          <label htmlFor={`${prefix}-path`}>主 Server 来源目录</label>
          <Input id={`${prefix}-path`} value={path} disabled={busy} onChange={(event) => setPath(event.target.value)} />
          <Button type="submit" variant="ghost" disabled={busy || !path}>
            打开目录
          </Button>
        </form>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div
          className="primary-source-picker-list"
          role="region"
          aria-label="主 Server 目录与文件"
          aria-busy={busy}
          tabIndex={0}
        >
          {listing?.parent && (
            <Button variant="ghost" disabled={busy} onClick={() => void load(listing.parent!)}>
              <ArrowUp aria-hidden />
              上一级目录
            </Button>
          )}
          {listing?.entries.map((entry) => (
            <Button
              key={entry.path}
              variant={selected === entry.path ? "secondary" : "ghost"}
              disabled={busy}
              aria-pressed={entry.kind === "file" ? selected === entry.path : undefined}
              onClick={() => (entry.kind === "directory" ? void load(entry.path) : setSelected(entry.path))}
            >
              {entry.kind === "directory" ? <Folder aria-hidden /> : <File aria-hidden />}
              {entry.name} · {entry.kind === "directory" ? "目录" : "文件"}
            </Button>
          ))}
          {listing?.cursor && (
            <Button variant="ghost" disabled={busy} onClick={() => void load(listing.path, listing.cursor)}>
              下一页
            </Button>
          )}
        </div>
        {!directory && (
          <>
            <label htmlFor={`${prefix}-selected`}>已选文件</label>
            <Input id={`${prefix}-selected`} readOnly value={selected ?? ""} />
          </>
        )}
        <DialogFooter className="primary-source-picker-actions">
          <Button variant="ghost" onClick={close}>
            取消
          </Button>
          <Button
            variant="default"
            disabled={busy || !listing || path !== listing.path || (!directory && !selected)}
            onClick={() => void select()}
          >
            {busy ? "正在读取…" : directory ? "选择此目录" : "选择此文件"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
