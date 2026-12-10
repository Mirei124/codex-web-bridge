import { randomId } from "../../random-id";
import { useState } from "react";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import { knownRejection, type DevicesClient } from "./client";
export function RemoteProfileForm({
  client,
  target,
  disabled,
  onDone,
  onLock,
}: {
  client: DevicesClient;
  target: RemoteTarget;
  disabled: boolean;
  onDone: () => void;
  onLock?: (value: boolean) => void;
}) {
  const [id] = useState(() => randomId());
  const [requestId, setRequestId] = useState(() => randomId());
  const [engine, setEngine] = useState<"codex" | "claude">("codex");
  const [name, setName] = useState(""),
    [model, setModel] = useState(""),
    [url, setUrl] = useState(""),
    [key, setKey] = useState(""),
    [effort, setEffort] = useState("");
  const [auth, setAuth] = useState<"api-key" | "none">("api-key");
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false),
    [error, setError] = useState<string>();
  return (
    <form
      className="device-form"
      aria-label="新建远端引擎配置"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || busy || unknown) return;
        setBusy(true);
        onLock?.(true);
        setError(undefined);
        void client
          .mutation(target, () =>
            client.bridge.createRemoteEngineConfiguration({
              ...target,
              requestId,
              configuration: {
                id,
                engine,
                name,
                model,
                baseUrl: url,
                ...(engine === "codex" && effort ? { reasoningEffort: effort } : {}),
                authentication: auth === "api-key" ? { kind: "api-key", key } : { kind: "none" },
              },
            }),
          )
          .then(
            () => {
              setKey("");
              onLock?.(false);
              onDone();
            },
            (failure) => {
              setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。"));
              if (!knownRejection(failure)) {
                setUnknown(true);
                onLock?.(true);
              } else {
                setRequestId(randomId());
                onLock?.(false);
              }
            },
          )
          .finally(() => setBusy(false));
      }}
    >
      <h2>新建远端引擎配置</h2>
      <p className="muted">只保存在此执行设备。密钥写入后不会读回。</p>
      <fieldset disabled={disabled || busy || unknown}>
        <legend>连接配置</legend>
        <div className="field">
          <Label htmlFor="remote-profile-engine">引擎</Label>
          <select
            id="remote-profile-engine"
            value={engine}
            onChange={(event) => {
              setEngine(event.target.value as typeof engine);
              setAuth("api-key");
            }}
          >
            <option value="codex">Codex</option>
            <option value="claude">Claude</option>
          </select>
        </div>
        <div className="field">
          <Label htmlFor="remote-profile-name">配置名称</Label>
          <Input
            id="remote-profile-name"
            required
            maxLength={200}
            value={name}
            onChange={(nextValue) => setName(nextValue)}
          />
        </div>
        <div className="field">
          <Label htmlFor="remote-profile-model">模型</Label>
          <Input id="remote-profile-model" required value={model} onChange={(nextValue) => setModel(nextValue)} />
        </div>
        <div className="field">
          <Label htmlFor="remote-profile-url">API 地址</Label>
          <Input
            id="remote-profile-url"
            type="url"
            required
            value={url}
            placeholder={engine === "codex" ? "https://api.openai.com/v1" : "https://api.anthropic.com"}
            onChange={(nextValue) => setUrl(nextValue)}
          />
        </div>
        {engine === "codex" && (
          <>
            <div className="field">
              <Label htmlFor="remote-profile-effort">推理档位</Label>
              <select id="remote-profile-effort" value={effort} onChange={(event) => setEffort(event.target.value)}>
                <option value="">引擎模型默认（未知模型需手动选择）</option>
                {["none", "minimal", "low", "medium", "high", "xhigh"].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <Label htmlFor="remote-profile-auth">认证</Label>
              <select
                id="remote-profile-auth"
                value={auth}
                onChange={(event) => setAuth(event.target.value as typeof auth)}
              >
                <option value="api-key">API Key</option>
                <option value="none">无认证</option>
              </select>
            </div>
          </>
        )}
        {auth === "api-key" && (
          <div className="field">
            <Label htmlFor="remote-profile-key">API Key</Label>
            <Input
              id="remote-profile-key"
              type="password"
              autoComplete="off"
              required
              value={key}
              onChange={(nextValue) => setKey(nextValue)}
            />
          </div>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {unknown && (
        <div role="alert">
          <p>保存结果未确认，请先重新连接并核对同一配置，不要重复创建。</p>
          <Button
            htmlType="button"
            theme="outline"
            type="tertiary"
            disabled={busy || disabled}
            onClick={() => {
              setBusy(true);
              void client
                .refresh(target)
                .then(
                  (ok) => {
                    if (ok) setReviewed(true);
                    if (
                      ok &&
                      client.getSnapshot().workspaces[target.hostId]?.profiles.some((value) => value.id === id)
                    ) {
                      setKey("");
                      onLock?.(false);
                      onDone();
                    } else if (ok) setError("已读取配置清单，未发现此配置。原操作仍未确认，请保留记录核对。");
                  },
                  (failure) => setError(errorMessage(failure, "设备操作未完成，请核对连接与记录。")),
                )
                .finally(() => setBusy(false));
            }}
          >
            只读核对配置
          </Button>
          {reviewed && (
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              onClick={() => {
                setKey("");
                onLock?.(false);
                onDone();
              }}
            >
              不再提交此草稿，保留未知记录
            </Button>
          )}
        </div>
      )}
      <div className="device-actions">
        <Button htmlType="button" theme="outline" type="tertiary" disabled={busy || unknown} onClick={onDone}>
          取消
        </Button>
        <Button htmlType="submit" disabled={disabled || busy || unknown}>
          {busy ? "正在保存…" : "创建远端配置"}
        </Button>
      </div>
    </form>
  );
}
