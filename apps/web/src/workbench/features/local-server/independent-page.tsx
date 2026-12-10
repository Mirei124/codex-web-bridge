import { useEffect, useId, useSyncExternalStore } from "react";
import type { IndependentServerClient } from "./independent-client";
import Button from "@douyinfe/semi-ui/lib/es/button";
const operationLabels = { install: "复制安装", start: "启动", stop: "停止" };
export function IndependentServerPanel({ client, active }: { client: IndependentServerClient; active: boolean }) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  const sending = state.records.some((record) => record.state === "sending"),
    locked = state.busy || sending;
  const installs = state.records
    .filter((record) => record.action === "install")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const command = state.records
    .filter((record) => record.installId === state.selectedInstall && record.action !== "install")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  useEffect(() => {
    if (active) void client.refresh();
  }, [client, active]);
  useEffect(() => {
    if (!active) return;
    const ids = [
      ...new Set([
        ...state.records.filter((item) => item.state === "sending").map((item) => item.requestId),
        ...(state.pendingId &&
        !state.records.some((record) => record.requestId === state.pendingId && record.state !== "sending")
          ? [state.pendingId]
          : []),
      ]),
    ];
    if (!ids.length) return;
    const timer = setInterval(() => {
      for (const id of ids) void client.receipt(id);
    }, 1000);
    return () => clearInterval(timer);
  }, [active, client, state.pendingId, state.records]);
  return (
    <section className="agent-document-editor" aria-labelledby={`${prefix}-title`}>
      <h2 id={`${prefix}-title`}>独立本机 primary Server</h2>
      <p>
        管理当前 Electron profile 的专用独立服务，与上方自有 Server、当前连接的主工作区分开。关闭 Electron
        不停止此服务；安装后不会自动启动或切换工作区。
      </p>
      <p className="muted">
        来源是此 Electron 执行设备上的外部正式五文件包，不是主 Server 目录或 AppImage 内的单个程序。仅支持 Linux
        x64；不安装 Node、Codex、Claude 或账号登录。
      </p>
      <Button
        htmlType="button"
        theme="outline"
        type="tertiary"
        disabled={state.reading}
        onClick={() => void client.refresh()}
      >
        检测本机程序与安装记录
      </Button>
      {state.detection && (
        <>
          <p role="status">
            {state.detection.platform} / {state.detection.architecture} ·{" "}
            {state.detection.supported ? "支持五文件复制与独立服务管理" : "此平台暂不支持安装与启停"}
          </p>
          <details>
            <summary>PATH 检测结果（只检查文件，不执行）</summary>
            <dl>
              {(["node", "codex", "claude", "server"] as const).map((name) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd className="agent-document-path">
                    <code>{state.detection!.programs[name] ?? "未发现；缺失不代表已安装或可执行"}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      )}
      <section aria-labelledby={`${prefix}-copy`}>
        <h3 id={`${prefix}-copy`}>复制正式包</h3>
        <Button htmlType="button" disabled={locked || !state.detection?.supported} onClick={() => void client.choose()}>
          选择本机正式五文件包
        </Button>
        {state.selection && (
          <>
            <p className="agent-document-path">
              已选择：<code>{state.selection.path}</code>
            </p>
            <p className="agent-document-path">
              包内容摘要：<code>{state.selection.source.bundleHash}</code>（完整性核对，不是发行者签名）
            </p>
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={locked || !!state.pendingId}
              onClick={() => void client.preview()}
            >
              预览本机复制
            </Button>
          </>
        )}
        {state.preview && (
          <div>
            <p className="agent-document-path">
              新目标：<code>{state.preview.directory}</code>
            </p>
            <p>
              只复制原始五文件并保留声明，已有目标不覆盖。失败或回执未知时保留目录待核对，不会删除、自动重放或自动启动。
            </p>
            <Button htmlType="button" disabled={locked || !!state.pendingId} onClick={() => void client.install()}>
              确认复制到新目录
            </Button>
          </div>
        )}
        {(state.selection || state.preview) && (
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            disabled={state.busy}
            onClick={() => client.finishEditing()}
          >
            结束本次安装编辑（不撤销已提交复制）
          </Button>
        )}
      </section>
      <section aria-labelledby={`${prefix}-installs`}>
        <h3 id={`${prefix}-installs`}>本 profile 安装记录</h3>
        {!installs.length && <p className="muted">暂无记录；不会自动执行 PATH 中发现的 Server。</p>}
        {installs.map((item) => (
          <div key={item.requestId}>
            <p className="agent-document-path">
              <code>{item.directory}</code> ·{" "}
              {item.state === "confirmed" ? "原复制已确认" : item.state === "sending" ? "复制处理中" : "原复制待核对"}
            </p>
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={state.busy}
              onClick={() => client.selectInstall(item.installId)}
            >
              选择此安装 {item.installId.slice(0, 8)}
            </Button>
          </div>
        ))}
        {state.selectedInstall && (
          <div>
            <p>
              当前选择：<code>{state.selectedInstall}</code>
            </p>
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={locked}
              onClick={() => void client.inspectFiles()}
            >
              只读核对安装文件
            </Button>
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={locked}
              onClick={() => void client.status()}
            >
              读取独立服务状态（执行固定 CLI）
            </Button>
            {state.fileVerification && (
              <p role="status" className="agent-document-path">
                {state.fileVerification}
              </p>
            )}
            {state.status && (
              <p role="status">
                最近显式读取：{state.status.phase} {state.status.instanceId && <code>{state.status.instanceId}</code>}
              </p>
            )}
            {!state.status && <p>尚未显式核对当前状态。启停后请重新读取；不会自动运行 CLI。</p>}
            {command && (
              <p role="status">
                原{operationLabels[command.action]}操作
                {command.state === "sending"
                  ? "正在处理"
                  : command.state === "confirmed"
                    ? "已确认"
                    : "结果待核对"} · <code>{command.requestId}</code>。
                {command.state === "confirmed"
                  ? "这是原操作回执；再次启停前请显式读取当前状态。"
                  : command.state === "unknown"
                    ? "保留原ID，不会自动重发；请显式核对当前状态。"
                    : "只轮询原回执，不会重复发起命令。"}
              </p>
            )}
            <p className="muted">
              读取状态、启动和停止会运行已验证安装的固定 CLI。管理专用 profile 的当前 primary；不会停止或连接其它主
              Server。启停前请读取当前状态，回执未知请只读核对。
            </p>
            <Button
              htmlType="button"
              disabled={locked || !state.observed || state.status?.phase !== "stopped"}
              onClick={() => void client.command("start")}
            >
              启动独立本机 Server
            </Button>
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={locked || !state.observed || !state.status?.instanceId || state.status.phase === "stopped"}
              onClick={() => void client.command("stop")}
            >
              停止当前独立本机实例
            </Button>
          </div>
        )}
      </section>
      <details>
        <summary>原操作记录（只读，不重发）</summary>
        {state.records
          .slice()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((item) => (
            <div key={item.requestId}>
              <p>
                {operationLabels[item.action]} · <code>{item.requestId}</code> ·{" "}
                {item.state === "confirmed" ? "原操作已确认" : item.state === "sending" ? "处理中" : "结果待核对"}
              </p>
              {item.reason && (
                <p>
                  {item.reason === "copy-unconfirmed"
                    ? "复制未确认，保留目标待核对"
                    : item.reason === "source-changed"
                      ? "来源变化，请重新选择"
                      : item.reason === "command-unconfirmed"
                        ? "启停未确认，请显式读取当前状态"
                        : "进程重启前未收回执，不会重放"}
                </p>
              )}
              <Button
                htmlType="button"
                theme="borderless"
                type="tertiary"
                onClick={() => void client.receipt(item.requestId)}
              >
                核对原操作 {item.requestId.slice(0, 8)}
              </Button>
            </div>
          ))}
      </details>
      {(state.detection?.next || state.serviceNext) && (
        <Button
          htmlType="button"
          theme="outline"
          type="tertiary"
          disabled={state.reading}
          onClick={() => void client.more()}
        >
          读取更多本机记录
        </Button>
      )}
      {state.pendingId && !state.records.some((record) => record.requestId === state.pendingId) && (
        <p>
          原请求 <code>{state.pendingId}</code> 待核对；未找到回执不证明未执行。
        </p>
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
  );
}
