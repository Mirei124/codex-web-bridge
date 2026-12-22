import { SourcePickerDialog } from "../../components/ui/source-picker";
import { useEffect, useRef, useState } from "react";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import type { RemoteEngineSourceKind, RemoteEngineSourceListing, RemoteEngineSourceSelection } from "@cwb/runtime-core";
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
  const ticket = useRef(0);
  const [listing, setListing] = useState<RemoteEngineSourceListing>(),
    [path, setPath] = useState(""),
    [selected, setSelected] = useState<string>(),
    [busy, setBusy] = useState(true),
    [error, setError] = useState<string>();
  const close = () => {
    ticket.current++;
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
    <SourcePickerDialog
      title={title}
      description="仅浏览此执行设备的目录与文件名。文件内容由远端服务读取，不回传原始配置或登录凭据。"
      pathLabel="远端来源目录"
      path={path}
      onPath={setPath}
      onLoad={(next, cursor) => void load(next, cursor)}
      listing={listing}
      busy={busy}
      error={error}
      selected={selected}
      onSelectFile={setSelected}
      selectedLabel="已选来源文件"
      formLabel="打开原生来源目录"
      listLabel="原生来源文件与目录"
      pageLabel="下一页来源"
      emptyLabel="此目录没有可选的常规文件或子目录。"
      hideClose
      onCancel={close}
      confirmLabel="选择此文件"
      onConfirm={() => {
        const current = ++ticket.current;
        setBusy(true);
        setError(undefined);
        void devices
          .run(target.hostId, () => devices.bridge.selectRemoteEngineSource({ ...target, kind, path: selected! }))
          .then(
            (value) => {
              if (current === ticket.current) onSelect(value);
            },
            (failure) => {
              if (current === ticket.current) setError(errorMessage(failure, "无法授权此来源文件。"));
            },
          )
          .finally(() => {
            if (current === ticket.current) setBusy(false);
          });
      }}
    />
  );
}
