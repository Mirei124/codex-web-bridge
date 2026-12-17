import { useEffect, useId, useState } from "react";
import type { RuntimeTraceItem, StoredExecution, TraceContext } from "@cwb/runtime-core";
import type { TraceClient } from "./client";
import { errorMessage } from "../../client";

export function TraceRoundContext(props: Parameters<typeof RoundContextDetails>[0]) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="trace-round-context" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>本轮引擎信息</summary>
      {expanded && <RoundContextDetails {...props} />}
    </details>
  );
}

function RoundContextDetails({
  execution,
  items,
  read,
  refresh,
}: {
  execution: StoredExecution;
  items: readonly RuntimeTraceItem[];
  read?: TraceClient["readContext"];
  refresh: number;
}) {
  const id = useId();
  const [selected, setSelected] = useState<number>();
  const attempt = selected ?? execution.attempts;
  const [state, setState] = useState<{ attempt: number; loading?: boolean; value?: TraceContext; error?: string }>();
  useEffect(() => {
    if (!read || attempt < 1) return;
    let active = true;
    setState({ attempt, loading: true });
    void read(execution.id, attempt).then(
      (value) => {
        if (active) setState({ attempt, value });
      },
      (failure) => {
        if (active) setState({ attempt, error: errorMessage(failure, "无法读取引擎公开信息。") });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, execution.id, read, refresh]);
  const result = read && state?.attempt === attempt ? state : undefined;
  const context = result?.value;
  const called = items.filter((item) => item.kind === "tool" && item.attempt === attempt);
  return (
    <section aria-label="本轮引擎信息">
      {execution.attempts > 1 && (
        <label htmlFor={id}>
          执行尝试{" "}
          <input
            id={id}
            type="number"
            min={1}
            max={execution.attempts}
            value={attempt}
            onChange={(event) => {
              const value = event.currentTarget.valueAsNumber;
              if (Number.isSafeInteger(value) && value >= 1 && value <= execution.attempts) setSelected(value);
            }}
          />
        </label>
      )}
      {result?.loading && <p role="status">正在读取引擎公开信息…</p>}
      {result?.error && <p role="alert">{result.error}</p>}
      <h5>引擎基础提示</h5>
      {context?.baseInstructions ? (
        <details>
          <summary>查看 Codex 原生会话基础提示</summary>
          <pre tabIndex={0}>{context.baseInstructions.text}</pre>
          {context.baseInstructions.truncated && <p>内容已截断。</p>}
        </details>
      ) : context?.preset ? (
        <p>
          Claude 预设 <code>{context.preset}</code>，引擎未公开正文。
        </p>
      ) : (
        <p>基础提示不可用。</p>
      )}
      {context?.applicationPrompt && <p>此会话另有应用 Agent 启动提示。</p>}
      <h5>引擎公开工具</h5>
      {context?.tools ? (
        <>
          <p>
            部分可见。
            {context.engine === "codex"
              ? "Codex 仅公开 MCP 状态中的工具名称，内置工具清单未记录。"
              : "来源为 Claude 本轮初始化消息。"}
            {context.limited && " 部分名称已省略。"}
          </p>
          {context.tools.length > 0 ? (
            <ul>
              {context.tools.map(({ name, source, server }) => (
                <li key={JSON.stringify([source, server, name])}>
                  <code>{name}</code> · {server ? `MCP / ${server}` : "Claude 初始化"}
                </li>
              ))}
            </ul>
          ) : (
            <p>本轮未公开工具名称。</p>
          )}
        </>
      ) : (
        <p>当时的引擎公开工具清单不可用。</p>
      )}
      <h5>已调用工具</h5>
      {called.length ? (
        <ul>
          {called.map((item) => (
            <li key={JSON.stringify([item.nativeTurnId, item.itemId])}>{item.name ?? item.toolKind ?? "工具"}</li>
          ))}
        </ul>
      ) : (
        <p>此尝试暂无已读取的工具调用记录。</p>
      )}
    </section>
  );
}
