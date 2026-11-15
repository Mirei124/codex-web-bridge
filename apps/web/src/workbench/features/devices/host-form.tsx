import { randomId } from "../../random-id";
import { useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { RemoteHostInput } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import { knownRejection, type DevicesClient } from "./client";
type HostDraft = Omit<RemoteHostInput, "node" | "serverEntry" | "launch"> & {
  mode: "node-script" | "single-executable";
  node: string;
  serverEntry: string;
  executable: string;
};
const fresh = (): HostDraft => ({
  id: randomId(),
  name: "",
  hostname: "",
  apiOrigin: "",
  remotePort: 43123,
  port: 22,
  username: "",
  authentication: "password",
  mode: "node-script",
  executable: "",
  node: "",
  serverEntry: "",
  dataDir: "",
  tokenFile: "",
});
export function HostForm({
  client,
  bridge,
  ready,
  onCreated,
  onCancel,
}: {
  client: DevicesClient;
  bridge: DesktopBridge;
  ready: boolean;
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(fresh);
  const [preview, setPreview] = useState<{ previewId: string; fingerprint: string; expiresAt: string }>();
  const [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false);
  const [error, setError] = useState<string>();
  const change = (patch: Partial<HostDraft>) => {
    setDraft((value) => ({ ...value, ...patch }));
    setPreview(undefined);
    setChecked(false);
  };
  const fields = [
    ["name", "设备名称", "工作服务器"],
    ["hostname", "SSH 主机", "server.example.com"],
    ["apiOrigin", "API 地址（HTTP/HTTPS origin）", "https://api.example.com"],
    ["username", "SSH 用户名", "user"],
    ["dataDir", "远端应用数据目录", "/home/user/.workbench/runtime"],
    ["tokenFile", "远端令牌文件", "/home/user/.workbench/runtime.token"],
  ] as const;
  const launchFields =
    draft.mode === "node-script"
      ? ([
          ["node", "远端 Node 路径", "/usr/bin/node"],
          ["serverEntry", "远端服务入口", "/opt/workbench/apps/server/dist/runtime/cli.js"],
        ] as const)
      : ([["executable", "远端单文件程序路径", "/opt/workbench/cwb-server"]] as const);
  return (
    <form
      className="device-form"
      aria-label="登记远端设备"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || busy || unknown) return;
        setBusy(true);
        setError(undefined);
        const { mode, node, serverEntry, executable, ...base } = draft;
        const input: RemoteHostInput =
          mode === "node-script"
            ? { ...base, node, serverEntry }
            : { ...base, launch: { kind: "single-executable", executable } };
        void bridge
          .previewRemoteHost(input)
          .then(setPreview, (failure) => setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。")))
          .finally(() => setBusy(false));
      }}
    >
      <h2>登记远端设备</h2>
      <p className="muted">先核对 SSH 主机指纹。登记不会安装或启动远端服务。</p>
      <fieldset disabled={!ready || busy || unknown}>
        <legend>连接与服务路径</legend>
        <div className="field">
          <Label htmlFor="host-launch-mode">服务启动方式</Label>
          <select
            id="host-launch-mode"
            name="launchMode"
            value={draft.mode}
            onChange={(event) => change({ mode: event.target.value as HostDraft["mode"] })}
          >
            <option value="node-script">Node 与服务脚本</option>
            <option value="single-executable">单文件可执行程序</option>
          </select>
          <p className="field-hint">选择已部署在远端的程序；登记不会安装或下载。路径作为原样参数使用。</p>
        </div>
        {[...fields, ...launchFields].map(([key, label, placeholder]) => (
          <div className="field" key={key}>
            <Label htmlFor={`host-${key}`}>{label}</Label>
            <Input
              id={`host-${key}`}
              type={key === "apiOrigin" ? "url" : "text"}
              name={key}
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby={key === "apiOrigin" ? "host-api-origin-hint" : undefined}
              required
              value={draft[key]}
              placeholder={placeholder}
              onChange={(event) => change({ [key]: event.target.value })}
            />
            {key === "apiOrigin" && (
              <p id="host-api-origin-hint" className="field-hint">
                独立于 SSH 主机，仅填写协议、IP/域名和可选端口，不含路径。反代端口可与后端服务端口不同。
              </p>
            )}
          </div>
        ))}
        <div className="field">
          <Label htmlFor="host-port">SSH 端口</Label>
          <Input
            id="host-port"
            type="number"
            required
            min={1}
            max={65535}
            value={draft.port}
            onChange={(event) => change({ port: Number(event.target.value) })}
          />
        </div>
        <div className="field">
          <Label htmlFor="host-auth">SSH 认证方式</Label>
          <select
            id="host-auth"
            value={draft.authentication}
            onChange={(event) =>
              change({
                authentication: event.target.value as RemoteHostInput["authentication"],
                identityFile: undefined,
              })
            }
          >
            <option value="password">每次连接输入密码</option>
            <option value="ssh-agent">SSH Agent</option>
            <option value="identity-file">私钥文件</option>
          </select>
        </div>
        {draft.authentication === "identity-file" && (
          <div className="field">
            <Label htmlFor="host-identity">SSH 私钥（执行设备）</Label>
            <Input id="host-identity" readOnly required value={draft.identityFile ?? ""} />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setBusy(true);
                void bridge
                  .chooseSshIdentityFile()
                  .then(
                    (path) => {
                      if (path) change({ identityFile: path });
                    },
                    (failure) => setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。")),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              选择 SSH 私钥
            </Button>
          </div>
        )}
        <div className="field">
          <Label htmlFor="host-api-port">远端服务端口（固定）</Label>
          <Input
            id="host-api-port"
            type="number"
            min={1}
            max={65535}
            required
            value={draft.remotePort}
            onChange={(event) => change({ remotePort: Number(event.target.value) })}
          />
          <p className="field-hint">远端 HTTP 监听端口（1–65535）；启动服务时使用此固定端口。</p>
        </div>
        <details>
          <summary>远端引擎（可选）</summary>
          {(["codex", "claude"] as const).map((key) => (
            <div className="field" key={key}>
              <Label htmlFor={`host-${key}`}>{key === "codex" ? "Codex" : "Claude"} 绝对路径</Label>
              <Input
                id={`host-${key}`}
                value={draft[key] ?? ""}
                onChange={(event) => change({ [key]: event.target.value || undefined })}
              />
            </div>
          ))}
        </details>
      </fieldset>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {unknown && (
        <div role="alert">
          <p>登记结果未确认。请先只读核对，不会自动重新登记。</p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void client
                .inventory()
                .then((ok) => {
                  if (!ok) return;
                  if (client.getSnapshot().hosts.some((host) => host.id === draft.id)) onCreated(draft.id);
                  else {
                    setUnknown(false);
                    setPreview(undefined);
                    setError("已成功读取设备清单，未发现此次登记。请重新预览后确认。");
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            核对登记结果
          </Button>
        </div>
      )}
      {preview && !unknown && (
        <div className="device-fingerprint">
          <h3>确认 SSH 主机指纹</h3>
          <code>{preview.fingerprint}</code>
          <p className="field-hint">
            请与服务器管理者提供的指纹核对。有效期至 {new Date(preview.expiresAt).toLocaleTimeString()}。
          </p>
          <Label>
            <input
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(event) => setChecked(event.target.checked)}
            />{" "}
            我已核对该主机指纹
          </Label>
          <Button
            type="button"
            disabled={!ready || busy || !checked}
            onClick={() => {
              setBusy(true);
              setError(undefined);
              void bridge
                .confirmRemoteHost({ previewId: preview.previewId, fingerprint: preview.fingerprint })
                .then(
                  async (host) => {
                    await client.inventory();
                    onCreated(host.id);
                  },
                  (failure) => {
                    setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
                    if (!knownRejection(failure)) setUnknown(true);
                  },
                )
                .finally(() => setBusy(false));
            }}
          >
            确认登记设备
          </Button>
        </div>
      )}
      <div className="device-actions">
        <Button type="button" variant="outline" disabled={busy || unknown} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={!ready || busy || unknown}>
          {busy ? "正在核对…" : "预览主机指纹"}
        </Button>
      </div>
    </form>
  );
}
