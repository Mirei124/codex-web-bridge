import { useEffect, useId, useRef, useState } from "react";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import type { RemoteEngineSourceKind, RemoteEngineSourceListing, RemoteEngineSourceSelection } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import type { DevicesClient } from "../devices/client";
export function EngineSourcePicker({
  devices,
  target,
  kind,
  onSelect,
  onClose,
}: {
  devices: DevicesClient;
  target: RemoteTarget;
  kind: RemoteEngineSourceKind;
  onSelect(value: RemoteEngineSourceSelection): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    ticket = useRef(0),
    prefix = useId();
  const [listing, setListing] = useState<RemoteEngineSourceListing>(),
    [path, setPath] = useState(""),
    [selected, setSelected] = useState<string>(),
    [busy, setBusy] = useState(true),
    [error, setError] = useState<string>();
  const close = () => {
    ticket.current++;
    dialog.current?.close();
    onClose();
  };
  const load = async (next?: string, cursor?: string) => {
    const current = ++ticket.current;
    setBusy(true);
    setError(undefined);
    setSelected(undefined);
    try {
      const value = await devices.run(target.hostId, () =>
        devices.bridge.remoteEngineSources({
          ...target,
          kind,
          ...(next ? { path: next } : {}),
          ...(cursor ? { cursor } : {}),
        }),
      );
      if (current === ticket.current) {
        setListing(value);
        setPath(value.path);
      }
    } catch (failure) {
      if (current === ticket.current) setError(errorMessage(failure, "无法读取原生来源目录。"));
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
  const title =
    kind === "codex-mcp"
      ? "选择远端 Codex MCP 配置文件"
      : kind === "claude-mcp"
        ? "选择远端 Claude MCP JSON 文件"
        : kind === "codex-auth"
          ? "选择远端auth.json"
          : kind === "claude-config"
            ? "选择远端Claude配置文件"
            : "选择远端Codex配置文件";
  return (
    <dialog ref={dialog} className="remote-directory-dialog" aria-labelledby={`${prefix}-title`} onCancel={close}>
      <h2 id={`${prefix}-title`}>{title}</h2>
      <p className="muted">仅浏览此执行设备的目录与文件名。文件内容由远端服务读取，不回传原始配置或登录凭据。</p>
      <form
        aria-label="打开原生来源目录"
        onSubmit={(event) => {
          event.preventDefault();
          void load(path);
        }}
      >
        <Label htmlFor={`${prefix}-path`}>远端来源目录</Label>
        <Input
          id={`${prefix}-path`}
          name="directory"
          value={path}
          onChange={(nextValue) => setPath(nextValue)}
          disabled={busy}
        />
        <Button htmlType="submit" theme="outline" type="tertiary" disabled={busy || !path}>
          打开目录
        </Button>
      </form>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="remote-directory-list" role="region" aria-label="原生来源文件与目录" tabIndex={0}>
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
            className="remote-source-entry"
            htmlType="button"
            theme={selected === entry.path ? "light" : "borderless"}
            type="tertiary"
            key={entry.path}
            disabled={busy}
            aria-pressed={entry.kind === "file" ? selected === entry.path : undefined}
            onClick={() => (entry.kind === "directory" ? void load(entry.path) : setSelected(entry.path))}
          >
            {entry.name} · {entry.kind === "directory" ? "目录" : "文件"}
          </Button>
        ))}
        {listing && !listing.entries.length && <p className="muted">此目录没有可选的常规文件或子目录。</p>}
        {listing?.cursor && (
          <Button
            htmlType="button"
            theme="outline"
            type="tertiary"
            disabled={busy}
            onClick={() => void load(listing.path, listing.cursor)}
          >
            下一页来源
          </Button>
        )}
      </div>
      <Label htmlFor={`${prefix}-selected`}>已选来源文件</Label>
      <Input id={`${prefix}-selected`} readOnly value={selected ?? ""} />
      <div className="device-actions">
        <Button htmlType="button" theme="outline" type="tertiary" onClick={close}>
          取消
        </Button>
        <Button
          htmlType="button"
          disabled={busy || !selected || !listing || path !== listing.path}
          onClick={() => {
            const current = ++ticket.current;
            setBusy(true);
            void devices
              .run(target.hostId, () => devices.bridge.selectRemoteEngineSource({ ...target, kind, path: selected! }))
              .then(
                (value) => {
                  if (current === ticket.current) {
                    dialog.current?.close();
                    onSelect(value);
                  }
                },
                (failure) => {
                  if (current === ticket.current) setError(errorMessage(failure, "无法授权此来源文件。"));
                },
              )
              .finally(() => {
                if (current === ticket.current) setBusy(false);
              });
          }}
        >
          {busy ? "正在读取…" : "选择此文件"}
        </Button>
      </div>
    </dialog>
  );
}
