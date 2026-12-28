import editorStyles from "./composer.module.css";
import { Node, type Editor, type JSONContent } from "@tiptap/core";
import Mention from "@tiptap/extension-mention";
import { EditorContent, useEditor } from "@tiptap/react";
import { exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AtSign, BookOpen, Folder, Plus, Settings2, X } from "lucide-react";
import { InputGroup, InputGroupAddon } from "@/workbench/components/ui/input-group";
import { ComposerSendButton } from "@/workbench/components/message-composer";
import { IconButton } from "@/workbench/components/ui/icon-button";
import { Button } from "@/workbench/components/ui/button";
import { ItemButton } from "@/workbench/components/ui/item";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/workbench/components/ui/dropdown-menu";

const Document = Node.create({ name: "doc", topNode: true, content: "paragraph+" });
const Paragraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  parseHTML: () => [{ tag: "p" }],
  renderHTML: () => ["p", 0],
});
const Text = Node.create({ name: "text", group: "inline" });
const HardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  parseHTML: () => [{ tag: "br" }],
  renderHTML: () => ["br"],
  renderText: () => "\n",
});

export type MentionChoice = { id: string; label: string; keywords?: string; context?: ReactNode };
export type ComposedText = { text: string; recipients: string[]; paths: string[] };
export type GroupDraft = { document?: JSONContent; knowledge: string[]; attachments: string[] };

export function extractComposedText(document?: JSONContent): ComposedText {
  const recipients = new Set<string>();
  const paths = new Set<string>();
  const text =
    document?.content
      ?.map(
        (paragraph) =>
          paragraph.content
            ?.map((node) => {
              if (node.type === "hardBreak") return "\n";
              if (node.type !== "mention") return node.text ?? "";
              const id = node.attrs?.id;
              const label = node.attrs?.label;
              if (typeof id !== "string" || typeof label !== "string") return "";
              if (id.startsWith("path:")) {
                paths.add(id.slice(5));
                return "";
              }
              recipients.add(id);
              return "@" + label;
            })
            .join("") ?? "",
      )
      .join("\n")
      .trim() ?? "";
  return { text, recipients: [...recipients], paths: [...paths] };
}

export type ComposerInsert = { choice?: MentionChoice; focus?: boolean };
type Suggestion = SuggestionProps<MentionChoice, MentionChoice>;

