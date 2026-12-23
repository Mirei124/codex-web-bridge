import { Field } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { useId, useState } from "react";
import type { DirectRemoteHost, RemoteState } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import { randomId } from "../../random-id";
import { knownRejection, type DevicesClient } from "./client";

export function DirectWorkerForm({
  client,
  host,
  remote,
  ready,
  onConnected,
  onCancel,
}: {
  client: DevicesClient;
  host?: DirectRemoteHost;
  remote?: RemoteState;
  ready: boolean;
  onConnected: (hostId: string) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [hostId] = useState(() => host?.id ?? randomId());
  const [name, setName] = useState("");
  const [apiOrigin, setOrigin] = useState(host?.apiOrigin ?? "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState<string>();
  const [candidate, setCandidate] = useState<string>();
  const allowed = ready && !busy && !unknown;
  const connect = async (confirmInstanceId?: string) => {
    setBusy(true);
    setError(undefined);
    setCandidate(undefined);
    try {
      await client.connectDirect({
        hostId,
        ...(host || !name.trim() ? {} : { name: name.trim() }),
        apiOrigin,
        token,
        confirmInstanceId,
      });
      setToken("");
      onConnected(hostId);
    } catch (failure) {
      if (host) {
        const latest = await client.inspect(hostId).catch(() => undefined);
        setCandidate(latest?.candidateInstanceId);
      } else if (!knownRejection(failure)) {
        setUnknown(true);
        setToken("");
      }
      setError(errorMessage(failure, "设备连接未确认，请核对后再试。"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="grid min-w-0 gap-3 wrap-anywhere"
      method="post"
      aria-labelledby={id}
      onSubmit={(event) => {
        event.preventDefault();
        if (allowed) void connect();
      }}
    >
      <h3 id={id}>{host ? "业务连接设置" : "连接已有 Worker"}</h3>
      {host && <p>上次核对实例：{host.instanceId}</p>}
      <fieldset className="relative grid min-w-0 gap-2" disabled={!allowed}>
        <legend>Worker 连接信息</legend>
        {!host && (
          <Field>
            <Label htmlFor={id + "-name"}>设备名称（可选）</Label>
            <Input id={id + "-name"} name="name" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        )}
        <Field>
          <Label htmlFor={id + "-address"}>业务地址</Label>
          <Input
            id={id + "-address"}
            name="address"
            type="url"
            value={apiOrigin}
            placeholder="https://worker.example.com"
            required
            onChange={(event) => {
              setOrigin(event.target.value);
              setCandidate(undefined);
            }}
          />
        </Field>
        <Field>
          <Label htmlFor={id + "-token"}>Worker 连接凭据</Label>
          <Input
            id={id + "-token"}
            name="token"
            type="password"
            autoComplete="off"
            value={token}
            required
            onChange={(event) => {
              setToken(event.target.value);
              setCandidate(undefined);
            }}
          />
          <FieldDescription>凭据只保留在主 Server 的当前连接中，断开或重启后需重新输入。</FieldDescription>
        </Field>
      </fieldset>
      {error && <FormError>{error}</FormError>}
      {candidate && <p role="status">发现 Worker 实例 {candidate}。请核对实例身份后再更换。</p>}
      <div className="flex flex-wrap items-center gap-2">
        {!unknown && (
          <Button type="submit" disabled={!allowed}>
            {busy ? "正在验证…" : host ? "重新验证连接" : "验证并登记"}
          </Button>
        )}
        {candidate && (
          <Button
            type="button"
            variant="outline"

            disabled={!allowed}
            onClick={() => void connect(candidate)}
          >
            确认连接此实例
          </Button>
        )}
        {unknown && (
          <Button
            type="button"
            variant="outline"

            disabled={busy || !ready}
            onClick={() => {
              setBusy(true);
              void client
                .inventory()
                .then((ok) => {
                  if (!ok) return;
                  if (client.getSnapshot().hosts.some((item) => item.id === hostId)) onConnected(hostId);
                  else {
                    setUnknown(false);
                    setError("设备清单中没有本次登记。请重新输入凭据后验证。");
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            核对登记结果
          </Button>
        )}
        {host && remote?.phase === "connected" && (
          <Button
            type="button"
            variant="outline"

            disabled={!allowed}
            onClick={() => {
              setBusy(true);
              void client
                .run(hostId, () => client.bridge.disconnectRemoteHost(hostId))
                .then((state) => {
                  client.setState(state);
                  setToken("");
                  setError(undefined);
                })
                .catch((failure) => setError(errorMessage(failure, "无法确认已断开连接。")))
                .finally(() => setBusy(false));
            }}
          >
            仅断开连接
          </Button>
        )}
        {onCancel && (
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
        )}
      </div>
    </form>
  );
}
