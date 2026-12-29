import { copyWorkbenchMessage } from "../../components/clipboard";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { useEffect, useId, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import {
  nativeResumeCommand,
  type NativeManagementReceipt,
  type NativeManagementState,
  type NativeSessionCacheTarget,
  type NativeSessionOutputs,
  type NativeSessionIdentity,
  type NativeSessionRequest,
} from "@cwb/runtime-core";
import { IconButton } from "../../components/ui/icon-button";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import type { NativeSessionsClient } from "../../native-sessions-client";
import { randomId } from "../../random-id";
import { nativeDirectoryChanged } from "./directory";
import { nativeOutput } from "./protocol";

type Action = "rename" | "archive" | "unlink" | "copy";
const heading = {
  rename: "重命名原生会话",
  archive: "归档或恢复原生会话",
  unlink: "解除原生会话关联",
  copy: "恢复命令",
};
const pendingByWindow = new WeakMap<Window, Map<string, { requestId: string; action: Exclude<Action, "copy"> }>>();
const message = (error: unknown) => (error instanceof Error ? error.message : "无法核实原生会话操作。");

export function NativeManagementMenu({
  bridge,
  client,
  target,
  revision,
  onRefresh,
  onRefreshConfiguration,
  onChanged,
  onRemoved,
  onMoveProject,
  onOpenDirectory,
  deviceLabel,
}: {
  bridge: DesktopBridge;
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  revision?: number;
  onRefresh(): void;
  onRefreshConfiguration(): void;
  onChanged(state: NativeManagementState): void;
  onRemoved(): void;
  onMoveProject?(): void;
  onOpenDirectory?(): void;
  deviceLabel?: string;
}) {
  const [action, setAction] = useState<Action>();
  const [current, setCurrent] = useState<NativeManagementState>();
  const [unlink, setUnlink] = useState<NativeSessionOutputs["unlinkState"]>();
  const [name, setName] = useState("");
  const [risk, setRisk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<string>();
  const pendingIdentity = useRef<NativeSessionIdentity | undefined>(undefined);
  const [observing, setObserving] = useState(false);
  const deadline = useRef(0);
  const locked = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);
  const prefix = useId();
  const keyFor = (identity?: NativeSessionIdentity) =>
    JSON.stringify([client.localScope(target).key, identity?.instanceId]);
  const removePending = () => {
    const owner = trigger.current?.ownerDocument.defaultView;
    if (owner) pendingByWindow.get(owner)?.delete(keyFor(pendingIdentity.current));
    pendingIdentity.current = undefined;
    setPending(undefined);
  };
  const remember = (id: string, type: Exclude<Action, "copy">) => {
    pendingIdentity.current = client.identity();
    const owner = trigger.current?.ownerDocument.defaultView;
    if (owner) {
      let requests = pendingByWindow.get(owner);
      if (!requests) pendingByWindow.set(owner, (requests = new Map()));
      requests.set(keyFor(pendingIdentity.current), { requestId: id, action: type });
    }
    setPending(id);
  };

  async function open(next: Action) {
    const owner = trigger.current?.ownerDocument.defaultView;
    const identity = client.identity();
    const previous =
      next !== "copy" && owner && identity ? pendingByWindow.get(owner)?.get(keyFor(identity)) : undefined;
    pendingIdentity.current = previous ? identity : undefined;
    setObserving(false);
    const generation = ++sequence.current;
    setAction(previous?.action ?? next);
    setPending(previous?.requestId);
    setCurrent(undefined);
    setUnlink(undefined);
    setRisk(false);
    setError("");
    setNotice("");
    if (previous) return;
    setBusy(true);
    try {
      if (next === "unlink") {
        const result = await nativeOutput(client, target, "unlinkState");
        if (sequence.current === generation) setUnlink(result);
      } else {
        const result = await nativeOutput(client, target, "managementState");
        if (sequence.current === generation) {
          setCurrent(result);
          setName(result.title);
        }
      }
    } catch (error) {
      if (sequence.current === generation) setError(message(error));
    } finally {
      if (sequence.current === generation) setBusy(false);
    }
  }

  async function feedback(receipt: NativeManagementReceipt | null, reconnect = false) {
    if (receipt?.state !== "accepted") setObserving(false);
    if (!receipt || receipt.state === "accepted" || receipt.state === "unknown") {
      setNotice(receipt?.state === "accepted" ? "原设备正在处理，请核对原请求。" : "结果尚未确认，请核对原请求。");
    } else if (receipt.state === "failed") {
      removePending();
      setError(receipt.message);
    } else if (receipt.state === "confirmed") {
      const identity = pendingIdentity.current;
      if (!identity) throw Error("无法核对原执行实例。");
      const state = reconnect
        ? await client.readManagementState({ target: identity, operation: "managementState", input: target })
        : undefined;
      if (state && !("operation" in state && state.operation === "managementState"))
        throw Error("message" in state ? state.message : "无法读取更新后的原生会话。");
      const current =
        state && "operation" in state ? state.value : await nativeOutput(client, target, "managementState");
      if (current.revision < receipt.revision) throw Error("已确认原请求，请重新读取最新会话状态。");
      removePending();
      setAction(undefined);
      nativeDirectoryChanged(bridge);
      onChanged(current);
    }
  }

  useEffect(() => {
    if (!action || !observing || !pending || busy) return;
    if (Date.now() >= deadline.current) {
      setObserving(false);
      setNotice("等待原设备回执超时，请只读核对原请求。");
      return;
    }
    const timer = setTimeout(() => void apply(true), 500);
    return () => clearTimeout(timer);
  }, [action, observing, pending, busy]);

  async function apply(check = false, reconnect = false) {
    if (locked.current || !action || action === "copy") return;
    const requestId = check ? pending : randomId();
    if (!requestId || (!check && ((action === "unlink" ? !unlink || unlink.active : !current) || pending))) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    let dispatched = false;
    const readReceipt = async <K extends "associationReceipt" | "managementReceipt">(
      operation: K,
      input: NativeSessionRequest<K>["input"],
    ): Promise<NativeSessionOutputs[K]> => {
      const identity = pendingIdentity.current;
      if (!identity) throw Error("无法核对原执行实例。");
      if (!reconnect && client.identity()?.instanceId !== identity.instanceId)
        throw Error("原执行实例已变化，无法核对原请求。");
      if (!reconnect) return nativeOutput(client, input, operation);
      const result = await client.readReceipt({ target: identity, operation, input } as Parameters<
        NativeSessionsClient["readReceipt"]
      >[0]);
      if ("operation" in result && result.operation === operation) return result.value as NativeSessionOutputs[K];
      throw Error("message" in result ? result.message : "无法核对原请求。");
    };
    try {
      if (action === "unlink") {
        if (check) {
          const receipt = await readReceipt("associationReceipt", { requestId, source: target.source });
          if (receipt?.kind !== "remove" || receipt.associationId !== target.associationId) {
            setNotice("解除结果尚未确认，请再次核对原请求。");
            return;
          }
        } else {
          remember(requestId, action);
          dispatched = true;
          await nativeOutput(
            client,
            { ...target, requestId, expectedRevision: unlink!.revision, queuedRequestIds: unlink!.queuedRequestIds },
            "remove",
          );
        }
        removePending();
        setAction(undefined);
        nativeDirectoryChanged(bridge);
        onRemoved();
      } else {
        if (check) await feedback(await readReceipt("managementReceipt", { ...target, requestId }), reconnect);
        else {
          remember(requestId, action);
          dispatched = true;
          const change =
            action === "rename"
              ? { type: "rename" as const, title: name.trim() }
              : { type: current!.archived ? ("restore" as const) : ("archive" as const) };
          const result = await nativeOutput(
            client,
            {
              ...target,
              requestId,
              expectedRevision: current!.revision,
              proof: current!.proof,
              change,
              ...(risk ? { acknowledgeRisk: true } : {}),
            },
            "manage",
          );
          if (result.state === "accepted") {
            deadline.current = Date.now() + 10_000;
            setObserving(true);
          }
          dispatched = false;
          await feedback(result);
        }
      }
    } catch (error) {
      const status = typeof error === "object" && error && "statusCode" in error ? error.statusCode : undefined;
      const native = typeof error === "object" && error && "nativeStatus" in error ? error.nativeStatus : undefined;
      if (
        dispatched &&
        ((typeof status === "number" && status >= 400 && status < 500) ||
          native === "offline" ||
          native === "instance-changed" ||
          native === "unsupported")
      )
        removePending();
      setError(message(error));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const command =
    current && current.directoryReady && !(current.archived && current.archiveScope === "native")
      ? nativeResumeCommand(target.source.engine, current.cwd, current.nativeId)
      : undefined;
  const confirmLabel =
    action === "archive"
      ? current?.archived
        ? "恢复会话"
        : "归档会话"
      : action === "unlink"
        ? "确认解除关联"
        : "保存名称";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={trigger} label="原生会话更多操作" icon={<Ellipsis />} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onOpenDirectory && <DropdownMenuItem onSelect={onOpenDirectory}>打开工作目录</DropdownMenuItem>}
          {onMoveProject && <DropdownMenuItem onSelect={onMoveProject}>项目归属</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void open("rename")}>重命名</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void open("archive")}>归档或恢复</DropdownMenuItem>
          <DropdownMenuItem onSelect={onRefresh}>刷新原生历史</DropdownMenuItem>
          <DropdownMenuItem onSelect={onRefreshConfiguration}>刷新原生配置</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void open("copy")}>复制恢复命令</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => void open("unlink")}>
            解除关联
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (open || locked.current) return;
          sequence.current++;
          setBusy(false);
          setAction(undefined);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{action ? heading[action] : "管理原生会话"}</DialogTitle>
            <DialogDescription>
              {deviceLabel ?? "原执行设备"}
              {current ? ` · ${current.cwd}` : ""}
            </DialogDescription>
          </DialogHeader>
          {busy && <FieldDescription role="status">正在核对原设备…</FieldDescription>}
          {notice && <FieldDescription role="status">{notice}</FieldDescription>}
          {error && <FormError>{error}</FormError>}
          {current && !pending && !busy && (
            <>
              {action === "rename" && (
                <>
                  <Label htmlFor={prefix + "-title"}>原生会话名称</Label>
                  <Input
                    id={prefix + "-title"}
                    value={name}
                    maxLength={240}
                    onChange={(event) => setName(event.target.value)}
                  />
                  {target.source.engine === "claude" && (
                    <div className="flex items-start gap-2">
                      <Checkbox
                        id={prefix + "-risk"}
                        checked={risk}
                        onCheckedChange={(value) => setRisk(value === true)}
                      />
                      <Label htmlFor={prefix + "-risk"}>若无法核实外部写入者，仍确认本次改名</Label>
                    </div>
                  )}
                  {current.archived && <FieldDescription>请先恢复归档会话，再修改名称。</FieldDescription>}
                  {revision !== undefined && current.revision !== revision && (
                    <FieldDescription>已读取此会话的新修订。</FieldDescription>
                  )}
                </>
              )}
              {action === "archive" && (
                <FieldDescription>
                  {current.archiveScope === "workbench"
                    ? "此操作只影响栖台列表。原生 Claude 会话仍保留。"
                    : current.archived
                      ? "原生恢复也会恢复子线程，包括之前单独归档的子线程。"
                      : "原生归档同时影响子线程。独立分叉的会话保留原状态。"}
                </FieldDescription>
              )}
              {action === "copy" &&
                (command ? (
                  <>
                    <FieldDescription>请在原执行设备粘贴并执行。命令会先进入原工作目录。</FieldDescription>
                    <Label htmlFor={prefix + "-command"}>恢复命令</Label>
                    <Textarea
                      variant="mono"
                      id={prefix + "-command"}
                      value={command}
                      readOnly
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  </>
                ) : (
                  <FieldDescription>
                    {current.archived && current.archiveScope === "native"
                      ? "原生会话已归档，请恢复后再复制命令。"
                      : "无法核实原工作目录或生成可用命令。"}
                  </FieldDescription>
                ))}
            </>
          )}
          {action === "unlink" && unlink && !pending && !busy && (
            <FieldDescription>
              {unlink.active
                ? "原生会话仍有本机回合，请先停止或等待本轮结束。"
                : `原生文件保留。栖台将清理关联与缓存，并取消当前 ${unlink.queuedRequestIds.length} 条未发消息。`}
            </FieldDescription>
          )}
          <DialogFooter>
            <Button variant="outline" type="button" disabled={busy} onClick={() => setAction(undefined)}>
              关闭
            </Button>
            {error && action && !pending && !busy && (
              <Button variant="outline" type="button" onClick={() => void open(action)}>
                重新读取
              </Button>
            )}
            {pending ? (
              <Button type="button" disabled={busy} onClick={() => void apply(true, true)}>
                只读核对原请求
              </Button>
            ) : action === "copy" ? (
              command && (
                <Button
                  type="button"
                  onClick={(event) => {
                    void copyWorkbenchMessage(command, event.currentTarget.ownerDocument).then(
                      () => setNotice("已复制恢复命令。"),
                      () => setError("无法访问剪贴板。可选择并手动复制命令。"),
                    );
                  }}
                >
                  复制命令
                </Button>
              )
            ) : (
              (action === "unlink" ? unlink && !unlink.active : current) && (
                <Button
                  type="button"
                  variant={action === "unlink" ? "destructive" : "default"}
                  disabled={busy || (action === "rename" && (!name.trim() || current?.archived))}
                  onClick={() => void apply()}
                >
                  {confirmLabel}
                </Button>
              )
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
