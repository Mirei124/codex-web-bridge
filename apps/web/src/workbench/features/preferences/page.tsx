import { useWorkbenchClients } from "../../clients-context";
import { useId, useState, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { ClientNotificationSettings } from "../notifications/preferences";
import { PreferencesClient } from "./client";
import type { WorkbenchTheme } from "../../components/design-provider";
import "./layout.css";
export function PreferencesPage({
  client,
  snapshot,
  ready,
  onConfigure,
  deviceLabel = "当前主 Server",
}: {
  deviceLabel?: string;
  client: PreferencesClient;
  snapshot?: RuntimeSnapshot;
  ready: boolean;
  onConfigure: () => void;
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
    <section className="creation-pane">
      <h1>工作台默认设置</h1>
      <p className="muted">保存在{deviceLabel}，供新会话使用。已有会话的 Agent 和工作目录不会改变。</p>
      {state.error && (
        <p role="alert" className="form-error">
          {state.error}
        </p>
      )}
      {state.readError && (
        <p role="alert" className="form-error">
          {state.readError}
        </p>
      )}

      {draft && (
        <form
          aria-label="默认会话设置"
          onSubmit={(event) => {
            event.preventDefault();
            void client.save();
          }}
        >
          <div className="field">
            <Label htmlFor={`${prefix}-agent`}>默认 Agent</Label>
            <select
              id={`${prefix}-agent`}
              name="defaultAgent"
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
            </select>
            <p className="muted">Agent 的引擎创建后固定。使用前仍需在 Agent 页面绑定已导入或手动创建的引擎配置。</p>
          </div>
          <div className="field">
            <Label htmlFor={`${prefix}-cwd`}>默认工作目录</Label>
            <Input id={`${prefix}-cwd`} name="defaultCwd" readOnly value={draft.defaultCwd} />
            <Button
              type="button"
              variant="outline"

              disabled={locked || state.busy}
              onClick={() => void client.chooseDirectory()}
            >
              选择默认工作目录
            </Button>
          </div>
          {dirty && <p role="status">有未保存的修改</p>}
          <div className="form-actions">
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
                variant="ghost"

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
        <div className="mutation-review">
          <p>原提交待核对，写入已锁定。下方为最近读取的 Server 设置；结束编辑不会撤销原提交。</p>
          {state.submitted && (
            <>
              <h2>原提交</h2>
              <dl>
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
          <h2>最近读取的设置</h2>
          {state.value && (
            <dl>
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
          <Button
            type="button"
            variant="outline"

            disabled={!state.checked || state.loading}
            onClick={() => client.finishUnknown()}
          >
            结束本次核对（不撤销原提交）
          </Button>
        </div>
      )}
      <details>
        <summary>原生配置导入</summary>
        <p>仅在你明确预览并确认后导入，后续不连续同步原生配置。</p>
        <Button type="button" variant="outline" onClick={onConfigure}>
          打开引擎配置
        </Button>
      </details>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedPreferencesPage({
  theme,
  setTheme,
  openLocalServer,
  ...props
}: Omit<import("react").ComponentProps<typeof PreferencesPage>, "client"> & {
  theme: WorkbenchTheme;
  setTheme(value: WorkbenchTheme): void;
  openLocalServer?: () => void;
}) {
  const { preferencesClient } = useWorkbenchClients();
  const [section, setSection] = useState<"general" | "appearance" | "about">("general");
  return (
    <div className="workbench-settings-layout">
      <nav className="workbench-settings-nav" aria-label="设置分类">
        <Button
          type="button"
          variant="ghost"
          aria-current={section === "general" ? "page" : undefined}
          onClick={() => setSection("general")}
        >
          通用设置
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-current={section === "appearance" ? "page" : undefined}
          onClick={() => setSection("appearance")}
        >
          外观
        </Button>
        <Button type="button" variant="ghost" onClick={props.onConfigure}>
          引擎配置
        </Button>
        {openLocalServer && (
          <Button type="button" variant="ghost" onClick={openLocalServer}>
            本机服务
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          aria-current={section === "about" ? "page" : undefined}
          onClick={() => setSection("about")}
        >
          关于
        </Button>
      </nav>
      <div className="workbench-settings-content">
        <section hidden={section !== "general"}>
          <PreferencesPage {...props} client={preferencesClient} />
          <div className="creation-pane">
            <ClientNotificationSettings />
          </div>
        </section>
        {section === "appearance" && (
          <section className="creation-pane">
            <h1>外观</h1>
            <label className="field">
              工作台主题
              <select value={theme} onChange={(event) => setTheme(event.target.value as WorkbenchTheme)}>
                <option value="system">跟随系统</option>
                <option value="light">浅色</option>
                <option value="dark">深色</option>
              </select>
            </label>
          </section>
        )}
        {section === "about" && (
          <section className="creation-pane">
            <h1>CWB 工作台</h1>
            <p>{openLocalServer ? "Electron 桌面客户端" : "Dashboard 网页客户端"}</p>
          </section>
        )}
      </div>
    </div>
  );
}
