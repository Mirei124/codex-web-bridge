import { conversationImageCountLimit } from "@cwb/runtime-core";
import { MessageNotice } from "../components/ui/message";
import { acceptClientImages, ComposerImageButton, ComposerImages } from "./conversation-images/view";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { GroupMember, GroupPathReference } from "@cwb/runtime-core";
import { AtSign, Plus } from "lucide-react";
import {
  ComposerEditor,
  composerProjection,
  type ComposerEditorHandle,
  type ComposerSuggestion,
} from "../components/composer-editor";
import { ComposerMentionFloating } from "../components/composer-floating";
import { ComposerSendButton, MessageComposer } from "../components/message-composer";
import { AttachmentGroup, AttachmentShelf } from "../components/ui/attachment";
import { Button } from "../components/ui/button";
import { FloatingPanelBody } from "../components/ui/floating-panel";
import { IconButton } from "../components/ui/icon-button";
import { Input } from "../components/ui/input";
import { InputGroupAddon } from "../components/ui/input-group";
import { TruncatedButton } from "../components/ui/truncated-button";
import { ReferenceAttachment } from "./path-references/mention";
import { GroupKnowledgePicker, GroupKnowledgeReferences } from "./group-knowledge-picker";
import { useGroupPathPicker } from "./group-path-picker";
import { groupPathKey, type GroupMessageDraft } from "./groups-client";

type Scope = "people" | "paths";

