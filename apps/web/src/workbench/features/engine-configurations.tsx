import { useWorkbenchClients } from "../clients-context";
import { useEffect, useMemo, useSyncExternalStore, useId } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { errorMessage } from "../client";

import {
  EngineConfigurationsClient,
  type EngineConfigurationsBridge,
  type Engine,
  edit,
} from "./engine-configurations/client";
const engineLabel = (engine: Engine) => (engine === "claude" ? "Claude" : "Codex");
export function EngineConfigurations({
  bridge: providedBridge,
  client: providedClient,
  active,
  ready,
  onChanged,
  deviceLabel,
  headingLevel = 1,
  nativeDefaults,
  authorizeSource,
}: {
  nativeDefaults?: import("@cwb/runtime-core").NativeConfigurationDefaults;
  authorizeSource?: DesktopBridge["selectPrimarySource"];
  deviceLabel?: string;
  headingLevel?: 1 | 2;
  bridge?: EngineConfigurationsBridge;
  client?: EngineConfigurationsClient;
  active: boolean;
  ready: boolean;
  onChanged: () => void;
}) {
  const client = useMemo(
    () => providedClient ?? new EngineConfigurationsClient(providedBridge!),
    [providedClient, providedBridge],
  );
  client.onChanged = onChanged;
  const prefix = useId(),
    Heading = headingLevel === 1 ? "h1" : "h2",
    Subheading = headingLevel === 1 ? "h2" : "h3",
    PreviewHeading = headingLevel === 1 ? "h3" : "h4",
    ExclusionsHeading = headingLevel === 1 ? "h4" : "h5";
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const {
    profiles,
    draft,
    tab,
    busy,
    error,
    notice,
    latest,
    confirmDelete,
    uncertain,
    importEngine,
    importPaths,
    authPath,
    preview,
    authImport,
    importUnknown,
    unknownDelete,
    unknownChecked,
  } = state;
  const bridge = client.bridge;
  const setter =
    <K extends keyof typeof state>(key: K) =>
    (value: (typeof state)[K] | ((current: (typeof state)[K]) => (typeof state)[K])) =>
      client.patch(key, value);
  const setDraft = setter("draft"),
    setTab = setter("tab"),
    setError = setter("error"),
    setNotice = setter("notice"),
    setLatest = setter("latest"),
    setConfirmDelete = setter("confirmDelete"),
    setImportEngine = setter("importEngine"),
    setImportPaths = setter("importPaths"),
    setAuthPath = setter("authPath"),
    setPreview = setter("preview"),
    setAuthImport = setter("authImport");
  const configPath = importPaths[importEngine];
  const setConfigPath = (path: string) => setImportPaths((current) => ({ ...current, [importEngine]: path }));
  const refresh = () => client.refresh(),
    operation = (action: () => Promise<void>) => client.operation(action);
  const change = (field: keyof typeof draft, value: string) => client.change(field, value),
    select = (profile?: EngineConfigurationSummary) => client.select(profile),
    chooseEngine = (engine: Engine) => client.chooseEngine(engine);
  const save = () => (uncertain ? client.checkUnknown() : client.save());
  useEffect(() => {
    if (active && ready) void refresh().catch((failure) => setError(errorMessage(failure, "无法读取引擎配置")));
  }, [active, ready, client]);
  if (!active) return null;
  const current = profiles.find((value) => value.id === draft.id);
  const chatgpt = current?.authentication === "chatgpt";
  const locked = busy || client.locked();
  return (
    <section className="engine-configurations" hidden={!active} aria-label="引擎配置">
      <header className="workspace-header">
        <div>
          <Heading>{deviceLabel ? `${deviceLabel}的引擎配置` : "引擎配置"}</Heading>
          <p>当前执行设备的连接配置 · Codex 与 Claude</p>
        </div>
        <div className="form-actions">
          <Badge variant="outline">{deviceLabel ? "执行设备保存" : "本机保存"}</Badge>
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
              <Subheading>{draft.revision === undefined ? "新建配置" : (current?.name ?? "编辑配置")}</Subheading>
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
                    请先在{deviceLabel ? "此执行设备的" : ""}原生 Codex 中运行 codex login 重新登录，再选择新的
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
                      <Label htmlFor={`${prefix}-chatgpt-auth-path`}>新的 auth.json</Label>
                      <Input id={`${prefix}-chatgpt-auth-path`} readOnly value={authImport.path ?? ""} />
                      {nativeDefaults && authorizeSource && (
                        <div>
                          <p className="muted">
                            建议认证路径：<code>{nativeDefaults.codexAuth}</code>
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={locked || !ready}
                            onClick={() =>
                              void operation(async () => {
                                const selected = await authorizeSource({
                                  purpose: "codex-auth",
                                  path: nativeDefaults.codexAuth,
                                });
                                setAuthImport({ ...authImport, path: selected.path, preview: undefined });
                              })
                            }
                          >
                            授权使用建议认证文件
                          </Button>
                        </div>
                      )}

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
                          <PreviewHeading>
                            {authImport.unknown
                              ? "原确认待核对"
                              : authImport.preview.supported
                                ? "可以更新登录"
                                : "当前无法更新登录"}
                          </PreviewHeading>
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
                            <>
                              <p role="status">登录更新结果尚未确认。仅通过只读回执核对；不能改选文件或切换配置。</p>
                              <Button
                                type="button"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => client.abandonConfirmation()}
                              >
                                放弃此编辑（不撤销原提交）
                              </Button>
                            </>
                          )}
                          <Button
                            type="button"
                            disabled={busy || !ready || !authImport.preview.supported}
                            onClick={() => void client.confirmImport(true)}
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
              {uncertain && <p role="status">保存结果尚未确认。草稿已锁定；只读核对后人工结束编辑，不会重发保存。</p>}
              {(uncertain || unknownDelete) && (
                <div className="engine-conflict">
                  <p role="status">
                    {unknownDelete
                      ? "删除结果尚未确认。只读核对不会重新删除。"
                      : "私密值不能从公开摘要确认是否保存。请人工核对当前条目。"}
                  </p>
                  {unknownDelete && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || !ready}
                      onClick={() => void client.checkUnknown()}
                    >
                      只读核对删除结果
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || !unknownChecked}
                    onClick={() => client.finishUnknown()}
                  >
                    结束本次未确认编辑
                  </Button>
                </div>
              )}
              <fieldset disabled={client.locked() || (!ready && !busy)}>
                <div className="field">
                  <Label htmlFor={`${prefix}-profile-engine`}>配置引擎</Label>
                  <select
                    id={`${prefix}-profile-engine`}
                    value={draft.engine}
                    disabled={busy || draft.revision !== undefined}
                    onChange={(event) => chooseEngine(event.target.value as Engine)}
                  >
                    <option value="codex">Codex</option>
                    <option value="claude">Claude</option>
                  </select>
                  <p className="muted">保存后引擎固定，Agent 只能选择相同引擎的配置。</p>
                </div>
                <div className="field">
                  <Label htmlFor={`${prefix}-engine-name`}>配置名称</Label>
                  <Input
                    id={`${prefix}-engine-name`}
                    required
                    maxLength={120}
                    value={draft.name}
                    onChange={(event) => change("name", event.target.value)}
                  />
                </div>
                <div className="field">
                  <Label htmlFor={`${prefix}-engine-model`}>模型</Label>
                  <Input
                    id={`${prefix}-engine-model`}
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={draft.model}
                    onChange={(event) => change("model", event.target.value)}
                  />
                </div>
                <div className="field">
                  <Label htmlFor={`${prefix}-engine-url`}>
                    {draft.engine === "claude" ? "Messages 服务地址" : "Responses 接口地址"}
                  </Label>
                  <Input
                    id={`${prefix}-engine-url`}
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
                    aria-describedby={`${prefix}-engine-url-hint`}
                  />
                  <p id={`${prefix}-engine-url-hint`} className="muted">
                    {chatgpt
                      ? "ChatGPT登录固定使用官方Codex接口，不能改为其他地址。"
                      : current
                        ? `当前站点：${current.endpointOrigin}。留空保留完整接口路径。`
                        : "填写完整接口地址，不包含查询参数或用户凭据。"}
                  </p>
                </div>
                {draft.engine === "codex" && (
                  <div className="field">
                    <Label htmlFor={`${prefix}-engine-effort`}>推理档位</Label>
                    <select
                      id={`${prefix}-engine-effort`}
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
                  <Label htmlFor={`${prefix}-engine-auth`}>认证方式</Label>
                  <select
                    id={`${prefix}-engine-auth`}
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
                    <Label htmlFor={`${prefix}-engine-key`}>API Key</Label>
                    <Input
                      id={`${prefix}-engine-key`}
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
                <Button
                  type="submit"
                  disabled={busy || !!authImport?.unknown || !ready || (!uncertain && !!latest) || !!unknownDelete}
                >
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
                  <Button type="button" variant="outline" disabled={busy} onClick={() => void client.remove()}>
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
              <Subheading>一次性导入</Subheading>
              <p className="muted">
                只读选择的原生文件，预览后确认导入。之后不再跟踪或覆盖原生配置。Codex可导入API
                Key或auth.json中的ChatGPT登录；登录失效后需在原生Codex重新登录，再显式导入。Claude 只读导入
                settings.json 中明确的模型、服务地址与 API Key，不读取登录认证文件。
              </p>
              <div className="field">
                <Label htmlFor={`${prefix}-import-engine`}>导入引擎</Label>
                <select
                  id={`${prefix}-import-engine`}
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
                <Label htmlFor={`${prefix}-native-config-path`}>
                  {importEngine === "claude" ? "Claude settings.json" : "Codex config.toml"}
                </Label>
                <Input id={`${prefix}-native-config-path`} readOnly value={configPath ?? ""} />
                {nativeDefaults && authorizeSource && (
                  <div>
                    <p className="muted">
                      建议路径（执行用户）：
                      <code>
                        {importEngine === "claude" ? nativeDefaults.claudeConfig : nativeDefaults.codexConfig}
                      </code>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || importUnknown || !ready}
                      onClick={() =>
                        void operation(async () => {
                          const selected = await authorizeSource({
                            purpose: importEngine === "claude" ? "claude-config" : "codex-config",
                            path: importEngine === "claude" ? nativeDefaults.claudeConfig : nativeDefaults.codexConfig,
                          });
                          setConfigPath(selected.path);
                          setPreview(undefined);
                        })
                      }
                    >
                      授权使用建议配置文件
                    </Button>
                  </div>
                )}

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
                  <Label htmlFor={`${prefix}-native-auth-path`}>auth.json（可选）</Label>
                  <Input id={`${prefix}-native-auth-path`} readOnly value={authPath ?? ""} />
                  {nativeDefaults && authorizeSource && (
                    <div>
                      <p className="muted">
                        建议认证路径：<code>{nativeDefaults.codexAuth}</code>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy || importUnknown || !ready}
                        onClick={() =>
                          void operation(async () => {
                            const selected = await authorizeSource({
                              purpose: "codex-auth",
                              path: nativeDefaults.codexAuth,
                            });
                            setAuthPath(selected.path);
                            setPreview(undefined);
                          })
                        }
                      >
                        授权使用建议认证文件
                      </Button>
                    </div>
                  )}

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
                  <PreviewHeading>
                    {importUnknown ? "原确认待核对" : preview.supported ? "可以导入" : "当前无法导入"}
                  </PreviewHeading>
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
                      <ExclusionsHeading>不会导入的设置</ExclusionsHeading>
                      <ul>
                        {preview.exclusions.map((value, index) => (
                          <li key={index}>{value}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {importUnknown && (
                    <>
                      <p role="status">导入结果未确认，仅通过只读回执核对，不会重复提交确认。</p>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => client.abandonConfirmation()}
                      >
                        放弃此编辑（不撤销原提交）
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    disabled={!preview.supported || busy || !ready}
                    onClick={() => void client.confirmImport()}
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

/** Production entry; the underlying view remains independently testable. */
export function ConnectedEngineConfigurations(
  props: Omit<import("react").ComponentProps<typeof EngineConfigurations>, "client">,
) {
  const { engineConfigurationsClient } = useWorkbenchClients();
  return <EngineConfigurations {...props} client={engineConfigurationsClient} />;
}
