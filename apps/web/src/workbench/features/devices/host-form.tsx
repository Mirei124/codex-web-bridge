import { Checkbox } from "../../components/ui/checkbox";
import {
  Confirmation,
  ConfirmationTitle,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../../components/ui/confirmation";
import { Field, FieldContent } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { NativeSelect } from "../../components/ui/native-select";
import type { WorkerInstallSettings } from "./install-page";
import { BootstrapProbe } from "./bootstrap-probe";
import { randomId } from "../../random-id";
import { useId, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type {
  RemoteHostInput,
  RemoteBootstrapResult,
  ServerInstallReceipt,
  RemoteHost,
  SshRemoteHost,
} from "@cwb/runtime-core";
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
const fromSsh = (host: SshRemoteHost): Partial<HostDraft> => {
  const { hostKeySha256: _fingerprint, revision: _revision, businessOrigin: _businessOrigin, launch, ...values } = host;
  return launch
    ? { ...values, mode: "single-executable", executable: launch.executable, node: "", serverEntry: "" }
    : { ...values, mode: "node-script" };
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
  installed,
  attaching,
  installSettings,
}: {
  client: DevicesClient;
  bridge: DesktopBridge;
  ready: boolean;
  onCreated: (id: string) => void;
  onCancel: () => void;
  installed?: ServerInstallReceipt;
  attaching?: RemoteHost;
  installSettings?: WorkerInstallSettings;
}) {
  const prefix = useId();
  const [draft, setDraft] = useState<HostDraft>(() => ({
    ...fresh(),
    ...(installed
      ? {
          ...installed.target,
          name: installed.target.hostname,
          mode: "single-executable" as const,
          executable: installed.destination + "/cwb-server",
        }
      : {}),
    ...(installSettings
      ? { ...installSettings, tokenFile: installSettings.dataDir.replace(/\/$/, "") + "/runtime.token" }
      : {}),
    ...(attaching
      ? attaching.kind === "direct"
        ? {
            id: attaching.id,
            name: attaching.name,
            apiOrigin: attaching.apiOrigin,
            ...(attaching.ssh ? fromSsh(attaching.ssh) : {}),
          }
        : fromSsh(attaching)
      : {}),
  }));
  const [password, setPassword] = useState("");
  const versions = useRef<Partial<Record<keyof HostDraft, number>>>({});
  const autoValues = useRef(new Map<keyof HostDraft, unknown>());
  const [probeBusy, setProbeBusy] = useState(false);

  const [preview, setPreview] = useState<{
    previewId: string;
    fingerprint: string;
    expiresAt: string;
    changed?: boolean;
  }>();
  const [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false);
  const [error, setError] = useState<string>();
  const change = (patch: Partial<HostDraft>) => {
    const keys = Object.keys(patch) as (keyof HostDraft)[];
    for (const key of keys) {
      versions.current[key] = (versions.current[key] ?? 0) + 1;
      autoValues.current.delete(key);
    }
    const clear = keys.some((key) => ["hostname", "port", "username", "authentication", "identityFile"].includes(key))
      ? new Map(autoValues.current)
      : undefined;
    if (clear) autoValues.current.clear();
    const defaults: Partial<HostDraft> = {
      mode: "node-script",
      node: "",
      serverEntry: "",
      executable: "",
      dataDir: "",
      tokenFile: "",
      codex: undefined,
      claude: undefined,
    };
    setDraft((value) => {
      const next = { ...value, ...patch };
      if (clear)
        for (const [key, auto] of clear)
          if (!(key in patch) && value[key] === auto) Object.assign(next, { [key]: defaults[key] });
      return next;
    });
    setPreview(undefined);
    setPassword("");
    setChecked(false);
  };
  const prepareProbeApply = () => {
    const before = { ...versions.current };
    return (result: RemoteBootstrapResult) => {
      setDraft((current) => {
        if (
          ["hostname", "port", "username", "authentication", "identityFile"].some(
            (key) => (versions.current[key as keyof HostDraft] ?? 0) !== (before[key as keyof HostDraft] ?? 0),
          )
        )
          return current;
        const patch: Partial<HostDraft> = {};
        const offer = <K extends keyof HostDraft>(key: K, value: HostDraft[K]) => {
          if (
            (versions.current[key] ?? 0) !== (before[key] ?? 0) ||
            (current[key] !== "" && current[key] !== undefined)
          )
            return;
          patch[key] = value;
          autoValues.current.set(key, value);
        };
        offer("node", result.programs.node ?? "");
        offer("executable", result.programs.server ?? "");
        offer("codex", result.programs.codex);
        offer("claude", result.programs.claude);
        const directory = result.home.replace(/\/$/, "") + "/.local/share/cwb_workbench/remote-runtime";
        offer("dataDir", directory);
        offer("tokenFile", directory + "/runtime.token");
        if (result.programs.server && (versions.current.mode ?? 0) === 0 && !current.node && !current.serverEntry) {
          patch.mode = "single-executable";
          autoValues.current.set("mode", "single-executable");
        }
        return { ...current, ...patch };
      });
      setPreview(undefined);
      setChecked(false);
    };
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
      className="grid min-w-0 gap-3 wrap-anywhere"
      aria-label="登记远端设备"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || busy || unknown || probeBusy) return;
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
      <h2>
        {attaching ? (attaching.kind === "direct" ? "为已有 Worker 配置 SSH" : "重新核对 SSH 管理") : "登记远端设备"}
      </h2>
      <FieldDescription>核对 SSH 指纹后可探测系统与已部署程序。登记后可显式启动或连接现有 Worker。</FieldDescription>
      <fieldset className="relative grid min-w-0 gap-2" disabled={!ready || busy || unknown}>
        <legend>连接与服务路径</legend>
        <Field>
          <Label htmlFor={`${prefix}-host-launch-mode`}>服务启动方式</Label>
          <NativeSelect
            id={`${prefix}-host-launch-mode`}
            name="launchMode"
            value={draft.mode}
            onChange={(event) => change({ mode: event.target.value as HostDraft["mode"] })}
          >
            <option value="node-script">Node 与服务脚本</option>
            <option value="single-executable">单文件可执行程序</option>
          </NativeSelect>
          <FieldDescription>选择已部署在远端的程序；登记不会安装或下载。路径作为原样参数使用。</FieldDescription>
        </Field>
        {[...fields, ...launchFields].map(([key, label, placeholder]) => (
          <Field key={key}>
            <Label htmlFor={`${prefix}-host-${key}`}>{label}</Label>
            <Input
              id={`${prefix}-host-${key}`}
              type={key === "apiOrigin" ? "url" : "text"}
              name={key}
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby={key === "apiOrigin" ? `${prefix}-host-api-origin-hint` : undefined}
              required
              readOnly={!!attaching && key === "name"}
              value={draft[key]}
              placeholder={placeholder}
              onChange={(event) => change({ [key]: event.target.value })}
            />
            {key === "apiOrigin" && (
              <FieldDescription id={`${prefix}-host-api-origin-hint`}>
                独立于 SSH 主机，仅填写协议、IP/域名和可选端口，不含路径。反代端口可与后端服务端口不同。
              </FieldDescription>
            )}
          </Field>
        ))}
        <Field>
          <Label htmlFor={`${prefix}-host-port`}>SSH 端口</Label>
          <Input
            id={`${prefix}-host-port`}
            type="number"
            required
            min={1}
            max={65535}
            value={draft.port}
            onChange={(event) => change({ port: Number(event.target.value) })}
          />
        </Field>
        <Field>
          <Label htmlFor={`${prefix}-host-auth`}>SSH 认证方式</Label>
          <NativeSelect
            id={`${prefix}-host-auth`}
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
          </NativeSelect>
        </Field>
        {draft.authentication === "identity-file" && (
          <Field>
            <Label htmlFor={`${prefix}-host-identity`}>SSH 私钥（执行设备）</Label>
            <FieldContent>
              <Input id={`${prefix}-host-identity`} readOnly required value={draft.identityFile ?? ""} />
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
            </FieldContent>
          </Field>
        )}
        <BootstrapProbe
          bridge={bridge}
          target={{
            hostname: draft.hostname,
            port: draft.port,
            username: draft.username,
            authentication: draft.authentication,
            ...(draft.identityFile ? { identityFile: draft.identityFile } : {}),
          }}
          ready={ready && !busy && !unknown}
          onBusy={setProbeBusy}
          prepareApply={prepareProbeApply}
        />
        <Field>
          <Label htmlFor={`${prefix}-host-api-port`}>远端服务端口（固定）</Label>
          <Input
            id={`${prefix}-host-api-port`}
            type="number"
            min={1}
            max={65535}
            required
            value={draft.remotePort}
            onChange={(event) => change({ remotePort: Number(event.target.value) })}
          />
          <FieldDescription>远端 HTTP 监听端口（1–65535）；启动服务时使用此固定端口。</FieldDescription>
        </Field>
        <ConfirmationDisclosure>
          <ConfirmationSummary>远端引擎（可选）</ConfirmationSummary>
          {(["codex", "claude"] as const).map((key) => (
            <Field key={key}>
              <Label htmlFor={`${prefix}-host-${key}`}>{key === "codex" ? "Codex" : "Claude"} 绝对路径</Label>
              <Input
                id={`${prefix}-host-${key}`}
                value={draft[key] ?? ""}
                onChange={(event) => change({ [key]: event.target.value || undefined })}
              />
            </Field>
          ))}
        </ConfirmationDisclosure>
      </fieldset>
      {error && <FormError>{error}</FormError>}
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
        <Confirmation>
          <ConfirmationTitle>确认 SSH 主机指纹</ConfirmationTitle>
          {preview.changed && <p role="alert">此 SSH 主机的指纹已变化。请先通过可信途径核对新指纹。</p>}
          <code>{preview.fingerprint}</code>
          <FieldDescription>
            请与服务器管理者提供的指纹核对。有效期至 {new Date(preview.expiresAt).toLocaleTimeString()}。
          </FieldDescription>
          <div className="relative flex items-center gap-2">
            <Checkbox
              id={prefix + "-fingerprint"}
              checked={checked}
              disabled={busy}
              onCheckedChange={(value) => setChecked(value === true)}
            />
            <Label htmlFor={prefix + "-fingerprint"}>我已核对该主机指纹</Label>
          </div>
          {attaching && draft.authentication === "password" && (
            <Field>
              <Label htmlFor={`${prefix}-host-confirm-password`}>SSH 密码</Label>
              <Input
                id={`${prefix}-host-confirm-password`}
                type="password"
                autoComplete="off"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <FieldDescription>已通过本次指纹核对且认证成功的密码仅保留在主 Server 内存。</FieldDescription>
            </Field>
          )}
          <Button
            type="button"
            disabled={!ready || busy || !checked}
            onClick={() => {
              setBusy(true);
              setError(undefined);
              const secret = password;
              setPassword("");
              void bridge
                .confirmRemoteHost({
                  previewId: preview.previewId,
                  fingerprint: preview.fingerprint,
                  ...(secret ? { password: secret } : {}),
                })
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
        </Confirmation>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={busy || unknown} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={!ready || busy || unknown || probeBusy}>
          {busy ? "正在核对…" : "预览主机指纹"}
        </Button>
      </div>
    </form>
  );
}