export function GroupComposer({
  bridge,
  instanceId,
  groupId,
  members,
  memberName,
  memberLabel,
  draft,
  update,
  submit,
  checkMessage,
  disabled,
  stale,
  controlsLocked,
  editorRef,
  quote,
  settings,
  activity,
  attachments,
  preparePresentation,
  paused,
}: {
  bridge: DesktopBridge;
  instanceId?: string;
  groupId: string;
  members: readonly GroupMember[];
  memberName(member: GroupMember): string;
  memberLabel(member: GroupMember): string;
  draft: GroupMessageDraft;
  update(draft: GroupMessageDraft): void;
  submit(): void;
  checkMessage(): void;
  disabled?: boolean;
  stale: readonly string[];
  controlsLocked?: boolean;
  editorRef: Ref<ComposerEditorHandle>;
  quote?: ReactNode;
  settings?: ReactNode;
  activity?: ReactNode;
  attachments?: ReactNode;
  preparePresentation?: () => Promise<() => void>;
  paused?: boolean;
}) {
  const id = useId();
  const [suggestion, setSuggestion] = useState<ComposerSuggestion>();
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [scope, setScope] = useState<Scope>("people");
  const [index, setIndex] = useState(0);
  const editor = useRef<ComposerEditorHandle | null>(null);
  const nextPaths = useRef<GroupPathReference[] | undefined>(undefined);
  const remembered = useRef<{ query: string; start: number } | undefined>(undefined);
  const pathPicker = useGroupPathPicker(
    bridge,
    instanceId,
    groupId,
    members,
    scope === "paths" ? suggestion?.query : undefined,
  );
  const query = suggestion?.query.trim().toLocaleLowerCase() ?? "";
  const pathsFull = draft.paths.length >= 20;
  const choices =
    scope === "people"
      ? members
          .filter((member) => memberName(member).toLocaleLowerCase().includes(query))
          .map((member) => ({
            key: member.id,
            label: `@ ${memberName(member)}`,
            run: () => {
              const label = memberLabel(member);
              editor.current?.insertToken({ kind: "member", id: member.id, label }, suggestion);
            },
          }))
      : pathPicker.entries
          .filter(
            (entry) => !pathsFull || draft.paths.some((previous) => groupPathKey(previous) === groupPathKey(entry)),
          )
          .map((entry) => ({
            key: groupPathKey(entry),
            label: `${entry.kind === "directory" ? "目录" : "文件"} · ${entry.path}`,
            run: () => {
              if (!editor.current) return;
              const key = groupPathKey(entry);
              nextPaths.current = draft.paths.some((previous) => groupPathKey(previous) === key)
                ? draft.paths
                : [...draft.paths, entry];
              editor.current.insertToken({ kind: "path", id: key, label: entry.path }, suggestion);
              nextPaths.current = undefined;
            },
          }));
  const sources =
    scope === "paths"
      ? members.map((member) => ({
          key: `source:${member.id}`,
          label: `查找 ${memberName(member)} 的目录`,
          selected: member.id === pathPicker.member?.id,
          run: () => pathPicker.choose(member.id),
        }))
      : [];
  const everyone =
    scope === "people" && members.length > 0 && ("所有人".includes(query) || "all".includes(query))
      ? [
          {
            key: "everyone:all",
            label: "@ 所有人",
            run: () => editor.current?.insertToken({ kind: "everyone", id: "", label: "所有人" }, suggestion),
          },
        ]
      : [];
  const options: { key: string; label: string; run(): void; selected?: boolean }[] = [
    ...sources,
    ...choices,
    ...everyone,
  ];
  const activeIndex = Math.min(index, options.length - 1);

  const setEditor = useRef((value: ComposerEditorHandle | null) => {
    editor.current = value;
    setAnchor(value?.element());
  });
  useLayoutEffect(() => {
    if (typeof editorRef === "function") {
      editorRef(editor.current);
      return () => {
        editorRef(null);
      };
    }
    if (editorRef) {
      editorRef.current = editor.current;
      return () => {
        if (editorRef.current === editor.current) editorRef.current = null;
      };
    }
  }, [anchor, editorRef]);

  const changeScope = (value: Scope) => {
    setScope(value);
    setIndex(0);
  };
  const close = (restore: boolean) => {
    editor.current?.closeSuggestion();
    setSuggestion(undefined);
    if (restore) editor.current?.focus();
  };
  const open = (value: Scope) => {
    if (suggestion) {
      changeScope(value);
      editor.current?.focus();
      return;
    }
    if (!editor.current) return;
    changeScope(value);
    setSuggestion({ query: "", range: editor.current.selection(), synthetic: true });
  };
  const writable = !controlsLocked && !draft.unknown && !draft.sending;
  const editable = !draft.unknown && !draft.sending;
  useEffect(() => {
    if (!writable) {
      editor.current?.closeSuggestion();
      setSuggestion(undefined);
    }
  }, [writable]);
  useEffect(() => {
    setSuggestion(undefined);
  }, [draft.id]);
  const projectedPaths = draft.document ? composerProjection(draft.document).paths : new Set<string>();
  const extraPaths = draft.paths.filter((path) => !projectedPaths.has(groupPathKey(path)));
  const suggestionKey = (event: KeyboardEvent) => {
    if (!suggestion) return false;
    if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      changeScope(event.key === "ArrowLeft" ? "people" : "paths");
    } else if (event.key === "Escape") close(suggestion.synthetic === true);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (options.length) {
        const next =
          (Math.max(0, activeIndex) + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
        setIndex(next);
        anchor?.ownerDocument.getElementById(`${id}-${next}`)?.scrollIntoView?.({ block: "nearest" });
      }
    } else if (event.key === "Enter" && !event.shiftKey) options[activeIndex]?.run();
    else return false;
    event.preventDefault();
    return true;
  };

  const [imageError, setImageError] = useState<{ draftId: string; message: string }>();
  const addImages = (files: Iterable<File>) => {
    if (!editable) return;
    const message = acceptClientImages(files, (values) => {
      const next = [...(draft.images ?? []), ...values.filter((image) => image.kind === "upload")];
      update({ ...draft, images: next.slice(0, conversationImageCountLimit) });
      return next.length <= conversationImageCountLimit;
    });
    setImageError(message ? { draftId: draft.id, message } : undefined);
  };
  return (
    <MessageComposer
      aria-label="发送群消息"
      activity={activity ?? null}
      onDragOver={(event) => {
        if (editable && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDropCapture={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        addImages(event.dataTransfer.files);
      }}
      onPasteCapture={(event) => {
        if (!event.clipboardData.files?.length) return;
        if (!event.clipboardData.getData("text/plain")) event.preventDefault();
        addImages(event.clipboardData.files);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {quote}
      <ComposerEditor
        key={draft.id}
        label="群消息"
        placeholder="输入消息，使用 @ 提及成员"
        document={draft.document}
        disabled={!editable}
        handle={setEditor.current}
        controls={suggestion ? id : undefined}
        activeOption={suggestion && activeIndex >= 0 ? `${id}-${activeIndex}` : undefined}
        onDocument={(document) => {
          if (!editable) return;
          const projection = composerProjection(document);
          const knownPaths = new Map((draft.pathCatalog ?? []).map((path) => [groupPathKey(path), path]));
          for (const path of nextPaths.current ?? draft.paths) knownPaths.set(groupPathKey(path), path);
          const paths = [...knownPaths.values()].filter((path) => {
            const key = groupPathKey(path);
            return projection.paths.has(key) || extraPaths.some((existing) => groupPathKey(existing) === key);
          });
          if (suggestion?.synthetic) setSuggestion(undefined);
          update({
            ...draft,
            document,
            text: projection.text,
            mentions: projection.mentions,
            paths,
            pathCatalog: [...knownPaths.values()],
          });
        }}
        onSubmit={submit}
        onSuggestion={(value) => {
          if (!value || !writable) {
            remembered.current = undefined;
            setSuggestion((previous) => (previous?.synthetic ? previous : undefined));
            return;
          }
          const previous = remembered.current;
          if (!previous || previous.start !== value.range.from) {
            changeScope("people");
          } else if (previous.query !== value.query) setIndex(0);
          remembered.current = { query: value.query, start: value.range.from };
          setSuggestion(value);
        }}
        onSuggestionKey={suggestionKey}
      />
      {suggestion && anchor && writable && (
        <ComposerMentionFloating anchor={anchor} preparePresentation={preparePresentation} close={close}>
          <FloatingPanelBody
            id={id}
            role="group"
            aria-label="群成员与文件路径"
            onMouseDown={(event) => {
              if ((event.target as Element).closest("button")) event.preventDefault();
            }}
          >
            {suggestion.synthetic && (
              <Input
                type="search"
                autoFocus
                aria-label="查找成员或文件"
                maxLength={256}
                value={suggestion.query}
                onChange={(event) => {
                  setSuggestion({ ...suggestion, query: event.target.value });
                  setIndex(0);
                }}
                onKeyDown={(event) => {
                  if (!event.nativeEvent.isComposing && event.keyCode !== 229) suggestionKey(event.nativeEvent);
                }}
              />
            )}
            <div className="flex gap-1" role="group" aria-label="提及范围">
              <Button
                type="button"
                size="sm"
                variant={scope === "people" ? "secondary" : "ghost"}
                aria-pressed={scope === "people"}
                onClick={() => changeScope("people")}
              >
                成员
              </Button>
              <Button
                type="button"
                size="sm"
                variant={scope === "paths" ? "secondary" : "ghost"}
                aria-pressed={scope === "paths"}
                onClick={() => changeScope("paths")}
              >
                文件与目录
              </Button>
            </div>
            <div role="group" aria-label={scope === "people" ? "群成员" : "按成员工作目录查找"}>
              {options.map((option, position) => (
                <TruncatedButton
                  key={option.key}
                  id={`${id}-${position}`}
                  variant={position === activeIndex ? "secondary" : "ghost"}
                  description={option.label}
                  aria-pressed={option.selected}
                  onClick={option.run}
                >
                  {option.label}
                </TruncatedButton>
              ))}
              {scope === "paths" && pathPicker.loading && <p role="status">正在查找路径…</p>}
              {scope === "paths" && pathPicker.error && <p role="status">无法读取所选成员的工作目录。</p>}
              {scope === "paths" && pathPicker.partial && <p role="status">仅显示部分路径，可以输入更具体的名称。</p>}
              {scope === "paths" &&
                pathPicker.member &&
                !pathPicker.loading &&
                !pathPicker.error &&
                !choices.length && <p role="status">{pathsFull ? "最多添加 20 条路径。" : "没有匹配路径。"}</p>}
              {scope === "people" && !options.length && <p role="status">没有匹配的成员。</p>}
            </div>
          </FloatingPanelBody>
        </ComposerMentionFloating>
      )}
      {stale.length > 0 && <p role="status">请先移除已离群成员的提及，再发送。</p>}
      {extraPaths.length > 0 && (
        <AttachmentShelf>
          <AttachmentGroup asChild>
            <ul aria-label="群消息路径引用">
              {extraPaths.map((entry) => {
                const target = members.find(
                  ({ id, conversationId }) => id === entry.memberId && conversationId === entry.conversationId,
                );
                return (
                  <ReferenceAttachment
                    key={groupPathKey(entry)}
                    label={`${entry.kind === "directory" ? "目录" : "文件"} · ${entry.path} · ${target ? memberName(target) : "原成员会话已变化"}`}
                    removeLabel={`移除路径引用 ${entry.path}`}
                    remove={() => {
                      if (editable)
                        update({
                          ...draft,
                          paths: draft.paths.filter((value) => groupPathKey(value) !== groupPathKey(entry)),
                        });
                    }}
                  />
                );
              })}
            </ul>
          </AttachmentGroup>
        </AttachmentShelf>
      )}
      <GroupKnowledgeReferences
        paths={draft.knowledgeReferences ?? []}
        titles={draft.knowledgeTitles}
        remove={
          editable
            ? (path) =>
                update({
                  ...draft,
                  knowledgeReferences: draft.knowledgeReferences?.filter((value) => value !== path),
                  knowledgeTitles: Object.fromEntries(
                    Object.entries(draft.knowledgeTitles ?? {}).filter(([value]) => value !== path),
                  ),
                })
            : undefined
        }
      />
      {!!draft.images?.length && (
        <AttachmentShelf>
          <ComposerImages
            disabled={!editable}
            controls={{
              values: draft.images,
              remove: (index) =>
                update({ ...draft, images: draft.images?.filter((_, position) => position !== index) }),
              move: (index, direction) => {
                const images = [...draft.images!];
                const target = index + direction;
                if (!images[target]) return;
                [images[index], images[target]] = [images[target]!, images[index]!];
                update({ ...draft, images });
              },
            }}
          />
        </AttachmentShelf>
      )}
      {imageError?.draftId === draft.id && <MessageNotice role="alert">{imageError.message}</MessageNotice>}
      {attachments}
      <InputGroupAddon align="block-end">
        <ComposerImageButton add={addImages} disabled={!editable} />
        <IconButton
          type="button"
          size="icon-sm"
          tooltip
          icon={<Plus aria-hidden />}
          label="添加文件或目录"
          disabled={!writable}
          onClick={() => open("paths")}
        />
        <IconButton
          type="button"
          size="icon-sm"
          tooltip
          icon={<AtSign aria-hidden />}
          label="提及成员或文件"
          disabled={!writable}
          onClick={() => open("people")}
        />
        <GroupKnowledgePicker
          bridge={bridge}
          instanceId={instanceId}
          selected={draft.knowledgeReferences ?? []}
          disabled={!writable}
          update={(knowledgeReferences, title) =>
            update({
              ...draft,
              knowledgeReferences,
              knowledgeTitles: {
                ...draft.knowledgeTitles,
                [knowledgeReferences.at(-1)!]: title,
              },
            })
          }
        />
        {settings}
        <div className="ml-auto">
          {draft.unknown ? (
            <div role="status">
              <p>发送结果未确认，保留原消息身份；核对只读取，不会重发。</p>
              <Button type="button" disabled={controlsLocked} onClick={checkMessage}>
                核对原消息
              </Button>
            </div>
          ) : (
            <ComposerSendButton label="发送群消息" disabled={disabled} />
          )}
        </div>
      </InputGroupAddon>
      {paused && <p role="status">群已暂停，消息仍可发送。</p>}
    </MessageComposer>
  );
}
