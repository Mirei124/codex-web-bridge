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
    <section aria-label="设备已知历史" className="device-records">
      <h3>{source?.removedAt ? `${source.name} · 已解除登记` : "设备已知历史"}</h3>
      {!history.records.length && <p>尚无已观察的项目或会话记录。</p>}
      {history.records.map((record, index) => (
        <details key={record.instanceId} open={record.instanceId === instanceId || index === 0}>
          <summary>
            实例 {record.instanceId} · 更新于 {new Date(record.observedAt).toLocaleString()}
          </summary>
          <h4>已知项目</h4>
          {record.projects.length ? (
            <ul>
              {record.projects.map((project) => (
                <li key={project.id}>{project.name}</li>
              ))}
            </ul>
          ) : (
            <p>没有已知项目。</p>
          )}
          <h4>已知会话</h4>
          {record.conversations.length ? (
            <ul>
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
          {record.truncated && <p>此来源的已知列表已截断。</p>}
        </details>
      ))}
      {!!history.operations?.length && (
        <details>
          <summary>原生命周期回执</summary>
          <ul>
            {history.operations.map((operation) => (
              <li key={operation.operationId}>
                {operation.type === "start" ? "启动" : "停止"} ·{" "}
                {operation.runtime?.instanceId ?? operation.instanceId ?? "实例待核对"} ·{" "}
                {operation.state === "accepted" ? "已确认" : operation.state === "rejected" ? "已拒绝" : "结果待核对"}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!history.mutations?.length && (
        <details>
          <summary>原业务操作回执</summary>
          <ul>
            {history.mutations.map((item) => (
              <li key={item.requestId}>
                {item.action} · {item.target} · {item.instanceId} ·{" "}
                {item.state === "accepted" ? "已确认" : item.state === "rejected" ? "已拒绝" : "结果待核对"}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
