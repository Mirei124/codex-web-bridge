import { ConfirmationDisclosure, ConfirmationSummary, ConfirmationTitle } from "../../components/ui/confirmation";
import { FieldDescription } from "../../components/ui/field-description";
import type { DesktopBridge } from "@cwb/desktop-contracts";

export function DeviceHistory({
  history,
  instanceId,
}: {
  history?: Awaited<ReturnType<DesktopBridge["remoteDeviceHistory"]>>;
  instanceId?: string;
}) {
  if (!history) return null;
  const source = history.sources[0];
  return (
    <section aria-label="设备已知历史" className="grid min-w-0 gap-3 wrap-anywhere">
      <ConfirmationTitle>{source?.removedAt ? `${source.name} · 已解除登记` : "设备已知历史"}</ConfirmationTitle>
      {!history.records.length && <p>尚无已观察的项目或会话记录。</p>}
      {history.records.map((record, index) => (
        <ConfirmationDisclosure key={record.instanceId} open={record.instanceId === instanceId || index === 0}>
          <ConfirmationSummary>
            实例 {record.instanceId} · 更新于 {new Date(record.observedAt).toLocaleString()}
          </ConfirmationSummary>
          <div className="grid min-w-0 gap-2 p-2">
            <h4>已知项目</h4>
            {record.projects.length ? (
              <ul className="grid min-w-0 gap-2 p-2">
                {record.projects.map((project) => (
                  <li key={project.id}>{project.name}</li>
                ))}
              </ul>
            ) : (
              <p>没有已知项目。</p>
            )}
            <h4>已知会话</h4>
            {record.conversations.length ? (
              <ul className="grid min-w-0 gap-2 p-2">
                {record.conversations.map((conversation) => (
                  <li key={conversation.id}>
                    {conversation.title}
                    {conversation.projectId &&
                      ` · ${record.projects.find(({ id }) => id === conversation.projectId)?.name ?? "项目未收录"}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p>没有已知会话。</p>
            )}
            {record.truncated && <FieldDescription>此来源的已知列表已截断。</FieldDescription>}
          </div>
        </ConfirmationDisclosure>
      ))}
      {!!history.operations?.length && (
        <ConfirmationDisclosure>
          <ConfirmationSummary>原生命周期回执</ConfirmationSummary>
          <ul className="grid min-w-0 gap-2 p-2">
            {history.operations.map((operation) => (
              <li key={operation.operationId}>
                {operation.type === "start" ? "启动" : "停止"} ·{" "}
                {operation.runtime?.instanceId ?? operation.instanceId ?? "实例待核对"} ·{" "}
                {operation.state === "accepted" ? "已确认" : operation.state === "rejected" ? "已拒绝" : "结果待核对"}
              </li>
            ))}
          </ul>
        </ConfirmationDisclosure>
      )}
      {!!history.mutations?.length && (
        <ConfirmationDisclosure>
          <ConfirmationSummary>原业务操作回执</ConfirmationSummary>
          <ul className="grid min-w-0 gap-2 p-2">
            {history.mutations.map((item) => (
              <li key={item.requestId}>
                {item.action} · {item.target} · {item.instanceId} ·{" "}
                {item.state === "accepted" ? "已确认" : item.state === "rejected" ? "已拒绝" : "结果待核对"}
              </li>
            ))}
          </ul>
        </ConfirmationDisclosure>
      )}
    </section>
  );
}
