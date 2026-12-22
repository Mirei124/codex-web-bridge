import { FormError, ListStatus } from "../components/ui/status";
import { FieldDescription } from "../components/ui/field-description";
import { NativeSelect } from "../components/ui/native-select";
import { Field } from "../components/ui/field";
import { colorClasses } from "../components/ui/color-classes";
import { BackButton, type BackAction } from "../components/ui/back-button";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { IconButton } from "../components/ui/icon-button";
import { RefreshCw } from "lucide-react";
import "./engine-configurations/styles.css";
import { useEffect, useId, useState } from "react";
import { useWorkbenchClients } from "../clients-context";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";

import { useEngineConfigurationsModel } from "./engine-configurations-model";
import { edit, type Engine } from "./engine-configurations/client";
import { EngineModelVerification } from "./engine-configurations/diagnostics";
const engineLabel = (engine: Engine) => (engine === "claude" ? "Claude" : "Codex");

export function EngineConfigurations({
  back,
  ...props
}: Parameters<typeof useEngineConfigurationsModel>[0] & { back?: BackAction }) {
  return <EngineConfigurationsView model={useEngineConfigurationsModel(props)} back={back} />;
}

function EngineConfigurationsView({
  model,
  back,
}: {
  model: ReturnType<typeof useEngineConfigurationsModel>;
  back?: BackAction;
}) {
  const {
    active,
    ready,
    deviceLabel,
    nativeDefaults,
    authorizeSource,
    client,
    prefix,
    Heading,
    Subheading,
    PreviewHeading,
    ExclusionsHeading,
    profiles,
    profileRead,
    profileReadError,
    copyAgentId,
    draft,
    tab,
    busy,
    error,
    notice,
    latest,
    confirmDelete,
    uncertain,
    importEngine,
    authPath,
    preview,
    previewSource,
    authImport,
    importUnknown,
    unknownDelete,
    unknownChecked,
    bridge,
    setDraft,
    setTab,
    setError,
    setNotice,
    setLatest,
    setConfirmDelete,
    setImportEngine,
    setAuthPath,
    setPreview,
    cancelNativePreview,
    setAuthImport,
    configPath,
    setConfigPath,
    refresh,
    operation,
    change,
    select,
    chooseEngine,
    save,
    current,
    chatgpt,
    locked,
    originInstanceId,
  } = model;
  const [detailId, setDetailId] = useState<string | null>();
  const [newParentId, setNewParentId] = useState<string>();
  const [importParentLabel, setImportParentLabel] = useState<string>();
  useEffect(() => {
    if (!active) {
      setImportParentLabel(undefined);
      setNewParentId(undefined);
    }
  }, [active]);
  const unusedDraft =
    draft.revision === undefined &&
    !draft.name &&
    !draft.model &&
    !draft.baseUrl &&
    !draft.effort &&
    !draft.key &&
    draft.auth === "api-key";
  const summary =
    tab === "manual" && !locked && !importUnknown && !copyAgentId
      ? detailId === undefined
        ? unusedDraft
          ? profiles[0]
          : undefined
        : current?.id === detailId
          ? current
          : undefined
      : undefined;
  const editSummary = (profile: (typeof profiles)[number]) => {
    select(profile);
    setDetailId(null);
  };
  const lockedBack = locked || importUnknown || !!authImport;
  const newParent = profiles.find((profile) => profile.id === newParentId);
  const showDetail = (profile: (typeof profiles)[number]) => {
    select(profile);
    setDetailId(profile.id);
    setNewParentId(undefined);
    setTab("manual");
  };
  // A child form returns to its direct parent inside engine settings; only the outer view returns to the source page.
  const pageBack: BackAction | undefined =
    tab === "import" && importParentLabel
      ? {
          label: importParentLabel,
          disabled: lockedBack,
          onBack: () => {
            cancelNativePreview();
            setTab("manual");
          },
        }
      : tab === "manual" && !summary && current && draft.revision !== undefined
        ? { label: "返回详情", disabled: lockedBack, onBack: () => showDetail(current) }
        : tab === "manual" && !summary && draft.revision === undefined && newParent
          ? { label: "返回详情", disabled: lockedBack, onBack: () => showDetail(newParent) }
          : back && { ...back, disabled: back.disabled || lockedBack };
  const importSource = previewSource?.previewId === preview?.id ? previewSource : undefined;
  const boundAgents = draft.revision === undefined ? undefined : current?.boundAgents;
  const copyTarget = boundAgents?.find((agent) => agent.id === copyAgentId);
  const previewTriggerId = useId();
  const previewLogin = async (path: string) => {
    if (!authImport || authImport.unknown) return;
    const intent = { id: authImport.id, revision: authImport.revision, path };
    setAuthImport(intent);
    const generation = client.sourceGeneration;
    client.assertSourceGeneration(generation);
    const selected = await authorizeSource?.({ purpose: "codex-auth", path });
    client.assertSourceGeneration(generation);
    intent.path = selected?.path ?? path;
    setAuthImport(intent);
    try {
      const preview = await bridge.previewChatgptAuthImport({
        id: intent.id,
        expectedRevision: intent.revision,
        authPath: intent.path,
      });
      client.assertSourceGeneration(generation);
      setAuthImport({ ...intent, preview });
    } catch (failure) {
      client.assertSourceGeneration(generation);
      if ((failure as { statusCode?: number })?.statusCode === 409) {
        const values = await refresh();
        client.assertSourceGeneration(generation);
        setAuthImport(undefined);
        setLatest(values.find((value) => value.id === intent.id));
      }
      throw failure;
    }
  };
  if (!active) return null;
  return (
    <section className="engine-configurations @container/management" hidden={!active} aria-label="引擎配置">
      <ManagementLayout className="engine-settings-layout">
        <ManagementNavigation className="engine-profile-list" aria-label="已保存的引擎配置">
          <PanelHeader
            actions={
              <IconButton
                icon={<RefreshCw />}
                label="重新读取配置"
                disabled={busy || !ready}
                onClick={() =>
                  void operation(async () => {
                    await refresh();
                  })
                }
              />
            }
          >
            <Heading>{deviceLabel ? `${deviceLabel}的引擎配置` : "引擎配置"}</Heading>
          </PanelHeader>

          {profiles.length === 0 && (
            <ListStatus
              loading={profileRead === "loading"}
              failed={profileRead === "failed"}
              loaded={profileRead === "ready"}
              ready={ready}
              empty="还没有连接配置。可以手动创建，或一次性导入。"
            />
          )}
          {(["codex", "claude"] as const).map((engine) => {
            const group = profiles.filter((profile) => profile.engine === engine);
            return (
              <section className="engine-profile-group" key={engine} aria-label={`${engineLabel(engine)} 配置`}>
                <h3>{engineLabel(engine)}</h3>
                {!group.length && profiles.length > 0 && (
                  <ListStatus
                    loading={profileRead === "loading"}
                    failed={profileRead === "failed"}
                    loaded={profileRead === "ready"}
                    ready={ready}
                    empty="暂无配置"
                  />
                )}
                {group.map((value) => (
                  <button
                    type="button"
                    key={value.id}
                    className={`engine-profile ${colorClasses.hoverSelected} ${tab === "manual" && (summary?.id ?? draft.id) === value.id ? "selected" : ""}`}
                    disabled={locked || importUnknown}
                    onClick={() => {
                      showDetail(value);
                    }}
                  >
                    <strong>{value.name}</strong>
                    <span>{value.model}</span>
                    <small>
                      {engineLabel(value.engine)} ·{" "}
                      {value.authentication === "none"
                        ? "无认证"
                        : value.authentication === "chatgpt"
                          ? "ChatGPT 登录"
                          : value.authentication === "bearer"
                            ? "静态 Bearer"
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
              </section>
            );
          })}
        </ManagementNavigation>
        <ManagementContent className="engine-settings-content">
          <div className="engine-settings-actions form-actions">
            {pageBack && <BackButton {...pageBack} />}
            <Button
              type="button"
              variant="outline"

              disabled={locked || importUnknown}
              onClick={() => {
                setNewParentId(summary?.id ?? current?.id ?? newParentId);
                setDetailId(null);
                select();
                setTab("manual");
              }}
            >
              新建配置
            </Button>
            <Button
              type="button"
              variant="ghost"

              disabled={locked || importUnknown}
              onClick={() => {
                if (tab !== "import") setImportParentLabel(summary ? "返回详情" : "返回配置表单");
                setTab("import");
              }}
            >
              从原生配置导入
            </Button>
          </div>
          {originInstanceId && (
            <p role="status">原未确认操作所属实例：{originInstanceId}。仅核对原记录，不会在当前实例重发。</p>
          )}
          {profileReadError && profileReadError !== error && <FormError>{profileReadError}</FormError>}
          {error && <FormError>{error}</FormError>}
          {notice && <p role="status">{notice}</p>}
          {summary ? (
            <section className="engine-profile-form" aria-label="引擎配置详情">
              <div className="engine-profile-summary-header">
                <Subheading>{summary.name}</Subheading>
                <div className="form-actions">
                  <Button type="button" variant="outline" disabled={!ready} onClick={() => editSummary(summary)}>
                    编辑配置
                  </Button>
                  {summary.authentication === "chatgpt" && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={!ready}
                      onClick={() => {
                        editSummary(summary);
                        setAuthImport({
                          id: summary.id,
                          revision: summary.revision,
                          path: nativeDefaults?.codexAuth,
                        });
                      }}
                    >
                      重新导入登录文件
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!ready || !summary.boundAgents || !!summary.boundAgents.length}
                    onClick={() => {
                      editSummary(summary);
                      setConfirmDelete(true);
                    }}
                  >
                    删除配置
                  </Button>
                </div>
              </div>
              <dl className="engine-profile-summary">
                <dt>引擎</dt>
                <dd>{engineLabel(summary.engine)}</dd>
                <dt>模型</dt>
                <dd>{summary.model}</dd>
                <dt>推理等级</dt>
                <dd>{summary.engine === "claude" ? "不适用" : (summary.reasoningEffort ?? "引擎默认")}</dd>
                {summary.engine === "codex" && !summary.reasoningEffort && (
                  <dd className="muted">
                    使用模型目录中的默认档位。自定义模型未出现在目录中时，请编辑配置并明确选择档位。
                  </dd>
                )}
                <dt>服务地址</dt>
                <dd>{summary.authentication === "chatgpt" ? "ChatGPT 官方服务" : summary.endpointOrigin}</dd>
                <dt>认证</dt>
                <dd>
                  {
                    {
                      "api-key": "API Key · 已设置",
                      bearer: "静态 Bearer · 已设置",
                      none: "无认证",
                      chatgpt: summary.needsReimport ? "ChatGPT 登录已过期" : "ChatGPT 登录",
                    }[summary.authentication]
                  }
                </dd>
                <dt>使用此配置的 Agent</dt>
                <dd>
                  {summary.boundAgents
                    ? summary.boundAgents.map((agent) => agent.name ?? agent.id).join("、") || "暂无"
                    : "尚未读取"}
                </dd>
              </dl>
              <EngineModelVerification
                key={client.modelRequestKey(summary.id)}
                bridge={bridge}
                ready={ready}
                profile={summary}
                client={client}
              />
            </section>
          ) : tab === "manual" ? (
            <form
              className="engine-profile-form"
              aria-label={draft.revision === undefined ? "新建引擎配置" : "编辑引擎配置"}
              onSubmit={(event) => {
                event.preventDefault();
                if (!uncertain && draft.revision !== undefined && !boundAgents) return;
                if (((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "copy") {
                  if (copyTarget) void save(copyTarget.id);
                } else
                  void save(
                    undefined,
                    boundAgents?.map((agent) => agent.id),
                  );
              }}
            >
              <div className="engine-profile-summary-header">
                <Subheading>{draft.revision === undefined ? "新建配置" : (current?.name ?? "编辑配置")}</Subheading>
              </div>
              {current && (
                <EngineModelVerification
                  key={client.modelRequestKey(current.id)}
                  bridge={bridge}
                  ready={ready && !locked}
                  profile={current}
                  client={client}
                />
              )}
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
                      setAuthImport({ id: current.id, revision: current.revision, path: nativeDefaults?.codexAuth });
                      setError(undefined);
                      setNotice(undefined);
                    }}
                  >
                    重新导入登录文件
                  </Button>
                  {authImport?.id === draft.id && (
                    <div>
                      <Label htmlFor={`${prefix}-chatgpt-auth-path`}>新的 auth.json</Label>
                      <Input
                        id={`${prefix}-chatgpt-auth-path`}
                        value={authImport.path ?? ""}
                        placeholder={nativeDefaults?.codexAuth}
                        disabled={locked || !ready}
                        onChange={(event) =>
                          setAuthImport({ ...authImport, path: event.target.value, preview: undefined })
                        }
                      />
                      <Button
                        disabled={locked || !ready || !authImport.path}
                        onClick={() => void operation(() => previewLogin(authImport.path!))}
                      >
                        预览登录导入
                      </Button>

                      <Button
                        type="button"
                        variant="outline"

                        disabled={busy || !!authImport.unknown || !ready}
                        onClick={() =>
                          void operation(async () => {
                            const path = await bridge.chooseNativeEngineFile("auth");
                            if (!path) return;
                            await previewLogin(path);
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
                <Field>
                  <Label htmlFor={`${prefix}-profile-engine`}>配置引擎</Label>
                  <NativeSelect
                    id={`${prefix}-profile-engine`}
                    aria-describedby={`${prefix}-profile-engine-hint`}
                    value={draft.engine}
                    disabled={busy || draft.revision !== undefined}
                    onChange={(event) => chooseEngine(event.target.value as Engine)}
                  >
                    <option value="codex">Codex</option>
                    <option value="claude">Claude</option>
                  </NativeSelect>
                  <FieldDescription id={`${prefix}-profile-engine-hint`}>
                    保存后引擎固定，Agent 只能选择相同引擎的配置。
                  </FieldDescription>
                </Field>
                <Field>
                  <Label htmlFor={`${prefix}-engine-name`}>配置名称</Label>
                  <Input
                    id={`${prefix}-engine-name`}
                    required
                    maxLength={120}
                    value={draft.name}
                    onChange={(event) => change("name", event.target.value)}
                  />
                </Field>
                <Field>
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
                </Field>
                <Field>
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
                  <FieldDescription id={`${prefix}-engine-url-hint`}>
                    {chatgpt
                      ? "ChatGPT登录固定使用官方Codex接口，不能改为其他地址。"
                      : current
                        ? `当前站点：${current.endpointOrigin}。留空保留完整接口路径。`
                        : "填写完整接口地址，不包含查询参数或用户凭据。"}
                  </FieldDescription>
                </Field>
                {draft.engine === "codex" && (
                  <Field>
                    <Label htmlFor={`${prefix}-engine-effort`}>推理档位</Label>
                    <NativeSelect
                      id={`${prefix}-engine-effort`}
                      aria-describedby={`${prefix}-engine-effort-hint`}
                      value={draft.effort}
                      onChange={(event) => change("effort", event.target.value)}
                    >
                      <option value="">引擎模型默认</option>
                      {["none", "minimal", "low", "medium", "high", "xhigh"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </NativeSelect>
                    <FieldDescription id={`${prefix}-engine-effort-hint`}>
                      使用模型目录中的默认档位。若提供方未在目录中公布此模型，请明确选择该提供方支持的档位。已有待处理消息可在原会话调整档位后继续执行。
                    </FieldDescription>
                  </Field>
                )}
                <Field>
                  <Label htmlFor={`${prefix}-engine-auth`}>认证方式</Label>
                  <NativeSelect
                    id={`${prefix}-engine-auth`}
                    disabled={chatgpt}
                    value={chatgpt ? "keep" : draft.auth}
                    onChange={(event) => change("auth", event.target.value)}
                  >
                    {draft.revision !== undefined && (
                      <option value="keep">{chatgpt ? "保留 ChatGPT 登录" : "保留现有认证"}</option>
                    )}
                    <option value="api-key">{draft.revision === undefined ? "API Key" : "替换 API Key"}</option>
                    {draft.engine === "claude" && <option value="bearer">静态 Bearer</option>}
                    {draft.engine === "codex" && <option value="none">无认证</option>}
                  </NativeSelect>
                </Field>
                {draft.engine === "claude" && (
                  <p className="muted">
                    Claude 使用 API Key 或静态 Bearer 原生直连，工具环境可继承所选凭据。暂不支持 OAuth 或无认证。
                  </p>
                )}
                {!chatgpt && (draft.auth === "api-key" || draft.auth === "bearer") && (
                  <Field>
                    <Label htmlFor={`${prefix}-engine-key`}>
                      {draft.auth === "bearer" ? "Bearer Token" : "API Key"}
                    </Label>
                    <Input
                      id={`${prefix}-engine-key`}
                      aria-describedby={`${prefix}-engine-key-hint`}
                      type="password"
                      required
                      autoComplete="new-password"
                      value={draft.key}
                      onChange={(event) => change("key", event.target.value)}
                    />
                    <FieldDescription id={`${prefix}-engine-key-hint`}>
                      密钥仅写入，不会从服务回传或在配置列表中显示。
                    </FieldDescription>
                  </Field>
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
              {boundAgents && (
                <section className="engine-conflict" aria-label="配置修改范围">
                  <PreviewHeading>更新共享配置影响的 Agent</PreviewHeading>
                  {boundAgents.length ? (
                    <ul>
                      {boundAgents.map((agent) => (
                        <li key={agent.id}>{agent.name ? `${agent.name}（${agent.id}）` : agent.id}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>当前没有 Agent 绑定此配置。</p>
                  )}
                  {boundAgents.length > 0 && (
                    <Field>
                      <Label htmlFor={`${prefix}-copy-agent`}>副本仅绑定到</Label>
                      <NativeSelect
                        id={`${prefix}-copy-agent`}
                        disabled={locked || !ready || !!latest}
                        value={copyTarget?.id ?? ""}
                        onChange={(event) => client.patch("copyAgentId", event.target.value || undefined)}
                      >
                        <option value="">选择当前绑定的 Agent</option>
                        {boundAgents.map((agent) => (
                          <option key={agent.id} value={agent.id}>
                            {agent.name ? `${agent.name}（${agent.id}）` : agent.id}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                  )}
                </section>
              )}
              {draft.revision !== undefined && !boundAgents && !uncertain && (
                <p role="status">尚未取得此配置的 Agent 绑定范围，请重新读取，或更新执行设备的 Server 后再编辑。</p>
              )}
              <div className="form-actions">
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    !!authImport?.unknown ||
                    !ready ||
                    !!unknownDelete ||
                    (!uncertain && (!!latest || (draft.revision !== undefined && !boundAgents)))
                  }
                >
                  {busy
                    ? "正在保存…"
                    : uncertain
                      ? "核对保存结果"
                      : (boundAgents?.length ?? 0) > 1
                        ? "更新共享配置"
                        : "保存配置"}
                </Button>
                {!!boundAgents?.length && (
                  <Button
                    type="submit"
                    value="copy"
                    variant="outline"

                    disabled={locked || !ready || !!latest || !copyTarget}
                  >
                    复制并仅绑定此 Agent
                  </Button>
                )}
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
                    onClick={() => void client.remove()}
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
              <Subheading>一次性导入</Subheading>
              <p className="muted">
                只读选择的原生文件，预览后确认导入。之后不再跟踪或覆盖原生配置。Codex可导入API
                Key或auth.json中的ChatGPT登录；登录失效后需在原生Codex重新登录，再显式导入。Claude 只读导入
                settings.json 中明确的模型、服务地址与 API Key 或静态 Bearer，不读取登录认证文件。
              </p>
              <Field>
                <Label htmlFor={`${prefix}-import-engine`}>导入引擎</Label>
                <NativeSelect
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
                </NativeSelect>
              </Field>
              <Field>
                <Label htmlFor={`${prefix}-native-config-path`}>
                  {importEngine === "claude" ? "Claude settings.json" : "Codex config.toml"}
                </Label>
                <div className="engine-import-file">
                  <Input
                    id={`${prefix}-native-config-path`}
                    value={configPath ?? ""}
                    placeholder={importEngine === "claude" ? nativeDefaults?.claudeConfig : nativeDefaults?.codexConfig}
                    disabled={busy || importUnknown || !ready}
                    onChange={(event) => setConfigPath(event.target.value)}
                  />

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
              </Field>
              {importEngine === "codex" && (
                <Field>
                  <Label htmlFor={`${prefix}-native-auth-path`}>auth.json（可选）</Label>
                  <div className="engine-import-file">
                    <Input
                      id={`${prefix}-native-auth-path`}
                      value={authPath ?? ""}
                      placeholder={nativeDefaults?.codexAuth}
                      disabled={busy || importUnknown || !ready}
                      onChange={(event) => setAuthPath(event.target.value)}
                    />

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
                </Field>
              )}
              <Button
                id={previewTriggerId}
                type="button"
                variant="outline"

                disabled={!configPath || busy || importUnknown || !ready}
                onClick={() =>
                  void operation(async () => {
                    const generation = client.sourceGeneration;
                    client.assertSourceGeneration(generation);
                    setPreview(undefined);
                    const selected = await authorizeSource?.({
                      purpose: importEngine === "claude" ? "claude-config" : "codex-config",
                      path: configPath!,
                    });
                    client.assertSourceGeneration(generation);
                    const selectedConfig = selected?.path ?? configPath!;
                    let selectedAuth = authPath || undefined;
                    if (importEngine === "codex" && selectedAuth) {
                      const selection = await authorizeSource?.({ purpose: "codex-auth", path: selectedAuth });
                      client.assertSourceGeneration(generation);
                      selectedAuth = selection?.path ?? selectedAuth;
                    }
                    client.patch("importPaths", (current) => ({ ...current, [importEngine]: selectedConfig }));
                    client.patch("authPath", selectedAuth ?? "");
                    const preview =
                      importEngine === "claude"
                        ? await bridge.previewClaudeImport({ configPath: selectedConfig })
                        : await bridge.previewCodexImport({
                            configPath: selectedConfig,
                            ...(selectedAuth ? { authPath: selectedAuth } : {}),
                          });
                    client.assertSourceGeneration(generation);
                    client.setNativePreview(preview, {
                      deviceLabel: deviceLabel ?? "当前主 Server",
                      configPath: selectedConfig,
                      ...(importEngine === "codex" && selectedAuth ? { authPath: selectedAuth } : {}),
                    });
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
                    {importSource && (
                      <>
                        <dt>执行设备</dt>
                        <dd>{importSource.deviceLabel}</dd>
                        <dt>配置文件</dt>
                        <dd>{importSource.configPath}</dd>
                        {importEngine === "codex" && (
                          <>
                            <dt>认证文件</dt>
                            <dd>{importSource.authPath ?? "未选择"}</dd>
                          </>
                        )}
                      </>
                    )}
                    <dt>模型</dt>
                    <dd>{preview.model ?? "未识别"}</dd>
                    <dt>接口站点</dt>
                    <dd>{preview.endpointOrigin ?? "未显示"}</dd>
                    <dt>认证类型</dt>
                    <dd>
                      {
                        {
                          "api-key": "API Key",
                          bearer: "静态 Bearer",
                          chatgpt: "ChatGPT 登录",
                          none: "无认证",
                          missing: "缺少凭据",
                          unsupported: "暂不支持",
                        }[preview.authentication]
                      }
                    </dd>
                  </dl>
                  {preview.issues.length > 0 && (
                    <>
                      <ExclusionsHeading>阻止导入的原因</ExclusionsHeading>
                      <ul>
                        {preview.issues.map((value, index) => (
                          <li key={index}>{value}</li>
                        ))}
                      </ul>
                    </>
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
                  <div className="form-actions">
                    {!importUnknown && (
                      <Button
                        type="button"
                        variant="ghost"

                        disabled={busy}
                        onClick={() => {
                          cancelNativePreview();
                          document.getElementById(previewTriggerId)?.focus();
                        }}
                      >
                        取消导入
                      </Button>
                    )}
                    <Button
                      type="button"
                      disabled={!preview.supported || busy || !ready}
                      onClick={() => void client.confirmImport()}
                    >
                      {busy ? "正在导入…" : importUnknown ? "核对导入结果" : "确认导入"}
                    </Button>
                  </div>
                </section>
              )}
            </div>
          )}
        </ManagementContent>
      </ManagementLayout>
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
