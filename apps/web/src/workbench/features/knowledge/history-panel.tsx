import { useEffect, useId, useState } from "react";
import type {
  KnowledgeHistoryRequest,
  KnowledgeTrashEntry,
  KnowledgeVersion,
  KnowledgeVersionInfo,
} from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { errorMessage } from "../../client";
import type { KnowledgeClient } from "./client";

const recognize = (info: KnowledgeVersionInfo) =>
  `${info.id}.md · ${new Date(info.at).toLocaleString()} · ${info.actor === "external" ? "外部观察" : info.actor === "agent" ? `Agent ${info.agentId}` : "用户"}`;
const stem = (path: string) => path.trim().replace(/\.md$/, "");

interface Props {
  client: KnowledgeClient;
  ready: boolean;
  current?: { key: string; id: string; version: string };
  close(): void;
}

export function KnowledgeHistoryPanel({ client, ready, current, close }: Props) {
  const id = useId();
  const [trash, setTrash] = useState<KnowledgeTrashEntry[]>();
  const [versions, setVersions] = useState<KnowledgeVersionInfo[]>();
  const [entry, setEntry] = useState<KnowledgeTrashEntry>();
  const [preview, setPreview] = useState<KnowledgeVersion>();
  const [selected, select] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [destination, setDestination] = useState("");
  const [originalPath, setOriginalPath] = useState(false);
  const [pins, setPins] = useState(false);
  const [confirmation, confirm] =
    useState<Extract<KnowledgeHistoryRequest, { action: "delete" | "purge" | "clear" }>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const target = current ?? (entry && { key: entry.key, version: entry.last.version, id: entry.last.id });
  const run = async (input: KnowledgeHistoryRequest) => {
    if (!ready || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await client.history(input);
      if (result.trash) setTrash(result.trash);
      if (result.history) setVersions(result.history);
      if (result.version) {
        setPreview(result.version);
        setOriginalPath(false);
        setPins(false);
      }
      if (result.document || input.action === "delete") close();
      if (input.action === "purge") {
        setTrash((list) => list?.filter((item) => item.key !== input.key));
        setEntry(undefined);
        setVersions(undefined);
        setPreview(undefined);
      }
      if (input.action === "clear") {
        setVersions((list) => list?.filter((item) => !input.versions.includes(item.version)));
        if (preview && input.versions.includes(preview.version)) setPreview(undefined);
        select([]);
      }
      confirm(undefined);
    } catch (failure) {
      setError(errorMessage(failure, "知识库历史操作未确认，请重新读取核对。"));
    } finally {
      setBusy(false);
    }
  };
  const currentKey = current?.key;
  useEffect(() => {
    if (!ready) return;
    let active = true;
    setBusy(true);
    setError(undefined);
    void client
      .history(currentKey ? { action: "history", key: currentKey } : { action: "trash" })
      .then(
        (result) => {
          if (!active) return;
          setTrash(result.trash);
          setVersions(result.history);
        },
        (failure) => {
          if (active) setError(errorMessage(failure, "无法读取知识库历史，请刷新重试。"));
        },
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [client, ready, currentKey]);
  const blocked = !ready || busy;
  const keyInput = target && { key: target.key, expectedVersion: target.version };
  return (
    <section className="knowledge-history" aria-labelledby={id}>
      <header className="knowledge-view-actions">
        <h3 id={id}>{current ? "文档版本" : "回收站"}</h3>
        <Button type="button" variant="ghost" onClick={close}>
          关闭
        </Button>
      </header>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {busy && <p role="status">正在处理…</p>}
      {current ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (keyInput && stem(destination))
              void run({ action: "move", ...keyInput, destination: stem(destination) });
          }}
        >
          <Label htmlFor={`${id}-move`}>移动到相对路径</Label>
          <Input
            id={`${id}-move`}
            value={destination}
            onChange={(event) => setDestination(event.target.value)}
            placeholder={`${current.id}.md`}
          />
          <div className="knowledge-view-actions">
            <Button type="submit" disabled={blocked || !stem(destination)}>
              移动文档
            </Button>
            <Button
              type="button"
              variant="outline"

              disabled={blocked}
              onClick={() => keyInput && confirm({ action: "delete", ...keyInput })}
            >
              移入回收站
            </Button>
          </div>
        </form>
      ) : (
        <>
          <Button
            type="button"
            variant="outline"

            disabled={blocked}
            onClick={() => void run({ action: "trash" })}
          >
            {trash ? "重新读取回收站" : "读取回收站"}
          </Button>
          {trash?.length === 0 && <p>回收站为空。</p>}
          {!!trash?.length && (
            <ul className="knowledge-history-list">
              {trash.map((item) => (
                <li key={item.key}>
                  <Button
                    type="button"
                    variant={entry?.key === item.key ? "secondary" : "ghost"}

                    disabled={blocked}
                    onClick={() => {
                      setEntry(item);
                      setVersions(undefined);
                      setPreview(undefined);
                      select([]);
                      setSelecting(false);
                      setDestination("");
                      confirm(undefined);
                    }}
                  >
                    {item.last.title || `${item.last.id}.md`}
                  </Button>
                  {item.last.title && <span className="muted">{item.last.id}.md</span>}
                  <span>
                    {new Date(item.deletedAt).toLocaleString()} ·{" "}
                    {item.deletedBy === "external"
                      ? "外部删除或改名"
                      : item.deletedBy === "agent"
                        ? `Agent ${item.deletedByAgentId}`
                        : "用户删除"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {entry && keyInput && (
            <div className="knowledge-history-restore">
              <Button
                type="button"
                variant="outline"
                disabled={blocked}
                onClick={() => void run({ action: "version", key: entry.key, version: entry.last.version })}
              >
                预览删除前的文档
              </Button>
              <Label htmlFor={`${id}-trash-path`}>恢复位置</Label>
              <Input
                id={`${id}-trash-path`}
                placeholder={`${entry.last.id}.md`}
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
              />
              <p className="field-hint">留空恢复至原路径。原路径被占用时请输入其他位置。</p>
              <Button
                type="button"
                disabled={blocked}
                onClick={() =>
                  void run({
                    action: "restore",
                    ...keyInput,
                    version: entry.last.version,
                    ...(stem(destination) ? { destination: stem(destination) } : {}),
                  })
                }
              >
                恢复文档
              </Button>
              <Button
                type="button"
                variant="outline"

                disabled={blocked}
                onClick={() => confirm({ action: "purge", ...keyInput })}
              >
                永久删除
              </Button>
            </div>
          )}
        </>
      )}
      {target && (
        <Button
          type="button"
          variant="outline"

          disabled={blocked}
          onClick={() => void run({ action: "history", key: target.key })}
        >
          {versions ? "重新读取版本" : "读取版本"}
        </Button>
      )}
      {target && versions && (
        <>
          {!versions.length && <p>没有已保留的快照。</p>}
          {!!versions.length && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSelecting(!selecting);
                select([]);
              }}
            >
              {selecting ? "结束选择" : "选择要清理的版本"}
            </Button>
          )}
          <ul className="knowledge-history-list">
            {versions.map((info) => (
              <li key={info.version}>
                {selecting ? (
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(info.version)}
                      disabled={blocked}
                      onChange={(event) =>
                        select(
                          event.target.checked
                            ? [...selected, info.version]
                            : selected.filter((item) => item !== info.version),
                        )
                      }
                    />
                    选择清理 {recognize(info)}
                  </label>
                ) : (
                  <span>{recognize(info)}</span>
                )}
                <Button
                  type="button"
                  variant="ghost"

                  disabled={blocked}
                  onClick={() => void run({ action: "version", key: target.key, version: info.version })}
                >
                  查看版本
                </Button>
              </li>
            ))}
          </ul>
          {!!selected.length && (
            <Button
              type="button"
              variant="outline"

              disabled={blocked}
              onClick={() => target && confirm({ action: "clear", key: target.key, versions: selected })}
            >
              清理选定快照
            </Button>
          )}
        </>
      )}
      {preview && keyInput && (
        <section className="knowledge-history-restore">
          <Label htmlFor={`${id}-preview`}>{recognize(preview)}</Label>
          <Textarea id={`${id}-preview`} value={preview.text} readOnly rows={10} />
          {current && (
            <label>
              <input
                type="checkbox"
                checked={originalPath}
                onChange={(event) => setOriginalPath(event.target.checked)}
              />{" "}
              同时恢复该版本的路径
            </label>
          )}
          <label>
            <input type="checkbox" checked={pins} onChange={(event) => setPins(event.target.checked)} />{" "}
            同时恢复该版本的固定范围
          </label>
          <Button
            type="button"
            disabled={blocked}
            onClick={() =>
              void run({
                action: "restore",
                ...keyInput,
                version: preview.version,
                pins,
                ...(current && originalPath
                  ? { destination: preview.id }
                  : !current && stem(destination)
                    ? { destination: stem(destination) }
                    : {}),
              })
            }
          >
            恢复此版本
          </Button>
        </section>
      )}
      {confirmation && (
        <div className="knowledge-conflict">
          <p>
            {confirmation.action === "purge"
              ? "永久删除此文档及其全部版本，之后无法恢复。"
              : confirmation.action === "clear"
                ? `永久清理选定的 ${confirmation.versions.length} 个快照。`
                : "移入回收站后可恢复此文档。"}
          </p>
          <Button
            type="button"
            variant="outline"

            disabled={blocked}
            onClick={() => void run(confirmation)}
          >
            确认
            {confirmation.action === "purge" ? "永久删除" : confirmation.action === "clear" ? "清理快照" : "移入回收站"}
          </Button>
          <Button
            type="button"
            variant="ghost"

            disabled={blocked}
            onClick={() => confirm(undefined)}
          >
            取消
          </Button>
        </div>
      )}
    </section>
  );
}
