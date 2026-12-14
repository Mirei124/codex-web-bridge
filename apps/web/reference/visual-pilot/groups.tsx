import { useEffect, useState } from "react";
import { Button } from "@/workbench/components/ui/button";
import { OpenInTab } from "./dock";
import { SidePanel } from "./shared";

const members = ["文档助手", "发布助手", "测试助手"];
export const startingGroups = [
  {
    id: "web",
    name: "文档站协作",
    names: members,
    assistant: members[0],
    routing: "仅 @",
    paused: false,
    unread: 0,
    messages: [{ person: members[0], text: "回归记录已补齐。", recipients: [] as string[], paths: [] as string[] }],
  },
  {
    id: "release-group",
    name: "发版复查",
    names: members.slice(1),
    assistant: members[1],
    routing: "助理分派",
    paused: false,
    unread: 1,
    messages: [{ person: members[1], text: "已核对产物摘要。", recipients: [] as string[], paths: [] as string[] }],
  },
];
type GroupDraft = { text: string; mentions: string[]; paths: string[] };
const emptyDraft: GroupDraft = { text: "", mentions: [], paths: [] };

export function Groups({
  offline,
  visible,
  groups,
  setGroups,
  entity,
  openTab,
  onFocus,
}: {
  offline: boolean;
  visible: boolean;
  groups: typeof startingGroups;
  setGroups: React.Dispatch<React.SetStateAction<typeof startingGroups>>;
  entity: string;
  openTab: (id: string, title: string) => void;
  onFocus: (id: string) => void;
}) {
  const [selected, select] = useState(entity || groups[0].id);
  const [drafts, updateDrafts] = useState<Record<string, GroupDraft>>({});
  const [temporary, setTemporary] = useState<GroupDraft>();
  const [settings, setSettings] = useState(false);
  const [openMentions, showMentions] = useState(false);
  const [showPath, setShowPath] = useState(false);
  const group = groups.find((item) => item.id === selected)!;
  const draft = (offline ? temporary : undefined) ?? drafts[selected] ?? emptyDraft;
  useEffect(() => {
    if (!temporary) return;
    if (visible && !offline) updateDrafts((previous) => ({ ...previous, [selected]: temporary }));
    if (!visible || !offline) setTemporary(undefined);
  }, [offline, selected, temporary, visible]);
  const update = (value: Partial<(typeof groups)[number]>) =>
    setGroups((previous) => previous.map((item) => (item.id === group.id ? { ...item, ...value } : item)));
  const patch = (part: Partial<typeof draft>) => {
    const next = { ...draft, ...part };
    if (offline) setTemporary(next);
    else updateDrafts((previous) => ({ ...previous, [selected]: next }));
  };
  const addMention = (person: string) => {
    patch({ mentions: [...new Set([...draft.mentions, person])], text: draft.text.replace(/@[^@\s]*$/, "") });
    showMentions(false);
  };
  const targets = group.paused
    ? []
    : draft.mentions.filter((name) => group.names.includes(name)).length
      ? draft.mentions.filter((name) => group.names.includes(name))
      : group.routing === "助理分派" && group.names.includes(group.assistant)
        ? [group.assistant]
        : [];
  return (
    <section className="pilot-feature-split">
      <nav className="pilot-feature-nav" aria-label="群列表">
        {groups.map((item) => (
          <OpenInTab key={item.id} open={() => openTab(item.id, item.name)}>
            <button
              className="pilot-nav-item pilot-nav-record"
              type="button"
              aria-current={item.id === selected}
              key={item.id}
              onClick={() => {
                setGroups((previous) =>
                  previous.map((group) => (group.id === item.id ? { ...group, unread: 0 } : group)),
                );
                if (item.id !== selected) setTemporary(undefined);
                select(item.id);
                onFocus(item.id);
                showMentions(false);
                setShowPath(false);
              }}
            >
              <strong>
                {item.name} {item.unread ? "· " + item.unread + " 未读" : ""}
              </strong>
              <small>{item.messages.at(-1)?.text || "暂无消息"}</small>
            </button>
          </OpenInTab>
        ))}
      </nav>
      <div className="pilot-content-split">
        <div className="pilot-dialogue">
          <header className="pilot-feature-heading pilot-group-header">
            <div>
              <h2>{group.name}</h2>
              <p>
                {group.names.length} 位成员 · {group.routing}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setSettings(!settings)}>
              群设置
            </Button>
          </header>
          <div className="pilot-reading">
            <div className="pilot-transcript">
              {group.messages.map((message, index) => (
                <article className="pilot-message" key={index}>
                  <div className="pilot-message-byline">{message.person}</div>
                  <div className="pilot-message-body">{message.text}</div>
                  {message.recipients.length > 0 && (
                    <details className="pilot-feedback">
                      <summary>模拟投递 · {message.recipients.join("、")}</summary>
                      {message.recipients.map((name) => (
                        <p key={name}>
                          {name}：{message.paths.length ? message.paths.join("、") : "无路径附件"}
                        </p>
                      ))}
                    </details>
                  )}
                </article>
              ))}
            </div>
          </div>
          <div className="pilot-compose-wrap">
            <form
              className="pilot-composer"
              onSubmit={(event) => {
                event.preventDefault();
                if (offline || !draft.text.trim()) return;
                update({
                  messages: [
                    ...group.messages,
                    { person: "你", text: draft.text.trim(), recipients: targets, paths: [...draft.paths] },
                  ],
                });
                patch(emptyDraft);
                setShowPath(false);
                showMentions(false);
              }}
            >
              <div className="pilot-actions">
                {draft.mentions.map((person) => (
                  <Button
                    key={person}
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => patch({ mentions: draft.mentions.filter((item) => item !== person) })}
                  >
                    @{person} ×
                  </Button>
                ))}
                {draft.paths.map((path) => (
                  <Button
                    key={path}
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => patch({ paths: draft.paths.filter((item) => item !== path) })}
                  >
                    {path} ×
                  </Button>
                ))}
              </div>
              <textarea
                aria-label="群聊草稿"
                placeholder="在群中输入消息，或输入 @ 选择成员"
                value={draft.text}
                onChange={(event) => {
                  patch({ text: event.target.value });
                  showMentions(/@[^\s@]*$/.test(event.target.value));
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing &&
                    event.keyCode !== 229
                  ) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              {openMentions && (
                <div className="pilot-actions" aria-label="提及成员">
                  {group.names.map((name) => (
                    <Button type="button" key={name} variant="outline" size="sm" onClick={() => addMention(name)}>
                      {name}
                    </Button>
                  ))}
                </div>
              )}
              {showPath && (
                <div className="pilot-actions">
                  {["src/routes.ts", "docs/publish.md"].map((path) => (
                    <Button
                      type="button"
                      key={path}
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        patch({ paths: [...new Set([...draft.paths, path])] });
                        setShowPath(false);
                      }}
                    >
                      {path}
                    </Button>
                  ))}
                </div>
              )}
              <div className="pilot-compose-actions">
                <Button type="button" variant="ghost" size="sm" onClick={() => showMentions(!openMentions)}>
                  提及成员
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowPath(!showPath)}>
                  添加路径
                </Button>
                <span className="pilot-fill" />
                <Button size="sm" disabled={offline || !draft.text.trim()}>
                  发送
                </Button>
              </div>
            </form>
            <p className="pilot-muted">
              {offline
                ? "已断线 · 草稿可以编辑"
                : group.paused
                  ? "后续派发暂停，已入队任务继续。"
                  : targets.length
                    ? "将发给 " + targets.join("、") + (draft.paths.length ? "，每人均收到全部路径。" : "")
                    : "只发布到群，不唤醒成员。"}
            </p>
          </div>
        </div>
        {settings && (
          <SidePanel title="群设置" close={() => setSettings(false)}>
            <div className="pilot-feature">
              <label className="pilot-field">
                群名
                <input value={group.name} onChange={(event) => update({ name: event.target.value })} />
              </label>
              <label className="pilot-field">
                分派方式
                <select value={group.routing} onChange={(event) => update({ routing: event.target.value })}>
                  <option>仅 @</option>
                  <option>助理分派</option>
                </select>
              </label>
              {group.routing === "助理分派" && (
                <label className="pilot-field">
                  群助理
                  <select value={group.assistant} onChange={(event) => update({ assistant: event.target.value })}>
                    {group.names.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
              )}
              <h3 className="pilot-feature-title">成员</h3>
              {members.map((name) => (
                <label className="pilot-field" key={name}>
                  <span>
                    {name}
                    <small className="pilot-nav-empty">
                      {name === group.names[0] ? "空闲" : "在线"} ·{" "}
                      {name === "发布助手" ? "~/work/release" : "~/work/docs-site"}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    checked={group.names.includes(name)}
                    onChange={(event) => {
                      const names = event.target.checked
                        ? [...group.names, name]
                        : group.names.filter((item) => item !== name);
                      update({ names, assistant: names.includes(group.assistant) ? group.assistant : names[0] || "" });
                      if (!event.target.checked)
                        patch({ mentions: draft.mentions.filter((person) => person !== name) });
                    }}
                  />
                </label>
              ))}
              <p className="pilot-muted">已用 2 / 50 回合 · 本机示例目录</p>
              <Button variant="outline" onClick={() => update({ paused: !group.paused })}>
                {group.paused ? "继续分派" : "暂停分派"}
              </Button>
            </div>
          </SidePanel>
        )}
      </div>
    </section>
  );
}
