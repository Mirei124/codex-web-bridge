import { useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type {
  EngineConfigurationInput,
  EngineConfigurationSummary,
  EngineConfigurationUpdate,
  EngineImportPreview,
} from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { errorMessage } from "../client";

type Engine = "codex" | "claude";
const engineLabel = (engine: Engine) => (engine === "claude" ? "Claude" : "Codex");
interface Draft {
  engine: Engine;
  id: string;
  revision?: number;
  name: string;
  model: string;
  baseUrl: string;
  effort: string;
  auth: "keep" | "api-key" | "none";
  key: string;
}
const fresh = (engine: Engine = "codex"): Draft => ({
  engine,
  id: crypto.randomUUID(),
  name: "",
  model: "",
  baseUrl: "",
  effort: "",
  auth: "api-key",
  key: "",
});
const edit = (value: EngineConfigurationSummary): Draft => ({
  engine: value.engine,
  id: value.id,
  revision: value.revision,
  name: value.name,
  model: value.model,
  baseUrl: "",
  effort: value.reasoningEffort ?? "",
  auth: "keep",
  key: "",
});
const knownRejection = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "statusCode" in error &&
  typeof error.statusCode === "number" &&
  error.statusCode >= 400 &&
  error.statusCode < 500;
export function EngineConfigurations({
  bridge,
  active,
  ready,
  onChanged,
}: {
  bridge: DesktopBridge;
  active: boolean;
  ready: boolean;
  onChanged: () => void;
}) {
  const [profiles, setProfiles] = useState<EngineConfigurationSummary[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [draft, setDraft] = useState<Draft>(fresh);
  const [tab, setTab] = useState<"manual" | "import">("manual");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string>(),
    [notice, setNotice] = useState<string>();
  const [latest, setLatest] = useState<EngineConfigurationSummary>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uncertain, setUncertain] = useState<EngineConfigurationInput | EngineConfigurationUpdate>();
  const [importEngine, setImportEngine] = useState<Engine>("codex");
  const [importPaths, setImportPaths] = useState<Partial<Record<Engine, string>>>({});
  const configPath = importPaths[importEngine];
  const setConfigPath = (path: string) => setImportPaths((current) => ({ ...current, [importEngine]: path }));
  const [authPath, setAuthPath] = useState<string>();
  const [preview, setPreview] = useState<EngineImportPreview>();
  const [authImport, setAuthImport] = useState<{
    id: string;
    revision: number;
    path?: string;
    preview?: EngineImportPreview;
    unknown?: boolean;
  }>();
  const [importUnknown, setImportUnknown] = useState(false);
  const lifecycle = useRef(0),
    reads = useRef(0);
  useEffect(() => {
    const current = ++lifecycle.current;
    return () => {
      if (lifecycle.current === current) lifecycle.current++;
    };
  }, [bridge]);
  const refresh = async () => {
    const generation = lifecycle.current,
      read = ++reads.current;
    const values = await bridge.engineConfigurations();
    if (generation === lifecycle.current && read === reads.current) setProfiles(values);
    return values;
  };
  useEffect(() => {
    if (active && ready) void refresh().catch((failure) => setError(errorMessage(failure, "无法读取引擎配置")));
  }, [active, ready, bridge]);
  const change = (field: keyof Draft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setNotice(undefined);
  };
  const chooseEngine = (engine: Engine) => {
    if (engine === draft.engine) return;
    setDrafts((current) => ({ ...current, [draft.id]: draft }));
    setDraft(
      Object.values(drafts).find((value) => value.revision === undefined && value.engine === engine) ?? fresh(engine),
    );
    setError(undefined);
    setNotice(undefined);
  };
  const select = (value?: EngineConfigurationSummary) => {
    if (value?.id === draft.id || (!value && draft.revision === undefined)) return;
    setDrafts((current) => ({ ...current, [draft.id]: draft }));
    setDraft(
      value
        ? (drafts[value.id] ?? edit(value))
        : (Object.values(drafts).find((item) => item.revision === undefined) ?? fresh()),
    );
    setError(undefined);
    setNotice(undefined);
    setLatest(undefined);
    setConfirmDelete(false);
  };
  const operation = async (action: () => Promise<void>) => {
    const generation = lifecycle.current;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await action();
    } catch (failure) {
      if (generation === lifecycle.current) setError(errorMessage(failure, "操作未完成，请核对状态"));
    } finally {
      if (generation === lifecycle.current) setBusy(false);
    }
  };
  const save = async () => {
    const chatgpt = profiles.find((profile) => profile.id === draft.id)?.authentication === "chatgpt";
    const authentication =
      chatgpt || draft.auth === "keep"
        ? undefined
        : draft.auth === "none"
          ? { kind: "none" as const }
          : { kind: "api-key" as const, key: draft.key };
    const payload =
      uncertain ??
      (draft.revision === undefined
        ? {
            id: draft.id,
            engine: draft.engine,
            name: draft.name,
            model: draft.model,
            baseUrl: draft.baseUrl,
            ...(draft.engine === "codex" ? { reasoningEffort: draft.effort || undefined } : {}),
            authentication: authentication!,
          }
        : {
            id: draft.id,
            engine: draft.engine,
            expectedRevision: draft.revision,
            name: draft.name,
            model: draft.model,
            baseUrl: chatgpt ? undefined : draft.baseUrl || undefined,
            ...(draft.engine === "codex" ? { reasoningEffort: draft.effort || undefined } : {}),
            authentication,
          });
    await operation(async () => {
      try {
        const result =
          "expectedRevision" in payload
            ? await bridge.updateEngineConfiguration(payload)
            : await bridge.createEngineConfiguration(payload);
        setUncertain(undefined);
        setLatest(undefined);
        setDraft(edit(result));
        setDrafts((current) => {
          const next = { ...current };
          delete next[result.id];
          return next;
        });
        setNotice("已保存，下一轮执行使用新配置。");
        onChanged();
      } catch (failure) {
        if (!knownRejection(failure)) setUncertain(payload);
        else {
          setUncertain(undefined);
          if ("expectedRevision" in payload && (failure as { statusCode?: number }).statusCode === 409) {
            const values = await refresh();
            setLatest(values.find((value) => value.id === payload.id));
          }
        }
        throw failure;
      }
      await refresh();
    });
  };
  const current = profiles.find((value) => value.id === draft.id);
  const chatgpt = current?.authentication === "chatgpt";
  const locked = busy || !!uncertain || !!authImport?.unknown;
  return (
    <section className="engine-configurations" hidden={!active} aria-label="引擎配置">
      <header className="workspace-header">
        <div>
          <h1>引擎配置</h1>
          <p>当前执行设备的连接配置 · Codex 与 Claude</p>
        </div>
        <div className="form-actions">
          <Badge variant="outline">本机保存</Badge>
          <Button
            type="button"
            variant="outline"
            disabled={busy || !ready}
            onClick={() =>
              void operation(async () => {
                await refresh();
              })
            }
          >
            重新读取配置
          </Button>
        </div>
      </header>
      <div className="engine-settings-content">
        <p className="muted">配置由应用独立管理。模型与供应商的更改在下一轮执行生效，不影响正在运行的任务。</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        <div className="engine-settings-layout">
          <aside className="engine-profile-list" aria-label="已保存的引擎配置">
            <Button
              type="button"
              variant="outline"
              disabled={locked || importUnknown}
              onClick={() => {
                select();
                setTab("manual");
              }}
            >
              新建配置
            </Button>
            <Button type="button" variant="ghost" disabled={locked || importUnknown} onClick={() => setTab("import")}>
              从原生配置导入
            </Button>
            {profiles.length === 0 && <p className="muted">还没有连接配置。可以手动创建，或一次性导入。</p>}
            {profiles.map((value) => (
              <button
                type="button"
                key={value.id}
                className={`engine-profile ${tab === "manual" && draft.id === value.id ? "selected" : ""}`}
                disabled={locked || importUnknown}
                onClick={() => {
                  select(value);
                  setTab("manual");
                }}
              >
                <strong>{value.name}</strong>
                <span>{value.model}</span>
                <small>{value.endpointOrigin}</small>
                <small>
                  {engineLabel(value.engine)} ·{" "}
                  {value.authentication === "none"
                    ? "无认证"
                    : value.authentication === "chatgpt"
                      ? "ChatGPT 登录"
                      : "API Key"}
                  {value.engine === "codex" ? ` · ${value.reasoningEffort ?? "引擎模型默认"}` : ""}
                </small>
                {value.authentication === "chatgpt" && (
                  <small>
                    {value.needsReimport ? "登录失效或已到期，需重新导入" : "登录凭据已导入"}
                    {value.expiresAt ? ` · 到期 ${new Date(value.expiresAt).toLocaleString()}` : ""}
                  </small>
                )}
              </button>
            ))}
          </aside>
          {tab === "manual" ? (
            <form
              className="engine-profile-form"
              aria-label={draft.revision === undefined ? "新建引擎配置" : "编辑引擎配置"}
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <h2>{draft.revision === undefined ? "新建配置" : (current?.name ?? "编辑配置")}</h2>
              {(chatgpt || (authImport?.unknown && authImport.id === draft.id)) && (
                <section className="engine-conflict" aria-label="ChatGPT 登录管理">
                  <p>
                    ChatGPT 登录 ·{" "}
                    {!current
                      ? "原配置已变化，请核对已提交的登录更新"
                      : current.needsReimport
                        ? "登录失效或已到期，请重新导入"
                        : "登录凭据已导入"}
                    {current?.expiresAt ? ` · 到期 ${new Date(current.expiresAt).toLocaleString()}` : ""}
                  </p>
                  <p className="muted">
                    请先在原生 Codex 中运行 codex login 重新登录，再选择新的
                    auth.json。应用不会自动登录或刷新。后续新执行使用新凭据；待核对的执行请先在会话核对状态，不会自动重放。
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      locked || !ready || !!latest || !current || !chatgpt || draft.revision !== current.revision
                    }
                    onClick={() => {
                      if (!current) return;
                      setAuthImport({ id: current.id, revision: current.revision });
                      setError(undefined);
                      setNotice(undefined);
                    }}
                  >
                    重新导入登录文件
                  </Button>
                  {authImport?.id === draft.id && (
                    <div>
                      <Label htmlFor="chatgpt-auth-path">新的 auth.json</Label>
                      <Input id="chatgpt-auth-path" readOnly value={authImport.path ?? ""} />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy || !!authImport.unknown || !ready}
                        onClick={() =>
                          void operation(async () => {
                            const path = await bridge.chooseNativeEngineFile("auth");
                            if (!path) return;
                            const intent = { id: authImport.id, revision: authImport.revision, path };
                            setAuthImport(intent);
                            try {
                              const preview = await bridge.previewChatgptAuthImport({
                                id: intent.id,
                                expectedRevision: intent.revision,
                                authPath: path,
                              });
                              setAuthImport({ ...intent, preview });
                            } catch (failure) {
                              if ((failure as { statusCode?: number })?.statusCode === 409) {
                                const values = await refresh();
                                setAuthImport(undefined);
                                setLatest(values.find((value) => value.id === intent.id));
                              }
                              throw failure;
                            }
                          })
                        }
                      >
                        选择新的 auth.json 并预览
                      </Button>
                      {authImport.preview && (
                        <section aria-label="登录导入预览">
                          <h3>{authImport.preview.supported ? "可以更新登录" : "当前无法更新登录"}</h3>
                          <p>
                            认证：ChatGPT 登录 · 模型：{authImport.preview.model ?? "未识别"} · 接口：
                            {authImport.preview.endpointOrigin ?? "未识别"}
                          </p>
                          {authImport.preview.issues.length > 0 && (
                            <ul>
                              {authImport.preview.issues.map((issue, index) => (
                                <li key={index}>{issue}</li>
                              ))}
                            </ul>
                          )}
                          <ul>
                            {authImport.preview.exclusions.map((exclusion, index) => (
                              <li key={index}>{exclusion}</li>
                            ))}
                          </ul>
                          {authImport.unknown && (
                            <p role="status">登录更新结果尚未确认。仅核对同一个确认请求；不能改选文件或切换配置。</p>
                          )}
                          <Button
                            type="button"
                            disabled={busy || !ready || !authImport.preview.supported}
                            onClick={() =>
                              void operation(async () => {
                                const intent = authImport;
                                let result: EngineConfigurationSummary;
                                try {
                                  result = await bridge.confirmChatgptAuthImport({
                                    id: intent.id,
                                    previewId: intent.preview!.id,
                                  });
                                } catch (failure) {
                                  if (!knownRejection(failure)) setAuthImport({ ...intent, unknown: true });
                                  else if ((failure as { statusCode?: number }).statusCode === 409) {
                                    setAuthImport(undefined);
                                    const values = await refresh();
                                    setLatest(values.find((value) => value.id === intent.id));
                                  } else setAuthImport({ ...intent, preview: undefined, unknown: false });
                                  throw failure;
                                }
                                setAuthImport(undefined);
                                setDraft((value) =>
                                  value.id === result.id
                                    ? { ...value, revision: result.revision, auth: "keep", key: "", baseUrl: "" }
                                    : value,
                                );
                                setDrafts((existing) => {
                                  const next = { ...existing };
                                  delete next[result.id];
                                  return next;
                                });
                                setLatest(undefined);
                                setNotice(
                                  "已更新此配置的登录信息，后续新执行使用新凭据。待核对执行请先核对状态，不会自动重放。",
                                );
                                onChanged();
                                await refresh();
                              })
                            }
                          >
                            {authImport.unknown ? "核对登录更新结果" : "确认更新登录"}
                          </Button>
                        </section>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy || !!authImport.unknown}
                        onClick={() => setAuthImport(undefined)}
                      >
                        取消登录导入
                      </Button>
                    </div>
                  )}
                </section>
              )}
              {uncertain && (
                <p role="status">保存结果尚未确认。草稿已锁定，核对时仅重试同一个保存请求，不会新建另一份配置。</p>
              )}
              <fieldset disabled={locked || !ready}>
                <div className="field">
                  <Label htmlFor="profile-engine">配置引擎</Label>
                  <select
                    id="profile-engine"
                    value={draft.engine}
                    disabled={draft.revision !== undefined}
                    onChange={(event) => chooseEngine(event.target.value as Engine)}
                  >
                    <option value="codex">Codex</option>
                    <option value="claude">Claude</option>
                  </select>
                  <p className="muted">保存后引擎固定，Agent 只能选择相同引擎的配置。</p>
                </div>
                <div className="field">
                  <Label htmlFor="engine-name">配置名称</Label>
                  <Input
                    id="engine-name"
                    required
                    maxLength={120}
                    value={draft.name}
                    onChange={(event) => change("name", event.target.value)}
                  />
                </div>
                <div className="field">
                  <Label htmlFor="engine-model">模型</Label>
                  <Input
                    id="engine-model"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={draft.model}
                    onChange={(event) => change("model", event.target.value)}
                  />
                </div>
                <div className="field">
                  <Label htmlFor="engine-url">
                    {draft.engine === "claude" ? "Messages 服务地址" : "Responses 接口地址"}
                  </Label>
                  <Input
                    id="engine-url"
                    type="url"
                    required={draft.revision === undefined}
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={
                      draft.revision === undefined
                        ? draft.engine === "claude"
                          ? "https://api.anthropic.com"
                          : "https://api.openai.com/v1"
                        : "留空以保留原完整地址"
                    }
                    value={chatgpt ? "https://chatgpt.com/backend-api/codex" : draft.baseUrl}
                    readOnly={chatgpt}
                    onChange={(event) => change("baseUrl", event.target.value)}
                    aria-describedby="engine-url-hint"
                  />
                  <p id="engine-url-hint" className="muted">
                    {chatgpt
                      ? "ChatGPT登录固定使用官方Codex接口，不能改为其他地址。"
                      : current
                        ? `当前站点：${current.endpointOrigin}。留空保留完整接口路径。`
                        : "填写完整接口地址，不包含查询参数或用户凭据。"}
                  </p>
                </div>
                {draft.engine === "codex" && (
                  <div className="field">
                    <Label htmlFor="engine-effort">推理档位</Label>
                    <select
                      id="engine-effort"
                      value={draft.effort}
                      onChange={(event) => change("effort", event.target.value)}
                    >
                      <option value="">引擎模型默认</option>
                      {["none", "minimal", "low", "medium", "high", "xhigh"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <p className="muted">使用引擎返回的模型默认档位；模型不在目录中时，需要手动选择。</p>
                  </div>
                )}
                <div className="field">
                  <Label htmlFor="engine-auth">认证方式</Label>
                  <select
                    id="engine-auth"
                    disabled={chatgpt}
                    value={chatgpt ? "keep" : draft.auth}
                    onChange={(event) => change("auth", event.target.value)}
                  >
                    {draft.revision !== undefined && (
                      <option value="keep">{chatgpt ? "保留 ChatGPT 登录" : "保留现有认证"}</option>
                    )}
                    <option value="api-key">{draft.revision === undefined ? "API Key" : "替换 API Key"}</option>
                    {draft.engine === "codex" && <option value="none">无认证</option>}
                  </select>
                </div>
                {draft.engine === "claude" && (
                  <p className="muted">
                    Claude 使用 API Key 原生直连，工具环境可继承所选密钥。暂不支持 Bearer、OAuth 或无认证。
                  </p>
                )}
                {!chatgpt && draft.auth === "api-key" && (
                  <div className="field">
                    <Label htmlFor="engine-key">API Key</Label>
                    <Input
                      id="engine-key"
                      type="password"
                      required
                      autoComplete="new-password"
                      value={draft.key}
                      onChange={(event) => change("key", event.target.value)}
                    />
                    <p className="muted">密钥仅写入，不会从服务回传或在配置列表中显示。</p>
                  </div>
                )}
              </fieldset>
              {latest && (
                <div className="engine-conflict" role="status">
                  <p>
                    服务中已有版本 {latest.revision}：{latest.name} · {latest.model} · {latest.endpointOrigin}
                    。当前草稿未丢弃。
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setDraft((value) => ({ ...value, revision: latest.revision }));
                      setLatest(undefined);
                      setError(undefined);
                    }}
                  >
                    已比较，保留草稿
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setDraft(edit(latest));
                      setLatest(undefined);
                      setError(undefined);
                    }}
                  >
                    放弃草稿，读取最新配置
                  </Button>
                </div>
              )}
              <div className="form-actions">
                <Button type="submit" disabled={busy || !!authImport?.unknown || !ready || !!latest}>
                  {busy ? "正在保存…" : uncertain ? "核对保存结果" : "保存配置"}
                </Button>
                {draft.revision !== undefined && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={locked || !ready || !!latest}
                    onClick={() => setConfirmDelete(!confirmDelete)}
                  >
                    删除配置
                  </Button>
                )}
              </div>
              {confirmDelete && (
                <div className="engine-conflict">
                  <p>确认删除这份连接配置？已绑定 Agent 或有未结束执行时，服务会拒绝删除。</p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void operation(async () => {
                        await bridge.deleteEngineConfiguration({ id: draft.id, engine: draft.engine });
                        setDraft(fresh());
                        setConfirmDelete(false);
                        setNotice("配置已删除。");
                        onChanged();
                        await refresh();
                      })
                    }
                  >
                    确认删除
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)}>
                    保留配置
                  </Button>
                </div>
              )}
            </form>
          ) : (
            <div className="engine-profile-form">
              <h2>一次性导入</h2>
              <p className="muted">
                只读选择的原生文件，预览后确认导入。之后不再跟踪或覆盖原生配置。Codex可导入API
                Key或auth.json中的ChatGPT登录；登录失效后需在原生Codex重新登录，再显式导入。Claude 只读导入
                settings.json 中明确的模型、服务地址与 API Key，不读取登录认证文件。
              </p>
              <div className="field">
                <Label htmlFor="import-engine">导入引擎</Label>
                <select
                  id="import-engine"
                  value={importEngine}
                  disabled={busy || importUnknown}
                  onChange={(event) => {
                    setImportEngine(event.target.value as Engine);
                    setPreview(undefined);
                    setError(undefined);
                  }}
                >
                  <option value="codex">Codex</option>
                  <option value="claude">Claude</option>
                </select>
              </div>
              <div className="field">
                <Label htmlFor="native-config-path">
                  {importEngine === "claude" ? "Claude settings.json" : "Codex config.toml"}
                </Label>
                <Input id="native-config-path" readOnly value={configPath ?? ""} />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || importUnknown || !ready}
                  onClick={() =>
                    void operation(async () => {
                      const path = await bridge.chooseNativeEngineFile(
                        importEngine === "claude" ? "claude-config" : "config",
                      );
                      if (path) {
                        setConfigPath(path);
                        setPreview(undefined);
                      }
                    })
                  }
                >
                  选择配置文件
                </Button>
              </div>
              {importEngine === "codex" && (
                <div className="field">
                  <Label htmlFor="native-auth-path">auth.json（可选）</Label>
                  <Input id="native-auth-path" readOnly value={authPath ?? ""} />
                  <div className="form-actions">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || importUnknown || !ready}
                      onClick={() =>
                        void operation(async () => {
                          const path = await bridge.chooseNativeEngineFile("auth");
                          if (path) {
                            setAuthPath(path);
                            setPreview(undefined);
                          }
                        })
                      }
                    >
                      选择认证文件
                    </Button>
                    {authPath && (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy || importUnknown}
                        onClick={() => {
                          setAuthPath(undefined);
                          setPreview(undefined);
                        }}
                      >
                        不使用认证文件
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={!configPath || busy || importUnknown || !ready}
                onClick={() =>
                  void operation(async () => {
                    setPreview(
                      importEngine === "claude"
                        ? await bridge.previewClaudeImport({ configPath: configPath! })
                        : await bridge.previewCodexImport({ configPath: configPath!, authPath }),
                    );
                  })
                }
              >
                预览导入
              </Button>
              {preview && (
                <section className="engine-import-preview" aria-label="导入预览">
                  <h3>{preview.supported ? "可以导入" : "当前无法导入"}</h3>
                  <dl>
                    <dt>模型</dt>
                    <dd>{preview.model ?? "未识别"}</dd>
                    <dt>接口站点</dt>
                    <dd>{preview.endpointOrigin ?? "未识别"}</dd>
                    <dt>认证</dt>
                    <dd>
                      {
                        {
                          "api-key": "API Key",
                          chatgpt: "ChatGPT 登录",
                          none: "无认证",
                          missing: "缺少凭据",
                          unsupported: "暂不支持",
                        }[preview.authentication]
                      }
                    </dd>
                  </dl>
                  {preview.issues.length > 0 && (
                    <ul>
                      {preview.issues.map((value, index) => (
                        <li key={index}>{value}</li>
                      ))}
                    </ul>
                  )}
                  {preview.exclusions.length > 0 && (
                    <>
                      <h4>不会导入的设置</h4>
                      <ul>
                        {preview.exclusions.map((value, index) => (
                          <li key={index}>{value}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {importUnknown && <p role="status">导入结果未确认，重试会核对同一个导入，不会重复创建。</p>}
                  <Button
                    type="button"
                    disabled={!preview.supported || busy || !ready}
                    onClick={() =>
                      void operation(async () => {
                        try {
                          const value =
                            importEngine === "claude"
                              ? await bridge.confirmClaudeImport(preview.id)
                              : await bridge.confirmCodexImport(preview.id);
                          setImportUnknown(false);
                          setPreview(undefined);
                          setDrafts((current) => ({ ...current, [draft.id]: draft }));
                          setDraft(edit(value));
                          setTab("manual");
                          setNotice("已导入为应用独立配置。请在 Agent 配置中显式选择。");
                          onChanged();
                        } catch (failure) {
                          setImportUnknown(!knownRejection(failure));
                          throw failure;
                        }
                        await refresh();
                      })
                    }
                  >
                    {busy ? "正在导入…" : importUnknown ? "核对导入结果" : "确认导入"}
                  </Button>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
