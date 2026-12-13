import { useRef, useState } from "react";
import { clock, label, type Event, type Kind } from "./model";
import { SidePanel } from "./shared";

const kinds: Kind[] = ["user", "reply", "tool", "interaction"];

export function Trace({
  events,
  selected,
  onSelect,
}: {
  events: Event[];
  selected: Event | undefined;
  onSelect: (event: Event | undefined) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState("");
  if (!events.length) return <p className="pilot-empty">此会话尚无可查看的轨迹。</p>;
  const start = Math.min(...events.map((item) => item.at));
  const end = Math.max(start + 1, ...events.map((item) => item.at + (item.duration ?? 0)));
  const span = end - start;
  const selectFromChart = (item: Event) => {
    setFocused(item.id);
    onSelect(item);
    const button = list.current?.querySelector<HTMLButtonElement>(`[data-event="${item.id}"]`);
    button?.scrollIntoView?.({ block: "nearest" });
    button?.focus({ preventScroll: true });
  };
  return (
    <section className="pilot-trace" aria-label="会话轨迹">
      <div className="pilot-trace-overview">
        <div className="pilot-title-row">
          <div>
            <h2>会话时间图</h2>
            <p>按统一刻度查看可见事件，点表示耗时未记录。</p>
          </div>
          <span>{events.length} 条事件</span>
        </div>
        <div className="pilot-ticks">
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
            <span key={fraction}>{clock(Math.round(start + span * fraction))}</span>
          ))}
        </div>
        {kinds.map((kind) => (
          <div className="pilot-trace-lane" key={kind} data-kind={kind}>
            <span>{label[kind]}</span>
            <div className="pilot-ruler">
              {events
                .filter((item) => item.kind === kind)
                .map((item) => (
                  <button
                    key={item.id}
                    className="pilot-marker"
                    data-instant={!item.duration || undefined}
                    title={item.text}
                    aria-label={`${clock(item.at)} ${item.text}`}
                    aria-pressed={item.id === selected?.id}
                    style={{
                      left: `${((item.at - start) / span) * 100}%`,
                      width: item.duration ? `${(item.duration / span) * 100}%` : undefined,
                    }}
                    onClick={() => selectFromChart(item)}
                  />
                ))}
            </div>
          </div>
        ))}
      </div>
      <div className="pilot-content-split">
        <div className="pilot-trace-list" ref={list}>
          <div className="pilot-event-columns pilot-event-header">
            <span>时间</span>
            <span>类型</span>
            <span>摘要</span>
            <span>耗时</span>
          </div>
          {events.map((item) => (
            <button
              key={item.id}
              data-event={item.id}
              data-kind={item.kind}
              className="pilot-event-columns pilot-event-row"
              aria-current={selected?.id === item.id || undefined}
              onClick={() => {
                setFocused(item.id);
                onSelect(item);
              }}
            >
              <time>{clock(item.at)}</time>
              <span className="pilot-event-kind">{label[item.kind]}</span>
              <span className="pilot-event-copy">
                <span>{item.text}</span>
                <small>第 {item.turn} 轮</small>
              </span>
              <span>{item.duration === undefined ? "未记录" : `${item.duration} 秒`}</span>
            </button>
          ))}
        </div>
        {selected && (
          <SidePanel
            title="事件详情"
            close={() => {
              onSelect(undefined);
              list.current?.querySelector<HTMLButtonElement>(`[data-event="${focused || selected.id}"]`)?.focus();
            }}
          >
            <div className="pilot-event-detail">
              <div className="pilot-event-kind" data-kind={selected.kind}>
                {label[selected.kind]} · 第 {selected.turn} 轮
              </div>
              <dl>
                <dt>时间</dt>
                <dd>{clock(selected.at)}</dd>
                <dt>耗时</dt>
                <dd>{selected.duration === undefined ? "未记录" : `${selected.duration} 秒`}</dd>
                {selected.kind === "tool" ? (
                  <>
                    <dt>操作</dt>
                    <dd>{selected.text}</dd>
                    {selected.command && (
                      <>
                        <dt>命令与参数</dt>
                        <dd>
                          <code>{selected.command}</code>
                        </dd>
                      </>
                    )}
                    <dt>执行结果</dt>
                    <dd>{selected.result || "未记录"}</dd>
                    {selected.command && (
                      <>
                        <dt>退出码</dt>
                        <dd>{selected.exitCode ?? "未记录"}</dd>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <dt>{selected.kind === "reply" ? "本轮回答" : selected.kind === "user" ? "本条输入" : "详情"}</dt>
                    <dd>{selected.text}</dd>
                  </>
                )}
              </dl>
            </div>
          </SidePanel>
        )}
      </div>
    </section>
  );
}
