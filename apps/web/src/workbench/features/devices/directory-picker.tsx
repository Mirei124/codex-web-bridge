import { SourcePickerDialog } from "../../components/ui/source-picker";
import { type RemoteSourceScope } from "./source-scope";
import { useEffect, useRef, useState } from "react";
import type { RemoteDirectoryListing, RemoteDirectorySelection } from "@cwb/runtime-core";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import { errorMessage } from "../../client";
import type { DevicesClient } from "./client";
export function DirectoryPicker({
  client,
  target,
  onSelect,
  onClose,
  purpose = "cwd",
  scope,
  sourceInvoker,
}: {
  purpose?: "cwd" | "skill";
  scope?: RemoteSourceScope;
  sourceInvoker?: HTMLElement;
  client: DevicesClient;
  target: RemoteTarget;
  onSelect: (value: RemoteDirectorySelection) => void;
  onClose: () => void;
}) {
  const ticket = useRef(0);
  const [listing, setListing] = useState<RemoteDirectoryListing>();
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
  const [busy, setBusy] = useState(true);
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
    void load();
    return () => {
      ticket.current++;
    };
  }, []);
  return (
    <SourcePickerDialog
      sourceInvoker={sourceInvoker}
      title={purpose === "skill" ? "选择远端Skill来源目录" : "选择远端工作目录"}
      description={
        purpose === "skill"
          ? "持续引用此设备的原目录；外部修改在下一执行轮读取。"
          : "在当前设备与连接中选择，不使用本机目录。"
      }
      pathLabel="目录路径"
      path={path}
      onPath={setPath}
      onLoad={(next, cursor) => void load(next, cursor)}
      placeholder="留空打开远端主目录"
      pathEditableWhileBusy
      allowEmptyPath
      openLabel="打开"
      listing={listing}
      busy={busy}
      error={error}
      formLabel="打开远端目录"
      listLabel="远端子目录"
      pageLabel="下一页目录"
      emptyLabel="此目录没有可浏览的子目录。"
      hideClose
      cancelDisabled={busy}
      onCancel={() => {
        ticket.current++;
        onClose();
      }}
      confirmLabel="选择此目录"
      onConfirm={() => {
        const current = ++ticket.current;
        setBusy(true);
        setError(undefined);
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
    />
  );
}
