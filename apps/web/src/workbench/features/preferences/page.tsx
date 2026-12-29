import engineIconLicense from "../native-sessions/assets/LICENSE?raw";
import { TraceDisclosure, TraceDisclosureTrigger, TraceTextBlock } from "../../components/ui/trace";
import { workbenchName } from "@cwb/desktop-contracts";
import { FormError, ListStatus } from "../../components/ui/status";
import { Switch } from "../../components/ui/switch";
import { FieldDescription } from "../../components/ui/field-description";
import { NativeSelect } from "../../components/ui/native-select";
import { Field, FieldContent } from "../../components/ui/field";
import { MessageText } from "../../components/ui/message";
import { ManagementContent, ManagementLayout, ManagementNavigation } from "../../components/ui/management";
import { PanelHeader } from "../../components/ui/panel";
import { useWorkbenchClients } from "../../clients-context";
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { ItemButton, ItemTitle } from "../../components/ui/item";
import type {
  DesktopBridge,
  DesktopClientSettings,
  DesktopClientSettingsChange,
  RuntimeSnapshot,
} from "@cwb/desktop-contracts";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { ClientNotificationSettings } from "../notifications/preferences";
import { PreferencesClient } from "./client";
import type { WorkbenchTheme } from "../../components/design-provider";
import {
  conversationFontSizes,
  useAppearanceSettings,
  useWorkbenchAppearance,
  workbenchScales,
} from "../../components/appearance";
import { version as dashboardVersion } from "../../../../../dashboard/package.json";
import {
  Confirmation,
  ConfirmationTitle,
  ConfirmationText,
  ConfirmationActions,
} from "../../components/ui/confirmation";
export function PreferencesPage({
  client,
  snapshot,
  ready,
  onConfigure,
  onImport,
  importDisabled,
  deviceLabel = "当前主 Server",
}: {
  deviceLabel?: string;
  client: PreferencesClient;
  snapshot?: RuntimeSnapshot;
  ready: boolean;
  onConfigure: () => void;
  onImport?: () => void;
  importDisabled?: boolean;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  const draft = state.draft,
    locked = !ready || state.unknown;
  const dirty =
    draft &&
    state.baseline &&
    (draft.defaultAgentId !== state.baseline.defaultAgentId ||
      draft.defaultCwd !== state.baseline.defaultCwd ||
      draft.onboardingHandled !== state.baseline.onboardingHandled);
  return (
    <section className="grid min-w-0 grid-cols-1 content-start gap-3 @container">
      <PanelHeader>
        <h1>工作台默认设置</h1>
      </PanelHeader>
      <FieldDescription>保存在{deviceLabel}，供新会话使用。已有会话的 Agent 和工作目录不会改变。</FieldDescription>
      {state.error && <FormError>{state.error}</FormError>}
      {state.readError && <FormError>{state.readError}</FormError>}

      {!draft && !state.readError && (
        <ListStatus loaded={!!state.value} ready={ready} loading={state.loading} empty="尚未读取默认设置。" />
      )}
      {draft && (
        <form
          className="grid min-w-0 gap-2"
          aria-label="默认会话设置"
          onSubmit={(event) => {
            event.preventDefault();
            void client.save();
          }}
        >
          <Field>
            <Label htmlFor={`${prefix}-agent`}>默认 Agent</Label>
            <NativeSelect
              id={`${prefix}-agent`}
              name="defaultAgent"
              aria-describedby={`${prefix}-agent-hint`}
              value={draft.defaultAgentId ?? ""}
              disabled={locked}
              onChange={(event) => client.change({ defaultAgentId: event.target.value || null })}
            >
              <option value="">未设置</option>
              {draft.defaultAgentId &&
                !snapshot?.agents.some((agent) => !agent.archived && agent.id === draft.defaultAgentId) && (
                  <option value={draft.defaultAgentId}>原默认 Agent 已不可用</option>
                )}
              {snapshot?.agents
                .filter((agent) => !agent.archived)
                .map((agent) => (
                  <option
                    key={agent.id}
                    value={agent.id}
                    disabled={!snapshot.engines.some((engine) => engine.id === agent.engine && engine.available)}
                  >
                    {agent.name ?? agent.id} · {agent.engine}
                    {snapshot.engines.some((engine) => engine.id === agent.engine && engine.available)
                      ? ""
                      : "（引擎不可用）"}
                  </option>
                ))}
            </NativeSelect>
            <FieldDescription id={`${prefix}-agent-hint`}>
              Agent 的引擎创建后固定。使用前仍需在 Agent 页面绑定已导入或手动创建的引擎配置。
            </FieldDescription>
          </Field>
          <Field>
            <Label htmlFor={`${prefix}-cwd`}>默认工作目录</Label>
            <FieldContent>
              <Input id={`${prefix}-cwd`} name="defaultCwd" readOnly value={draft.defaultCwd} />
              <Button
                type="button"
                variant="outline"

                disabled={locked || state.busy}
                onClick={() => void client.chooseDirectory()}
              >
                选择默认工作目录
              </Button>
            </FieldContent>
          </Field>
          {dirty && <p role="status">有未保存的修改</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={locked || state.busy}>
              {state.busy ? "正在保存…" : "保存默认设置"}
            </Button>
            <Button
              type="button"
              variant="outline"

              disabled={!ready || state.loading}
              onClick={() => void client.refresh()}
            >
              只读核对设置
            </Button>
            {state.value && (
              <Button
                type="button"
                variant="outline"

                disabled={state.busy || state.unknown}
                onClick={() => client.useLatest()}
              >
                采用已读取设置
              </Button>
            )}
          </div>
        </form>
      )}
      {state.unknown && (
        <Confirmation>
          <ConfirmationText>
            原提交待核对，写入已锁定。下方为最近读取的 Server 设置；结束编辑不会撤销原提交。
          </ConfirmationText>
          {state.submitted && (
            <>
              <ConfirmationTitle asChild>
                <h2>原提交</h2>
              </ConfirmationTitle>
              <dl className="grid min-w-0 gap-x-3 gap-y-1 wrap-anywhere @min-field-horizontal:grid-cols-2">
                <dt>默认 Agent</dt>
                <dd>{state.submitted.defaultAgentId ?? "未设置"}</dd>
                <dt>工作目录</dt>
                <dd>{state.submitted.defaultCwd}</dd>
                <dt>首次提示</dt>
                <dd>{state.submitted.onboardingHandled ? "不再提醒" : "继续提醒"}</dd>
                <dt>基线修订</dt>
                <dd>{state.submitted.expectedRevision}</dd>
              </dl>
            </>
          )}
          <ConfirmationTitle asChild>
            <h2>最近读取的设置</h2>
          </ConfirmationTitle>
          {state.value && (
            <dl className="grid min-w-0 gap-x-3 gap-y-1 wrap-anywhere @min-field-horizontal:grid-cols-2">
              <dt>默认 Agent</dt>
              <dd>
                {snapshot?.agents.find((agent) => agent.id === state.value?.defaultAgentId)?.name ??
                  state.value.defaultAgentId ??
                  "未设置"}
              </dd>
              <dt>工作目录</dt>
              <dd>{state.value.defaultCwd}</dd>
              <dt>修订</dt>
              <dd>{state.value.revision}</dd>
            </dl>
          )}
          <ConfirmationActions>
            <Button
              type="button"
              variant="outline"

              disabled={!state.checked || state.loading}
              onClick={() => client.finishUnknown()}
            >
              结束本次核对（不撤销原提交）
            </Button>
          </ConfirmationActions>
        </Confirmation>
      )}
      <section className="grid gap-2" aria-label="原生配置导入">
        <PanelHeader>
          <h2>原生配置导入</h2>
        </PanelHeader>
        <FieldDescription>仅在你明确预览并确认后导入，后续不连续同步原生配置。</FieldDescription>
        <div className="flex flex-wrap gap-2">
          {onImport && (
            <Button type="button" variant="outline" disabled={importDisabled} onClick={onImport}>
              从原生配置导入
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onConfigure}>
            打开引擎配置
          </Button>
        </div>
      </section>
    </section>
  );
}

function AgentAvatarAttribution({ openPreviewAddress }: Pick<DesktopBridge, "openPreviewAddress">) {
  const [licenseError, setLicenseError] = useState(false);
  const openLicense = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!openPreviewAddress) return;
    event.preventDefault();
    setLicenseError(false);
    void openPreviewAddress({ address: event.currentTarget.href }).catch(() => setLicenseError(true));
  };
  return (
    <FieldDescription>
      内置头像由{" "}
      <a
        className="underline"
        href="https://openmoji.org/"
        target="_blank"
        rel="noopener noreferrer"
        onClick={openLicense}
      >
        OpenMoji
      </a>{" "}
      提供 ·{" "}
      <a
        className="underline"
        href="https://creativecommons.org/licenses/by-sa/4.0/"
        target="_blank"
        rel="noopener noreferrer"
        onClick={openLicense}
      >
        CC BY-SA 4.0
      </a>
      {licenseError && <span role="status">无法打开链接，请复制地址。</span>}
    </FieldDescription>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedPreferencesPage({
  theme,
  setTheme,
  setAppearance,
  desktopBridge,
  onQuit,
  quitting,
  openLocalServer,
  renderEngines,
  ...props
}: Omit<import("react").ComponentProps<typeof PreferencesPage>, "client" | "onConfigure" | "onImport"> & {
  renderEngines(active: boolean): ReactNode;
  theme: WorkbenchTheme;
  setTheme(value: WorkbenchTheme): void;
  openLocalServer?: () => void;
  desktopBridge?: DesktopBridge;
  onQuit?(): void;
  quitting?: boolean;
  setAppearance: ReturnType<typeof useAppearanceSettings>["setAppearance"];
}) {
  const { preferencesClient, engineConfigurationsClient } = useWorkbenchClients();
  useSyncExternalStore(engineConfigurationsClient.subscribe, engineConfigurationsClient.getState);
  const importDisabled = !engineConfigurationsClient.canOpenImport();
  const appearance = useWorkbenchAppearance();
  const settingsId = useId();
  const [native, setNative] = useState<DesktopClientSettings>();
  const [nativeError, setNativeError] = useState("");
  const [nativeBusy, setNativeBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void desktopBridge?.desktopClientSettings?.().then(
      (value) => {
        if (active) setNative(value);
      },
      () => {
        if (active) setNativeError("无法读取本机客户端设置。");
      },
    );
    return () => {
      active = false;
    };
  }, [desktopBridge]);
  const changeNative = async (input: DesktopClientSettingsChange) => {
    if (!desktopBridge?.changeDesktopClientSettings || nativeBusy) return;
    setNativeBusy(true);
    setNativeError("");
    try {
      setNative(await desktopBridge.changeDesktopClientSettings(input));
    } catch (error) {
      setNativeError(error instanceof Error ? error.message : "客户端设置操作失败。");
    } finally {
      setNativeBusy(false);
    }
  };
  const [section, setSection] = useState<"general" | "appearance" | "engines" | "about">("general");
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 @container/management">
      <ManagementLayout>
        <ManagementNavigation pageSidebar="preferences" asChild>
          <nav
            className="flex flex-col gap-1 @max-management-narrow/management:flex-row @max-management-narrow/management:flex-wrap"
            aria-label="设置分类"
          >
            <ItemButton
              size="compact"
              className="@max-management-narrow/management:w-auto"
              type="button"

              aria-current={section === "general" ? "page" : undefined}
              onClick={() => setSection("general")}
            >
              <ItemTitle>通用设置</ItemTitle>
            </ItemButton>
            <ItemButton
              size="compact"
              className="@max-management-narrow/management:w-auto"
              type="button"

              aria-current={section === "appearance" ? "page" : undefined}
              onClick={() => setSection("appearance")}
            >
              <ItemTitle>外观</ItemTitle>
            </ItemButton>
            <ItemButton
              size="compact"
              className="@max-management-narrow/management:w-auto"
              type="button"
              aria-current={section === "engines" ? "page" : undefined}
              onClick={() => setSection("engines")}
            >
              <ItemTitle>引擎配置</ItemTitle>
            </ItemButton>
            {openLocalServer && (
              <ItemButton
                size="compact"
                className="@max-management-narrow/management:w-auto"
                type="button"
                onClick={openLocalServer}
              >
                <ItemTitle>本机服务</ItemTitle>
              </ItemButton>
            )}
            <ItemButton
              size="compact"
              className="@max-management-narrow/management:w-auto"
              type="button"

              aria-current={section === "about" ? "page" : undefined}
              onClick={() => setSection("about")}
            >
              <ItemTitle>关于</ItemTitle>
            </ItemButton>
            {onQuit && (
              <ItemButton
                size="compact"
                className="@max-management-narrow/management:w-auto"
                type="button"
                disabled={quitting}
                onClick={onQuit}
              >
                <ItemTitle>{desktopBridge ? "退出" : "退出登录"}</ItemTitle>
              </ItemButton>
            )}
          </nav>
        </ManagementNavigation>
        <div className="flex min-w-0 min-h-0 flex-col">
          {renderEngines(section === "engines")}
          {section !== "engines" && (
            <ManagementContent>
              {nativeError && <FormError>{nativeError}</FormError>}
              <section hidden={section !== "general"} className="grid min-w-0 gap-4">
                <PreferencesPage
                  {...props}
                  client={preferencesClient}
                  onConfigure={() => setSection("engines")}
                  importDisabled={importDisabled}
                  onImport={() => {
                    if (engineConfigurationsClient.openImport()) setSection("engines");
                  }}
                />
                <div className="grid min-w-0 gap-3">
                  <ClientNotificationSettings />
                  {native && (
                    <div className="grid min-w-0 gap-2">
                      {native.openAtLogin !== undefined && (
                        <div className="relative flex items-center gap-2">
                          <Switch
                            id={`${settingsId}-login`}
                            checked={native.openAtLogin}
                            disabled={nativeBusy}
                            onCheckedChange={(checked) =>
                              void changeNative({ kind: "open-at-login", value: checked === true })
                            }
                          />
                          <Label htmlFor={`${settingsId}-login`}>登录时启动工作台</Label>
                        </div>
                      )}
                      <Field>
                        <Label htmlFor={`${settingsId}-close`}> 关闭主窗口时</Label>
                        <NativeSelect
                          id={`${settingsId}-close`}
                          disabled={nativeBusy}
                          value={native.closeBehavior}
                          onChange={(event) =>
                            void changeNative({
                              kind: "close-behavior",
                              value: event.currentTarget.value === "quit" ? "quit" : "minimize",
                            })
                          }
                        >
                          <option value="minimize">最小化，保持任务运行</option>
                          <option value="quit">确认后退出工作台</option>
                        </NativeSelect>
                      </Field>
                    </div>
                  )}
                </div>
              </section>
              {section === "appearance" && (
                <section className="grid min-w-0 grid-cols-1 content-start gap-3">
                  <PanelHeader>
                    <h1>外观</h1>
                  </PanelHeader>
                  <Field>
                    <Label htmlFor={`${settingsId}-theme`}> 工作台主题</Label>
                    <NativeSelect
                      id={`${settingsId}-theme`}
                      value={theme}
                      onChange={(event) => setTheme(event.target.value as WorkbenchTheme)}
                    >
                      <option value="system">跟随系统</option>
                      <option value="light">浅色</option>
                      <option value="dark">深色</option>
                    </NativeSelect>
                  </Field>
                  <Field>
                    <Label htmlFor={`${settingsId}-scale`}> 界面缩放</Label>
                    <NativeSelect
                      id={`${settingsId}-scale`}
                      value={appearance.scale}
                      onChange={(event) => {
                        const scale = workbenchScales.find((size) => size === Number(event.currentTarget.value));
                        if (scale) setAppearance((value) => ({ ...value, scale }));
                      }}
                    >
                      {workbenchScales.map((size) => (
                        <option value={size} key={size}>
                          {size}%
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field>
                    <Label htmlFor={`${settingsId}-font`}> 聊天字号</Label>
                    <NativeSelect
                      id={`${settingsId}-font`}
                      value={appearance.font}
                      onChange={(event) => {
                        const font = conversationFontSizes.find((size) => size === Number(event.currentTarget.value));
                        if (font) setAppearance((value) => ({ ...value, font }));
                      }}
                    >
                      {conversationFontSizes.map((size) => (
                        <option value={size} key={size}>
                          {size} px
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <MessageText asChild>
                    <p aria-label="聊天字号预览">这是一条示例会话消息。</p>
                  </MessageText>
                </section>
              )}
              {section === "about" && (
                <section className="grid min-w-0 grid-cols-1 content-start gap-3">
                  <PanelHeader>
                    <h1>{workbenchName}</h1>
                  </PanelHeader>
                  <p>{desktopBridge ? "Electron 桌面客户端" : "Dashboard 网页客户端"}</p>
                  {native ? (
                    <>
                      <p>
                        版本 {native.version} · Electron {native.electronVersion} · {native.platform}
                      </p>
                      <p className="min-w-0 wrap-anywhere">
                        应用数据目录 <code>{native.dataDirectory}</code>
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={nativeBusy}
                          onClick={() => void changeNative({ kind: "open-data-directory" })}
                        >
                          打开应用数据目录
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={nativeBusy}
                          onClick={() => void changeNative({ kind: "open-project-site" })}
                        >
                          GitHub 项目
                        </Button>
                      </div>
                    </>
                  ) : !desktopBridge ? (
                    <>
                      <p>版本 {dashboardVersion}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="outline">
                          <a href="https://github.com/Mirei124/codex-web-bridge" target="_blank" rel="noreferrer">
                            GitHub 项目
                          </a>
                        </Button>
                      </div>
                    </>
                  ) : null}
                  <p>{workbenchName} 源代码采用 MIT 许可。</p>
                  <AgentAvatarAttribution openPreviewAddress={desktopBridge?.openPreviewAddress} />
                  <TraceDisclosure>
                    <TraceDisclosureTrigger>引擎图标 · Antumi · Apache 2.0</TraceDisclosureTrigger>
                    <TraceTextBlock>{engineIconLicense}</TraceTextBlock>
                  </TraceDisclosure>
                </section>
              )}
            </ManagementContent>
          )}
        </div>
      </ManagementLayout>
    </div>
  );
}
