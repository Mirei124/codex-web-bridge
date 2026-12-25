import { useEffect, useId, useState, useSyncExternalStore } from "react";
import {
  isKnowledgeHistoryRead,
  type KnowledgeHistoryRequest,
  type KnowledgeTrashEntry,
  type KnowledgeVersion,
  type KnowledgeVersionInfo,
} from "@cwb/runtime-core";
import { PanelHeader } from "../../components/ui/panel";
import { Field } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { Confirmation, ConfirmationActions } from "../../components/ui/confirmation";
import { Checkbox } from "../../components/ui/checkbox";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../../components/ui/item";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { errorMessage } from "../../client";
import { KnowledgeHistoryOutcomeUnknown, type KnowledgeClient } from "./client";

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
  const { unknownHistory } = useSyncExternalStore(client.subscribe, client.getState);
  const pending = target
    ? unknownHistory.get(target.key)
    : [...unknownHistory.values()].find((item) => item.source === "trash");
  useEffect(() => {
    if (pending) confirm(undefined);
  }, [pending]);
  const updateTrash = (items: KnowledgeTrashEntry[]) => {
    setTrash(items);
    setEntry((previous) => previous && items.find((item) => item.key === previous.key));
  };
  const run = async (input: KnowledgeHistoryRequest) => {
    if (!ready || busy || (pending && !isKnowledgeHistoryRead(input))) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await client.history(input);
      if (result.trash) updateTrash(result.trash);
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
      if (!(failure instanceof KnowledgeHistoryOutcomeUnknown))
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
          if (result.trash) updateTrash(result.trash);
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
  const writeBlocked = blocked || !!pending;
  const keyInput = target && { key: target.key, expectedVersion: target.version };
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere" aria-labelledby={id}>
      <PanelHeader
        actions={
          <Button type="button" variant="ghost" onClick={close}>
            关闭
          </Button>
        }
      >
        <h3 id={id}>{current ? "文档版本" : "回收站"}</h3>
      </PanelHeader>
      {(pending || error) && (
        <FormError>
          {pending && (
            <span className="block">
              原操作结果未知，请先读取{pending.source === "trash" ? "回收站" : "版本"}核对；不会自动重发。
            </span>
          )}
          {error && <span className="block">{error}</span>}
        </FormError>
      )}
      {busy && <FieldDescription role="status">正在处理…</FieldDescription>}
      {current ? (
        <form
          className="grid min-w-0 grid-cols-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (keyInput && stem(destination))
              void run({ action: "move", ...keyInput, destination: stem(destination) });
          }}
        >
          <Field>
            <Label htmlFor={`${id}-move`}>移动到相对路径</Label>
            <Input
              id={`${id}-move`}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              placeholder={`${current.id}.md`}
            />
          </Field>
          <ConfirmationActions>
            <Button type="submit" disabled={writeBlocked || !stem(destination)}>
              移动文档
            </Button>
            <Button
              type="button"
              variant="outline"

              disabled={writeBlocked}
              onClick={() => keyInput && confirm({ action: "delete", ...keyInput })}
            >
              移入回收站
            </Button>
          </ConfirmationActions>
        </form>
      ) : (
        <>
          <Button
            className="justify-self-start"
            type="button"
            variant="outline"
            disabled={blocked}
            onClick={() => void run({ action: "trash" })}
          >
            {trash ? "重新读取回收站" : "读取回收站"}
          </Button>
          {trash?.length === 0 && <p>回收站为空。</p>}
          {!!trash?.length && (
            <div role="region" aria-label="回收站文档列表" tabIndex={0} className="min-w-0 max-h-64 overflow-auto">
              <ul className="grid min-w-0 grid-cols-1 gap-1">
                {trash.map((item, index) => (
                  <li key={item.key}>
                    <ItemButton
                      size="compact"
                      data-selected={entry?.key === item.key}
                      aria-current={entry?.key === item.key ? "page" : undefined}
                      aria-label={item.last.title || `${item.last.id}.md`}
                      aria-describedby={`${id}-trash-description-${index}`}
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
                      <ItemContent>
                        <ItemTitle title={item.last.title || `${item.last.id}.md`}>
                          {item.last.title || `${item.last.id}.md`}
                        </ItemTitle>
                        <div id={`${id}-trash-description-${index}`} className="grid min-w-0 grid-cols-1 gap-1">
                          {item.last.title && (
                            <ItemDescription>
                              <span className="truncate" title={`${item.last.id}.md`}>
                                {item.last.id}.md
                              </span>
                            </ItemDescription>
                          )}
                          <ItemDescription>
                            {new Date(item.deletedAt).toLocaleString()} ·{" "}
                            {item.deletedBy === "external"
                              ? "外部删除或改名"
                              : item.deletedBy === "agent"
                                ? `Agent ${item.deletedByAgentId}`
                                : "用户删除"}
                          </ItemDescription>
                        </div>
                      </ItemContent>
                    </ItemButton>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {entry && keyInput && (
            <div className="grid min-w-0 grid-cols-1 gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={blocked}
                onClick={() => void run({ action: "version", key: entry.key, version: entry.last.version })}
              >
                预览删除前的文档
              </Button>
              <Field>
                <Label htmlFor={`${id}-trash-path`}>恢复位置</Label>
                <Input
                  id={`${id}-trash-path`}
                  placeholder={`${entry.last.id}.md`}
                  value={destination}
                  aria-describedby={`${id}-trash-help`}
                  onChange={(event) => setDestination(event.target.value)}
                />
                <FieldDescription id={`${id}-trash-help`}>
                  留空恢复至原路径。原路径被占用时请输入其他位置。
                </FieldDescription>
              </Field>
              <ConfirmationActions>
                <Button
                  type="button"
                  disabled={writeBlocked}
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

                  disabled={writeBlocked}
                  onClick={() => confirm({ action: "purge", ...keyInput })}
                >
                  永久删除
                </Button>
              </ConfirmationActions>
            </div>
          )}
        </>
      )}
      {target && (
        <Button
          className="justify-self-start"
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
              className="justify-self-start"
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSelecting(!selecting);
                select([]);
              }}
            >
              {selecting ? "结束选择" : "选择要清理的版本"}
            </Button>
          )}
          <div role="region" aria-label="文档版本列表" tabIndex={0} className="min-w-0 max-h-64 overflow-auto">
            <ul className="grid min-w-0 grid-cols-1 gap-2">
              {versions.map((info, index) => (
                <li key={info.version} className="flex min-w-0 flex-wrap items-center gap-2">
                  {selecting ? (
                    <div className="relative flex min-w-0 flex-1 items-center gap-2">
                      <Checkbox
                        id={`${id}-version-${index}`}
                        checked={selected.includes(info.version)}
                        disabled={blocked}
                        onCheckedChange={(checked) =>
                          select(
                            checked === true
                              ? [...selected, info.version]
                              : selected.filter((item) => item !== info.version),
                          )
                        }
                      />
                      <Label htmlFor={`${id}-version-${index}`} className="min-w-0 wrap-anywhere">
                        选择清理 {recognize(info)}
                      </Label>
                    </div>
                  ) : (
                    <ItemContent>
                      <ItemTitle title={`${info.id}.md`}>{info.id}.md</ItemTitle>
                      <ItemDescription>
                        {new Date(info.at).toLocaleString()} ·{" "}
                        {info.actor === "external"
                          ? "外部观察"
                          : info.actor === "agent"
                            ? `Agent ${info.agentId}`
                            : "用户"}
                      </ItemDescription>
                    </ItemContent>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={blocked}
                    onClick={() => void run({ action: "version", key: target.key, version: info.version })}
                  >
                    查看版本
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          {!!selected.length && (
            <Button
              className="justify-self-start"
              type="button"
              variant="outline"

              disabled={writeBlocked}
              onClick={() => target && confirm({ action: "clear", key: target.key, versions: selected })}
            >
              清理选定快照
            </Button>
          )}
        </>
      )}
      {preview && keyInput && (
        <section className="grid min-w-0 grid-cols-1 gap-2">
          <Label htmlFor={`${id}-preview`}>{recognize(preview)}</Label>
          <Textarea variant="mono" id={`${id}-preview`} value={preview.text} readOnly rows={10} />
          {current && (
            <div className="relative flex items-center gap-2">
              <Checkbox
                id={`${id}-restore-path`}
                checked={originalPath}
                disabled={blocked}
                onCheckedChange={(checked) => setOriginalPath(checked === true)}
              />
              <Label htmlFor={`${id}-restore-path`}>同时恢复该版本的路径</Label>
            </div>
          )}
          <div className="relative flex items-center gap-2">
            <Checkbox
              id={`${id}-restore-pins`}
              checked={pins}
              disabled={blocked}
              onCheckedChange={(checked) => setPins(checked === true)}
            />
            <Label htmlFor={`${id}-restore-pins`}>同时恢复该版本的固定范围</Label>
          </div>
          <Button
            className="justify-self-start"
            type="button"
            disabled={writeBlocked}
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
        <Confirmation>
          <p>
            {confirmation.action === "purge"
              ? "永久删除此文档及其全部版本，之后无法恢复。"
              : confirmation.action === "clear"
                ? `永久清理选定的 ${confirmation.versions.length} 个快照。`
                : "移入回收站后可恢复此文档。"}
          </p>
          <ConfirmationActions>
            <Button type="button" variant="destructive" disabled={writeBlocked} onClick={() => void run(confirmation)}>
              确认
              {confirmation.action === "purge"
                ? "永久删除"
                : confirmation.action === "clear"
                  ? "清理快照"
                  : "移入回收站"}
            </Button>
            <Button
              type="button"
              variant="ghost"

              disabled={blocked}
              onClick={() => confirm(undefined)}
            >
              取消
            </Button>
          </ConfirmationActions>
        </Confirmation>
      )}
    </section>
  );
}
