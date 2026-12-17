import { BackButton } from "../../components/back-button";
import { useWorkbenchClients } from "../../clients-context";
import { IndependentServerPanel } from "./independent-page";
import { useEffect, useId, useSyncExternalStore } from "react";
import type { DesktopState, SelectPrimaryServerAction } from "@cwb/desktop-contracts";
import type { OwnedServerClient } from "./client";
import { Button } from "../../components/ui/button";
import { useAction } from "../../use-workbench";
const labels = {
  starting: "正在启动",
  ready: "已连接",
  stopping: "正在停止",
  stopped: "已确认停止",
  failed: "关闭或连接需要核对",
};
function PrimaryServerPanel({
  desktop,
  select,
}: {
  desktop: DesktopState;
  select: (action: SelectPrimaryServerAction) => Promise<void>;
}) {
  const id = useId();
  const { run, busy, error } = useAction();
  const unavailable = busy || desktop.status === "starting" || desktop.status === "stopping";
  return (
    <section className="agent-document-editor" aria-labelledby={id}>
      <h2 id={id}>主 Server 连接</h2>
      <p role="status">
        {desktop.ownership === "attached" ? "独立主 Server" : "Electron 自有 Server"} · {labels[desktop.status]}
      </p>
      {desktop.message && <p>{desktop.message}</p>}
      <p className="muted">切换会关闭原工作台的独立窗口并清掉未发草稿。原服务上的已提交任务继续运行。</p>
      <div className="device-actions">
        <Button type="button" disabled={unavailable} onClick={() => void run(() => select("attach"))}>
          连接独立主 Server
        </Button>
        <Button
          type="button"
          variant="outline"

          disabled={unavailable}
          onClick={() => void run(() => select("attach-local"))}
        >
          连接同机独立主 Server 与浏览器
        </Button>
        {desktop.ownership === "attached" && (
          <Button
            type="button"
            variant="outline"

            disabled={unavailable}
            onClick={() => void run(() => select("owned"))}
          >
            切回自有 Server
          </Button>
        )}
        {desktop.status === "failed" && (
          <Button
            type="button"
            variant="outline"

            disabled={unavailable}
            onClick={() => void run(() => select("retry"))}
          >
            重试主 Server 连接
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </section>
  );
}

export function LocalServerPage({
  client,
  desktop,
  active,
  onBack,
  selectPrimaryServer,
}: {
  client: OwnedServerClient;
  desktop: DesktopState;
  active: boolean;
  onBack?: () => void;
  selectPrimaryServer?: (action: SelectPrimaryServerAction) => Promise<void>;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId(),
    status = state.status?.desktop;
  useEffect(() => {
    if (active) void client.refresh();
  }, [client, active, desktop.status, desktop.instanceId]);
  useEffect(() => {
    if (!active || !state.pendingId || (state.receipt && state.receipt.state !== "sending")) return;
    const timer = setInterval(() => void client.receipt(), 1000);
    return () => clearInterval(timer);
  }, [client, active, state.pendingId, state.receipt?.state]);
  const changing =
    state.submitting ||
    state.receipt?.state === "sending" ||
    status?.status === "starting" ||
    status?.status === "stopping";
  return (
    <section className="agent-configuration" aria-labelledby={`${prefix}-title`}>
      {onBack && <BackButton label="返回设置" onBack={onBack} />}
      <header className="workspace-header">
        <div>
          <h1 id={`${prefix}-title`}>本机 Server 管理</h1>
          <p>当前 Electron 执行设备</p>
        </div>
      </header>
      <div className="agent-configuration-content">
        <p className="muted">
          此入口由当前 Electron 直接管理本机资源，不需要主 Server 在线。其它工作台操作仍要求主 Server 就绪。
        </p>
        {selectPrimaryServer && <PrimaryServerPanel desktop={desktop} select={selectPrimaryServer} />}
        <section className="agent-document-editor" aria-labelledby={`${prefix}-owned`}>
          <h2 id={`${prefix}-owned`}>Electron 自有 Server</h2>
          {status ? (
            <>
              <p role="status">
                {status.ownership === "attached"
                  ? "当前连接属于独立 Server，普通断开不会停止它。"
                  : labels[status.status]}
              </p>
              {status.message && <p>{status.message}</p>}
              {status.instanceId && (
                <p>
                  当前实例：<code>{status.instanceId}</code>
                </p>
              )}
            </>
          ) : (
            <p>正在读取本机状态…</p>
          )}
          <Button type="button" disabled={state.reading} onClick={() => void client.refresh()}>
            读取本机状态
          </Button>
          {status?.ownership === "owned" && (
            <>
              <p>
                停止会结束自有 Server
                的执行并关闭其浏览器，保留此管理界面。只有确认原资源关闭后，才能重新启动；不会切换或停止其它独立
                Server。
              </p>
              <Button
                type="button"
                disabled={changing || status.status !== "stopped"}
                onClick={() => void client.run("start")}
              >
                启动自有 Server
              </Button>
              <Button
                type="button"
                variant="outline"

                disabled={changing || status.status === "stopped"}
                onClick={() => void client.run("stop")}
              >
                {status.status === "failed" ? "重试停止自有 Server" : "停止自有 Server"}
              </Button>
            </>
          )}
          {state.pendingId && (
            <div>
              <p>
                原操作：<code>{state.pendingId}</code> ·{" "}
                {state.receipt?.state === "confirmed"
                  ? "原操作已确认"
                  : state.receipt?.state === "sending"
                    ? "正在处理"
                    : "结果待核对"}
              </p>
              <Button type="button" onClick={() => void client.receipt()}>
                只读核对原本机操作
              </Button>
              {state.receipt?.message && <p>{state.receipt.message}</p>}
            </div>
          )}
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
        </section>
        <IndependentServerPanel client={client.independent} active={active} />
      </div>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedLocalServerPage(
  props: Omit<import("react").ComponentProps<typeof LocalServerPage>, "client">,
) {
  const { ownedServerClient } = useWorkbenchClients();
  return (
    <LocalServerPage
      {...props}
      client={ownedServerClient}
      selectPrimaryServer={(action) => ownedServerClient.bridge.selectPrimaryServer(action)}
    />
  );
}