export function GroupComposer({
  draft,
  update,
  send,
  quote,
  clearQuote,
  activity,
  insert,
  choices,
  disabled,
  knowledgeOptions = [],
  settings,
}: {
  draft: GroupDraft;
  update(draft: GroupDraft): void;
  send(content: ComposedText): void;
  choices?: MentionChoice[];
  quote?: ReactNode;
  clearQuote?(): void;
  activity?: ReactNode;
  insert?: ComposerInsert;
  disabled?: boolean;
  knowledgeOptions?: string[];
  settings?: ReactNode;
}) {
  const optionsId = useId();
  const [popup, setPopup] = useState<Suggestion>();
  const [highlight, setHighlight] = useState(0);
  const [focused, setFocused] = useState(false);
  const pending = useRef<Suggestion | undefined>(undefined);
  const active = useRef(0);
  const [scope, setScope] = useState<"people" | "paths">("people");
  const scopeRef = useRef(scope);
  const visible = (suggestion: Suggestion | undefined, current = scopeRef.current) =>
    suggestion?.items.filter(({ id }) => id.startsWith("path:") === (current === "paths")) ?? [];
  const changeScope = (next: "people" | "paths") => {
    scopeRef.current = next;
    setScope(next);
    active.current = 0;
    setHighlight(0);
  };
  const composing = useRef(false);
  const latest = useRef({ choices, disabled, draft, update, send });
  latest.current = { choices, disabled, draft, update, send };
  const select = (position: number) => {
    const result = visible(pending.current)[position];
    if (result) pending.current?.command(result);
  };
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      Document,
      Paragraph,
      Text,
      HardBreak,
      ...(choices
        ? [
            Mention.configure({
              deleteTriggerWithBackspace: true,
              HTMLAttributes: { class: editorStyles.mention },
              suggestion: {
                char: "@",
                allowedPrefixes: null,
                items: ({ query }) => {
                  const term = query.toLocaleLowerCase();
                  return (latest.current.choices ?? []).filter((choice) =>
                    (choice.label + " " + (choice.keywords ?? "")).toLocaleLowerCase().includes(term),
                  );
                },
                render: () => {
                  const display = (value: Suggestion) => {
                    pending.current = value;
                    setPopup(value);
                    active.current = 0;
                    setHighlight(0);
                  };
                  return {
                    onStart: (value) => {
                      changeScope("people");
                      display(value);
                    },
                    onUpdate: (value) => {
                      if (value.query && !visible(value).length && value.items.length) {
                        changeScope(scopeRef.current === "people" ? "paths" : "people");
                      }
                      display(value);
                    },
                    onExit: () => {
                      pending.current = undefined;
                      setPopup(undefined);
                    },
                  };
                },
              },
            }),
          ]
        : []),
    ],
    content: draft.document,
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": "群聊消息",
        "aria-multiline": "true",
        class: editorStyles.editor,
      },
      handleDOMEvents: {
        compositionstart: () => {
          composing.current = true;
          return false;
        },
        compositionend: () => {
          composing.current = false;
          return false;
        },
      },
      handleKeyDown: (view, event) => {
        if (composing.current || view.composing || event.isComposing || event.keyCode === 229) return false;
        const suggestion = pending.current;
        if (suggestion && event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
          changeScope(event.key === "ArrowLeft" ? "people" : "paths");
          return true;
        }
        if (suggestion && ["ArrowUp", "ArrowDown", "Escape", "Enter"].includes(event.key)) {
          if (event.key === "Escape") exitSuggestion(view);
          else if (event.key === "Enter" && !event.shiftKey && visible(suggestion).length) select(active.current);
          else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            const length = visible(suggestion).length;
            if (length) {
              active.current = (active.current + (event.key === "ArrowUp" ? -1 : 1) + length) % length;
              setHighlight(active.current);
            }
          } else if (event.shiftKey) return false;
          event.preventDefault();
          return true;
        }
        if (event.key !== "Enter") return false;
        event.preventDefault();
        if (event.shiftKey) {
          const node = view.state.schema.nodes.hardBreak.create();
          view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
        } else if (!event.repeat && !event.altKey && !event.metaKey && !event.ctrlKey) submit(editorRef.current);
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      const current = latest.current;
      current.update({ ...current.draft, document: editor.getJSON() });
    },
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  function submit(current: Editor | null) {
    if (!current || latest.current.disabled || composing.current || current.view.composing) return;
    const content = extractComposedText(current.getJSON());
    const state = latest.current;
    if (!content.text && !state.draft.attachments.length && !state.draft.knowledge.length) return;
    state.send(content);
    current.commands.clearContent(false);
    state.update({ document: undefined, attachments: [], knowledge: [] });
  }

  useEffect(() => {
    if (!editor || !insert) return;
    const action = editor.chain().focus("end");
    if (insert.choice)
      action.insertContent([
        { type: "mention", attrs: insert.choice },
        { type: "text", text: " " },
      ]);
    action.run();
  }, [editor, insert]);

  useEffect(() => {
    if (!editor) return;
    const input = editor.view.dom;
    if (popup) {
      input.setAttribute("aria-controls", optionsId);
      if (visible(popup, scope).length) input.setAttribute("aria-activedescendant", `${optionsId}-${highlight}`);
      document.getElementById(`${optionsId}-${highlight}`)?.scrollIntoView?.({ block: "nearest" });
    } else {
      input.removeAttribute("aria-controls");
      input.removeAttribute("aria-activedescendant");
    }
  }, [editor, popup, highlight, optionsId, scope]);
  const draftText = extractComposedText(draft.document);
  const hasContent = !!(draftText.text || draft.attachments.length || draft.knowledge.length);
  const addKnowledge = (entry: string) => update({ ...draft, knowledge: [...new Set([...draft.knowledge, entry])] });
  return (
    <form
      className="relative mx-auto grid w-full max-w-3xl min-w-0 gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        submit(editor);
      }}
    >
      {popup && (
        <div className="absolute start-0 bottom-full z-[var(--floating-panel-layer)] mb-2 max-h-54 w-full max-w-[var(--floating-panel-width)] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground">
          <div className="flex gap-1" role="group" aria-label="提及范围">
            <Button
              type="button"
              size="sm"
              variant={scope === "people" ? "secondary" : "ghost"}
              aria-pressed={scope === "people"}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => changeScope("people")}
            >
              成员
            </Button>
            <Button
              type="button"
              size="sm"
              variant={scope === "paths" ? "secondary" : "ghost"}
              aria-pressed={scope === "paths"}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => changeScope("paths")}
            >
              文件
            </Button>
          </div>
          <div id={optionsId} role="listbox" aria-label={scope === "people" ? "成员" : "文件路径"}>
            {!visible(popup, scope).length && <p className="p-2 text-xs text-muted-foreground">没有匹配的成员或路径</p>}
            {visible(popup, scope).map((choice, index) => (
              <ItemButton
                size="compact"
                id={`${optionsId}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === highlight}
                data-selected={index === highlight || undefined}
                key={choice.id}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(index)}
              >
                {choice.context ?? (choice.id.startsWith("path:") && <Folder className="size-4 shrink-0" />)}
                <span className="min-w-0 truncate">{choice.label}</span>
                {choice.id.startsWith("path:") && (
                  <span className="ms-auto shrink-0 text-xs text-muted-foreground">私有路径</span>
                )}
              </ItemButton>
            ))}
          </div>
        </div>
      )}
      <div className="relative isolate grid min-w-0">
        {activity && (
          <div className="relative z-0 -mb-[var(--input-group-radius)] rounded-t-[var(--input-group-radius)] bg-muted pb-[var(--input-group-radius)]">
            {activity}
          </div>
        )}
        <InputGroup className="z-1 min-w-0">
          {(quote || draft.attachments.length > 0 || draft.knowledge.length > 0) && (
            <div className="flex w-full min-w-0 flex-wrap items-center gap-1 px-2 pt-1">
              {quote && (
                <div className="flex min-w-0 max-w-full items-center gap-1">
                  {quote}
                  <IconButton label="移除引用" icon={<X />} size="icon-sm" onClick={clearQuote} />
                </div>
              )}
              {draft.attachments.map((item) => (
                <span key={item} className="flex items-center gap-1 text-xs">
                  {item}
                  <IconButton
                    label={`移除附件 ${item}`}
                    icon={<X />}
                    size="icon-sm"
                    onClick={() =>
                      update({ ...draft, attachments: draft.attachments.filter((entry) => entry !== item) })
                    }
                  />
                </span>
              ))}
              {draft.knowledge.map((entry) => (
                <span key={entry} className="flex items-center gap-1 text-xs">
                  {entry}
                  <IconButton
                    label={`移除知识引用 ${entry}`}
                    icon={<X />}
                    size="icon-sm"
                    onClick={() => update({ ...draft, knowledge: draft.knowledge.filter((item) => item !== entry) })}
                  />
                </span>
              ))}
            </div>
          )}
          <div className="relative w-full min-w-0">
            {!focused && !draft.document?.content?.some((item) => item.content?.length) && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute start-3 top-2 text-sm text-muted-foreground"
              >
                {disabled ? "当前群聊暂不可发送" : "发送群消息，输入 @ 选择成员或路径"}
              </span>
            )}
            <EditorContent editor={editor} className="min-h-[var(--multiline-min-height)] w-full min-w-0" />
          </div>
          <InputGroupAddon align="block-end" className="w-full justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label="添加附件" icon={<Plus />} size="icon-sm" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    onSelect={() =>
                      update({ ...draft, attachments: [...new Set([...draft.attachments, "布局截图.png"])] })
                    }
                  >
                    添加示例附件
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {choices && (
                <IconButton
                  label="提及成员或路径"
                  icon={<AtSign />}
                  size="icon-sm"
                  tooltip
                  onClick={() => editor?.chain().focus().insertContent("@").run()}
                />
              )}
              {!!knowledgeOptions.length && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton label="引用知识库" icon={<BookOpen />} size="icon-sm" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {knowledgeOptions.map((entry) => (
                      <DropdownMenuItem key={entry} onSelect={() => addKnowledge(entry)}>
                        {entry}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {settings && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton label="群聊发送设置" icon={<Settings2 />} size="icon-sm" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">{settings}</DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            <ComposerSendButton label="发送" disabled={disabled || !hasContent} />
          </InputGroupAddon>
        </InputGroup>
      </div>
    </form>
  );
}
