import { ItemButton, ItemContent, ItemTitle } from "../../components/ui/item";
import { Checkbox } from "../../components/ui/checkbox";
import { Confirmation, ConfirmationDisclosure, ConfirmationSummary } from "../../components/ui/confirmation";
import { Field, FieldContent } from "../../components/ui/field";
import { FormError } from "../../components/ui/status";
import { NativeSelect } from "../../components/ui/native-select";
import { PanelHeader } from "../../components/ui/panel";
import { BootstrapProbe } from "./bootstrap-probe";
import type { RemoteBootstrapResult } from "@cwb/runtime-core";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { ServerInstallClient, InstallDraft } from "./install-client";
import type { ServerInstallReceipt } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
const reasons = {
  "auth-or-connection": "SSH 认证或连接未完成，尚未开始上传。",
  "unsupported-target": "目标不是受支持的 Linux x64，尚未开始上传。",
  "source-changed": "来源包已变化或不可用，尚未开始上传。",
  "transfer-unconfirmed": "目录创建、复制或读回结果未确认；目标可能已有部分或完整文件。",
  interrupted: "原任务已中断或服务已重启；结果保留待核对。",
};
function Receipt({ value }: { value: ServerInstallReceipt }) {
  return (
    <Confirmation aria-label="原安装回执">
      <div>
        <h3>
          {value.state === "confirmed"
            ? "原复制已确认完成"
            : value.state === "sending"
              ? "原安装正在处理"
              : "原安装待核对"}
        </h3>
        <p>
          {value.target.username}@{value.target.hostname}:{value.target.port} → <code>{value.destination}</code>
        </p>
        <p>
          原请求：<code>{value.requestId}</code>
        </p>
        <p>
          {value.phase === "preflight"
            ? "阶段：准备检查"
            : value.phase === "transferring"
              ? "阶段：复制及完整性核对"
              : "阶段：原复制完成"}{" "}
          · {value.updatedAt}
        </p>
        {value.reason && <p>{reasons[value.reason]}</p>}
        {value.inspection && (
          <p role="status">
            {value.inspection.state === "checking"
              ? "只读核对正在 Server 后台运行，可轮询原回执。"
              : "上次只读核对结果未知；不会自动重跑，可显式重新核对。"}
          </p>
        )}
        {value.verification && (
          <p>
            上次只读核对（{value.verification.checkedAt}）：
            {value.verification.state === "matching"
              ? "当时安装包文件的大小、SHA256 和模式一致。"
              : "未确认目标安装包文件一致；这不改变原复制回执。"}
          </p>
        )}
        <p>这不会启动服务。历史复制回执不证明目标现在仍未改动。</p>
      </div>
    </Confirmation>
  );
}
export interface WorkerInstallSettings {
  dataDir: string;
  apiOrigin: string;
  remotePort: number;
}
export function ServerInstallPage({
  client,
  ready,
  active,
  onClose,
  onInstalled,
}: {
  client: ServerInstallClient;
  ready: boolean;
  active: boolean;
  onClose: () => void;
  onInstalled?: (receipt: ServerInstallReceipt, settings?: WorkerInstallSettings) => void;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot),
    prefix = useId();
  const [password, setPassword] = useState(""),
    [inspectionPassword, setInspectionPassword] = useState("");
  const [probeBusy, setProbeBusy] = useState(false);
  const [probe, setProbe] = useState<{ key: string; result: RemoteBootstrapResult }>();
  const [settings, setSettings] = useState<WorkerInstallSettings>({ dataDir: "", apiOrigin: "", remotePort: 43123 });
  const receipt = state.selectedId ? state.records[state.selectedId] : undefined;
  useEffect(() => {
    if (active && ready) void client.loadRecords();
    if (!active) {
      setPassword("");
      setInspectionPassword("");
    }
  }, [client, active, ready]);
  useEffect(() => {
    if (!active || !ready || !state.selectedId) return;
    const running =
      receipt?.state === "sending" ||
      receipt?.inspection?.state === "checking" ||
      (!receipt && state.pendingId === state.selectedId);
    if (!running) return;
    const poll = () => {
      if (!client.getSnapshot().reading) void client.refresh();
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => clearInterval(timer);
  }, [client, active, ready, state.selectedId, state.pendingId, receipt?.state, receipt?.inspection?.state]);
  useEffect(() => setPassword(""), [state.preview?.previewId]);
  useEffect(() => setInspectionPassword(""), [state.selectedId]);
  const d = state.draft,
    locked = client.locked(),
    disabled = !ready || locked || state.busy === "source";
  const target = {
    hostname: d.hostname,
    port: d.port,
    username: d.username,
    authentication: d.authentication,
    ...(d.identityFile ? { identityFile: d.identityFile } : {}),
  };
  const targetKey = JSON.stringify(target);
  const platform = probe?.key === targetKey ? probe.result : undefined;
  const needsProbe = !!onInstalled && platform?.supported !== true;
  const field = (key: keyof InstallDraft, label: string, type = "text") => (
    <Field>
      <Label htmlFor={`${prefix}-${key}`}>{label}</Label>
      <Input
        id={`${prefix}-${key}`}
        name={key}
        type={type}
        required={key !== "identityFile"}
        value={d[key]}
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => client.edit({ [key]: key === "port" ? Number(event.target.value) : event.target.value })}
      />
    </Field>
  );
  return (
    <section className="@container grid min-w-0 gap-3 wrap-anywhere" aria-labelledby={`${prefix}-title`}>
      <PanelHeader back={{ label: "返回设备管理", onBack: onClose }}>
        <h2 id={`${prefix}-title`}>上传安装 Linux Server</h2>
        <p>
          来源是主 Server 执行设备上的正式包目录，不是浏览器所在电脑或下载目录。只复制到 SSH
          目标的新目录，不执行或启动程序。
        </p>
      </PanelHeader>
      <form
        className="grid min-w-0 gap-3"
        aria-labelledby={`${prefix}-form-title`}
        onSubmit={(event) => {
          event.preventDefault();
          void client.preview();
        }}
      >
        <h3 id={`${prefix}-form-title`}>选择来源和目标</h3>
        <fieldset className="relative grid min-w-0 gap-2" disabled={disabled}>
          <legend>正式包与 SSH 连接</legend>
          <Field>
            <Label htmlFor={`${prefix}-source`}>主 Server 包目录</Label>
            <FieldContent>
              <Input id={`${prefix}-source`} name="sourcePath" value={d.sourcePath} readOnly required />
              <Button type="button" onClick={() => void client.chooseSource()}>
                选择主 Server 包目录
              </Button>
            </FieldContent>
          </Field>
          {field("hostname", "目标 SSH 主机")}
          {field("port", "目标 SSH 端口", "number")}
          {field("username", "目标 SSH 用户")}
          <Field>
            <Label htmlFor={`${prefix}-auth`}>安装 SSH 认证方式</Label>
            <NativeSelect
              id={`${prefix}-auth`}
              name="authentication"
              value={d.authentication}
              onChange={(event) => {
                client.edit({ authentication: event.target.value as InstallDraft["authentication"], identityFile: "" });
                setPassword("");
              }}
            >
              <option value="password">密码（仅本次操作）</option>
              <option value="ssh-agent">SSH Agent</option>
              <option value="identity-file">主 Server 私钥</option>
            </NativeSelect>
          </Field>
          {d.authentication === "identity-file" && (
            <Field>
              <Label htmlFor={`${prefix}-identity`}>主 Server SSH 私钥</Label>
              <FieldContent>
                <Input id={`${prefix}-identity`} value={d.identityFile} readOnly required />
                <Button type="button" onClick={() => void client.chooseIdentity()}>
                  选择安装 SSH 私钥
                </Button>
              </FieldContent>
            </Field>
          )}
          {field("destination", "目标新安装目录（绝对路径）")}
          {onInstalled && (
            <BootstrapProbe
              bridge={client.bridge}
              target={target}
              ready={ready && !locked && !state.busy}
              onBusy={setProbeBusy}
              prepareApply={() => (result) => {
                setProbe({ key: targetKey, result });
                const host = d.hostname.includes(":") ? "[" + d.hostname + "]" : d.hostname;
                setSettings((value) => ({
                  ...value,
                  dataDir:
                    value.dataDir || result.home.replace(/\/$/, "") + "/.local/share/cwb_workbench/remote-runtime",
                  apiOrigin: value.apiOrigin || `http://${host}:${value.remotePort}`,
                }));
              }}
            />
          )}
          {onInstalled && platform?.supported && (
            <>
              <Field>
                <Label htmlFor={prefix + "-data"}>Worker 数据目录</Label>
                <Input
                  id={prefix + "-data"}
                  required
                  value={settings.dataDir}
                  onChange={(event) => setSettings({ ...settings, dataDir: event.target.value })}
                />
              </Field>
              <Field>
                <Label htmlFor={prefix + "-listen"}>Worker 监听端口</Label>
                <Input
                  id={prefix + "-listen"}
                  required
                  type="number"
                  min={1}
                  max={65535}
                  value={settings.remotePort}
                  onChange={(event) => setSettings({ ...settings, remotePort: Number(event.target.value) })}
                />
              </Field>
              <Field>
                <Label htmlFor={prefix + "-access"}>Worker 业务地址</Label>
                <Input
                  id={prefix + "-access"}
                  required
                  type="url"
                  value={settings.apiOrigin}
                  onChange={(event) => setSettings({ ...settings, apiOrigin: event.target.value })}
                />
              </Field>
            </>
          )}
        </fieldset>
        <p>既有目标目录不会覆盖或复用。失败后保留目录供人工处理，不自动删除。当前只支持 Linux x64。</p>
        <Button type="submit" disabled={!ready || locked || !!state.busy || probeBusy || needsProbe}>
          {state.busy === "preview" ? "正在验证包与读取指纹…" : "预览安装与 SSH 指纹"}
        </Button>
      </form>
      {state.preview && !locked && (
        <form
          className="grid min-w-0 gap-3"
          aria-labelledby={`${prefix}-confirm-title`}
          onSubmit={(event) => {
            event.preventDefault();
            const secret = password;
            setPassword("");
            void client.confirm(secret);
          }}
        >
          <h3 id={`${prefix}-confirm-title`}>确认本次复制</h3>
          <p>
            目标：{d.username}@{d.hostname}:{d.port} → <code>{state.preview.destination}</code>
          </p>
          <p>
            SSH 指纹：<code>{state.preview.fingerprint}</code>
          </p>
          {onInstalled && platform && (
            <dl>
              <dt>目标平台</dt>
              <dd>
                {platform.platform} / {platform.architecture}
              </dd>
              <dt>版本构建标识</dt>
              <dd>{state.preview.source.buildId}</dd>
              <dt>数据目录</dt>
              <dd>{settings.dataDir}</dd>
              <dt>监听</dt>
              <dd>0.0.0.0:{settings.remotePort}</dd>
              <dt>业务地址</dt>
              <dd>{settings.apiOrigin}</dd>
            </dl>
          )}
          <ConfirmationDisclosure>
            <ConfirmationSummary>包完整性与原始文件（{state.preview.source.files.length}）</ConfirmationSummary>
            <p>bundleHash 是完整性引用，不是发行者签名认证。</p>
            <code>{state.preview.source.bundleHash}</code>
            <ul>
              {state.preview.source.files.map((file) => (
                <li key={file.name}>
                  {file.name} · {file.bytes} bytes
                </li>
              ))}
            </ul>
          </ConfirmationDisclosure>
          <fieldset className="relative grid min-w-0 gap-2" disabled={!ready || !!state.busy}>
            <legend>显式确认安装写入</legend>
            <div className="relative flex items-center gap-2">
              <Checkbox
                id={prefix + "-confirmed"}
                disabled={!ready || !!state.busy}
                checked={state.checked}
                onCheckedChange={(value) => client.check(value === true)}
              />
              <Label htmlFor={prefix + "-confirmed"}>已核对指纹、来源和新目录，允许本次上传</Label>
            </div>
            {d.authentication === "password" && (
              <Field>
                <Label htmlFor={`${prefix}-password`}>本次安装 SSH 密码</Label>
                <Input
                  id={`${prefix}-password`}
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required={!onInstalled || !platform?.supported}
                />
              </Field>
            )}
            <Button type="submit" disabled={!state.checked}>
              确认上传安装包文件（不启动）
            </Button>
          </fieldset>
        </form>
      )}
      {receipt && (receipt.state === "confirmed" || receipt.verification?.state === "matching") && onInstalled && (
        <Button
          type="button"
          disabled={!ready}
          onClick={() =>
            onInstalled(
              receipt,
              receipt.target.hostname === d.hostname &&
                receipt.target.port === d.port &&
                receipt.target.username === d.username &&
                receipt.destination === d.destination
                ? settings
                : undefined,
            )
          }
        >
          使用已安装程序配置 Worker
        </Button>
      )}
      {state.error && <FormError>{state.error}</FormError>}
      {state.readError && <FormError>{state.readError}</FormError>}
      {state.indexError && <FormError>{state.indexError}</FormError>}
      {state.selectedId && (
        <section aria-label="安装只读核对">
          {receipt ? (
            <Receipt value={receipt} />
          ) : (
            <p>
              原安装请求 <code>{state.selectedId}</code> 待核对；不会自动再次上传。
            </p>
          )}
          <Button type="button" disabled={!ready || state.reading} onClick={() => void client.refresh()}>
            读取原安装回执
          </Button>
          <form
            className="grid min-w-0 gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const secret = inspectionPassword;
              setInspectionPassword("");
              void client.inspect(secret);
            }}
            aria-label="显式核对目标安装包文件"
          >
            {receipt?.target.authentication === "password" && (
              <Field>
                <Label htmlFor={`${prefix}-inspect-password`}>只读核对 SSH 密码（仅本次）</Label>
                <Input
                  id={`${prefix}-inspect-password`}
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={inspectionPassword}
                  onChange={(event) => setInspectionPassword(event.target.value)}
                  required
                />
              </Field>
            )}
            <Button
              type="submit"
              disabled={
                !ready ||
                !!state.busy ||
                state.reading ||
                !receipt ||
                receipt.state === "sending" ||
                receipt.inspection?.state === "checking"
              }
            >
              只读核对目标安装包文件
            </Button>
          </form>
        </section>
      )}
      {locked && (
        <>
          <p>原操作可能仍在执行；结束编辑不撤销、不删除目标，也不会重发原请求。</p>
          <Button
            type="button"
            disabled={!!state.busy}
            onClick={() => {
              client.finishEditing();
              setPassword("");
              setInspectionPassword("");
            }}
          >
            结束此编辑（不撤销安装）
          </Button>
        </>
      )}
      <ConfirmationDisclosure>
        <ConfirmationSummary>安装记录（{state.intents.length}）</ConfirmationSummary>
        <Button type="button" disabled={!ready} onClick={() => void client.loadRecords()}>
          刷新只读安装索引
        </Button>
        <ul>
          {state.intents.map((intent) => (
            <li key={intent.requestId}>
              <ItemButton
                size="default"
                onClick={() => {
                  setInspectionPassword("");
                  client.select(intent.requestId);
                }}
              >
                <ItemContent>
                  <ItemTitle>
                    {intent.username}@{intent.hostname} · {intent.destination} · {intent.requestId}
                  </ItemTitle>
                </ItemContent>
              </ItemButton>
            </li>
          ))}
        </ul>
        {state.next && (
          <Button type="button" disabled={!ready} onClick={() => void client.loadRecords(true)}>
            更多安装记录
          </Button>
        )}
      </ConfirmationDisclosure>
    </section>
  );
}
