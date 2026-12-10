import { type RemoteSourceScope } from "./source-scope";
import { useEffect, useRef, useState, useId } from "react";
import type { RemoteDirectoryListing, RemoteDirectorySelection } from "@cwb/runtime-core";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import type { DevicesClient } from "./client";
export function DirectoryPicker({
  client,
  target,
  onSelect,
  onClose,
  purpose = "cwd",
  scope,
}: {
  purpose?: "cwd" | "skill";
  scope?: RemoteSourceScope;
  client: DevicesClient;
  target: RemoteTarget;
  onSelect: (value: RemoteDirectorySelection) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ticket = useRef(0);
  const [listing, setListing] = useState<RemoteDirectoryListing>();
  const prefix = useId();
  const [captured] = useState(() => {
    try {
      return scope ?? client.sources.capture(target, false);
    } catch {
      return undefined;
    }
  });
  const run = <T,>(work: () => Promise<T>) =>
    client.run(target.hostId, async () => {
      if (!captured) throw Error("原目录来源尚未连接。");
      client.sources.assert(captured, true);
      const result = await work();
      client.sources.assert(captured);
      if (
        result &&
        typeof result === "object" &&
        "hostId" in result &&
        (result.hostId !== target.hostId || ("instanceId" in result && result.instanceId !== target.instanceId))
      )
        throw Error("目录回执不属于原设备实例。");
      return result;
    });
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = async (next?: string, cursor?: string) => {
    const current = ++ticket.current;
    setBusy(true);
    setError(undefined);
    try {
      const value = await run(() =>
        client.bridge.remoteDirectoryList({
          ...target,
          ...(next ? { path: next } : {}),
          ...(cursor ? { cursor } : {}),
        }),
      );
      if (current === ticket.current) {
        setListing(value);
        setPath(value.path);
      }
    } catch (failure) {
      if (current === ticket.current) setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
    } finally {
      if (current === ticket.current) setBusy(false);
    }
  };
  useEffect(() => {
    dialog.current?.showModal();
    void load();
    return () => {
      ticket.current++;
    };
  }, []);
  return (
    <dialog ref={dialog} className="remote-directory-dialog" aria-labelledby={`${prefix}-title`} onCancel={onClose}>
      <h2 id={`${prefix}-title`}>{purpose === "skill" ? "选择远端Skill来源目录" : "选择远端工作目录"}</h2>
      <p className="muted">
        {purpose === "skill"
          ? "持续引用此设备的原目录；外部修改在下一执行轮读取。"
          : "在当前设备与连接中选择，不使用本机目录。"}
      </p>
      <form
        aria-label="打开远端目录"
        onSubmit={(event) => {
          event.preventDefault();
          void load(path);
        }}
      >
        <Label htmlFor={`${prefix}-path`}>目录路径</Label>
        <div className="device-inline">
          <Input
            id={`${prefix}-path`}
            value={path}
            onChange={(nextValue) => setPath(nextValue)}
            placeholder="留空打开远端主目录"
          />
          <Button htmlType="submit" theme="outline" type="tertiary" disabled={busy}>
            打开
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="remote-directory-list" aria-label="远端子目录" role="region" tabIndex={0}>
        {listing?.parent && (
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            disabled={busy}
            onClick={() => void load(listing.parent!)}
          >
            上一级目录
          </Button>
        )}
        {listing?.entries.map((entry) => (
          <Button
            key={entry.path}
            htmlType="button"
            theme="borderless"
            type="tertiary"
            disabled={busy}
            onClick={() => void load(entry.path)}
          >
            {entry.name}
            {entry.symlink ? " · 链接" : ""}
          </Button>
        ))}
        {listing && !listing.entries.length && <p className="muted">此目录没有可浏览的子目录。</p>}
        {listing?.cursor && (
          <Button
            htmlType="button"
            theme="outline"
            type="tertiary"
            disabled={busy}
            onClick={() => void load(listing.path, listing.cursor)}
          >
            下一页目录
          </Button>
        )}
      </div>
      <div className="device-actions">
        <Button htmlType="button" theme="outline" type="tertiary" disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button
          htmlType="button"
          disabled={busy || !listing || path !== listing.path}
          onClick={() => {
            const current = ++ticket.current;
            setBusy(true);
            void run(() =>
              (purpose === "skill" ? client.bridge.selectRemoteSkillDirectory : client.bridge.selectRemoteDirectory)({
                ...target,
                path: listing!.path,
              }),
            )
              .then(
                (value) => {
                  if (current === ticket.current) onSelect(value);
                },
                (failure) => {
                  if (current === ticket.current) setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
                },
              )
              .finally(() => {
                if (current === ticket.current) setBusy(false);
              });
          }}
        >
          {busy ? "正在读取…" : "选择此目录"}
        </Button>
      </div>
    </dialog>
  );
}
