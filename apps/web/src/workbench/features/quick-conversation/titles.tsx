import { Ellipsis } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useWorkbenchClients } from "../../clients-context";
import { WorkbenchIcon } from "../../components/workbench-icon";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import { FieldDescription } from "../../components/ui/field-description";
import { MessageNotice } from "../../components/ui/message";
import { useId, useSyncExternalStore, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Conversation, ConversationTitleInput } from "@cwb/runtime-core";
import { knownRejection } from "../engine-configurations/client";
import { errorMessage } from "../../client";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
interface TitleDraft {
  conversation: Conversation;
  text: string;
  busy: boolean;
  pending?: ConversationTitleInput;
  unknown: boolean;
  checked: boolean;
  latest?: Conversation;
  error?: string;
  version: number;
}
export class ConversationTitlesClient {
  private state: ReadonlyMap<string, TitleDraft> = new Map();
  private listeners = new Set<() => void>();
  private generation = 0;
  constructor(private readonly bridge: Pick<DesktopBridge, "renameConversation" | "snapshot">) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private put(id: string, value: TitleDraft) {
    this.state = new Map(this.state).set(id, value);
    for (const listener of this.listeners) listener();
  }
  reset() {
    this.generation++;
    this.state = new Map();
    for (const listener of this.listeners) listener();
  }
  open(conversation: Conversation) {
    if (this.state.has(conversation.id)) return;
    this.put(conversation.id, {
      conversation,
      text: conversation.title ?? "",
      busy: false,
      unknown: false,
      checked: false,
      version: 0,
    });
  }
  change(id: string, text: string) {
    const d = this.state.get(id);
    if (d && !d.unknown) this.put(id, { ...d, text, version: d.version + 1 });
  }
  close(id: string) {
    const d = this.state.get(id);
    if (d?.busy || d?.unknown) return;
    const next = new Map(this.state);
    next.delete(id);
    this.state = next;
    for (const listener of this.listeners) listener();
  }
  async save(id: string) {
    const d = this.state.get(id);
    if (!d || d.busy || d.unknown || !d.text.trim()) return;
    const generation = this.generation,
      pending = { conversationId: id, expectedRevision: d.conversation.titleRevision ?? 0, title: d.text.trim() };
    this.put(id, { ...d, busy: true, pending, error: undefined, checked: false });
    try {
      const saved = await this.bridge.renameConversation(pending);
      if (generation !== this.generation) return;
      const current = this.state.get(id)!;
      this.put(id, {
        ...current,
        conversation: saved,
        busy: false,
        pending: undefined,
        ...(current.version === d.version ? { text: saved.title ?? "" } : {}),
      });
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.get(id)!;
      const unknown = !knownRejection(error);
      this.put(id, {
        ...current,
        busy: false,
        unknown,
        pending: unknown ? pending : undefined,
        error: errorMessage(error, "名称保存结果未知，请只读核对，不会重发。"),
      });
    }
  }
  async read(id: string) {
    const d = this.state.get(id);
    if (!d || d.busy) return;
    const generation = this.generation,
      version = d.version;
    this.put(id, { ...d, busy: true, checked: false });
    try {
      const snapshot = await this.bridge.snapshot();
      if (generation !== this.generation) return;
      const current = this.state.get(id)!;
      const latest = snapshot.conversations.find((value) => value.id === id && !value.purpose);
      if (!latest) {
        this.put(id, { ...current, busy: false, error: "暂未查到原会话，不能据此认定改名未提交。" });
        return;
      }
      this.put(id, { ...current, busy: false, latest, checked: true, version: Math.max(current.version, version) });
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.get(id)!;
      this.put(id, { ...current, busy: false, error: errorMessage(error, "无法读取最新名称，保留原稿。") });
    }
  }
  adopt(id: string) {
    const d = this.state.get(id);
    if (!d || d.busy || !d.latest || !d.checked) return;
    this.put(id, {
      ...d,
      conversation: d.latest,
      text: d.unknown ? d.text : (d.latest.title ?? ""),
      pending: undefined,
      unknown: false,
      checked: false,
      error: undefined,
      version: d.version + 1,
    });
  }
}
export function RenameConversation({
  client,
  conversation,
  ready,
  menuItems,
  active = true,
  preparePresentation,
}: {
  client: ConversationTitlesClient;
  conversation: Conversation;
  ready: boolean;
  menuItems?: ReactNode;
  active?: boolean;
  preparePresentation?: () => Promise<() => void>;
}) {
  const drafts = useSyncExternalStore(client.subscribe, client.getState),
    d = drafts.get(conversation.id),
    prefix = useId();
  const menu = usePresentationMenu({
    preparePresentation,
    active: active && !d && !!menuItems,
    failureMessage: "无法打开会话菜单，请重试。",
  });
  if (!d && menuItems)
    return (
      <>
        <DropdownMenu modal={false} open={menu.open} onOpenChange={(open) => void menu.changeOpen(open)}>
          <DropdownMenuTrigger asChild>
            <IconButton data-source-invoker label="会话更多操作" icon={<Ellipsis />} disabled={menu.opening} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!ready} onSelect={() => client.open(conversation)}>
              修改名称
            </DropdownMenuItem>
            {menuItems}
          </DropdownMenuContent>
        </DropdownMenu>
        {menu.error && <MessageNotice role="alert">{menu.error}</MessageNotice>}
      </>
    );
  if (!d)
    return (
      <Button
        type="button"
        variant="ghost"

        aria-label="修改名称"
        title="修改名称"
        disabled={!ready}
        onClick={() => client.open(conversation)}
      >
        <WorkbenchIcon name="rename" />
        <span className="rail-label">修改名称</span>
      </Button>
    );
  return (
    <form
      className="flex w-full min-w-0 flex-col gap-2"
      aria-label="修改会话名称"
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229))
          event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void client.save(conversation.id);
      }}
    >
      <Label htmlFor={`${prefix}-name`}>会话名称</Label>
      <Input
        id={`${prefix}-name`}
        name="title"
        autoFocus
        value={d.text}
        maxLength={120}
        required
        readOnly={d.unknown}
        onChange={(event) => client.change(conversation.id, event.target.value)}
      />
      {d.error && <MessageNotice role="alert">{d.error}</MessageNotice>}
      {d.unknown && <FieldDescription>原改名待核对：{d.pending?.title}。保存已锁定，不会自动重发。</FieldDescription>}
      {d.latest && (
        <FieldDescription>
          最近读取：{d.latest.title ?? "未命名"}（修订{d.latest.titleRevision ?? 0}）
        </FieldDescription>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!ready || d.busy || d.unknown}>
          保存名称
        </Button>
        <Button
          type="button"
          variant="outline"

          disabled={!ready || d.busy}
          onClick={() => void client.read(conversation.id)}
        >
          只读核对名称
        </Button>
        {d.latest && (
          <Button
            type="button"
            variant="outline"

            disabled={d.busy || !d.checked}
            onClick={() => client.adopt(conversation.id)}
          >
            {d.unknown ? "结束核对（不撤销原提交）" : "采用最新名称"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"

          disabled={d.busy || d.unknown}
          onClick={() => client.close(conversation.id)}
        >
          收起改名
        </Button>
      </div>
    </form>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedRenameConversation(
  props: Omit<import("react").ComponentProps<typeof RenameConversation>, "client">,
) {
  const { titlesClient } = useWorkbenchClients();
  return <RenameConversation {...props} client={titlesClient} />;
}
