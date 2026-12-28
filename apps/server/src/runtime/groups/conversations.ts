import type { Conversation, CreateGroupInput, Group, GroupMember, RuntimeEventEnvelope } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";

interface Options {
  store: RuntimeStorage;
  requireAgent(id: string): void;
  prompt(id: string): { text: string; hash: string };
  register(conversation: Conversation): void;
  emit(event: RuntimeEventEnvelope): void;
  write<T>(operation: () => T): T;
}

export function groupConversations({ store, requireAgent, prompt, register, emit, write }: Options) {
  const freeze = (conversation: Conversation, existing = false): Conversation => {
    if (!existing) requireAgent(conversation.agentId);
    if (store.conversation(conversation.id)) throw new RuntimeServiceError("会话身份已使用，不可复用个人会话。", 409);
    const { text, hash } = prompt(conversation.agentId);
    return { ...conversation, promptSnapshot: { hash, text } };
  };
  const insert = (conversations: Conversation[], bind: () => void) => {
    const events = write(() =>
      store.groups.atomic(() => {
        const created = conversations.map((conversation) => store.createConversation(conversation));
        bind();
        return created;
      }),
    );
    write(() => {
      for (const conversation of conversations) register(conversation);
    });
    for (const event of events) emit(event);
  };
  return {
    preflightCreate(input: CreateGroupInput) {
      for (const member of input.members) {
        requireAgent(member.agentId);
        if (store.conversation(member.conversationId))
          throw new RuntimeServiceError("会话身份已使用，不可复用个人会话。", 409);
      }
    },
    create(input: CreateGroupInput, group: Group, members: readonly GroupMember[], intentHash?: string) {
      if (
        ["id", "agentId", "conversationId"].some(
          (key) =>
            new Set(input.members.map((member) => member[key as "id" | "agentId" | "conversationId"])).size !==
            input.members.length,
        )
      )
        throw new RuntimeServiceError("群成员和专用会话不可重复。", 400);
      const conversations = input.members.map((member) => {
        if (store.groups.member(member.id)) throw new RuntimeServiceError("群成员身份已使用。", 409);
        return freeze({
          id: member.conversationId,
          agentId: member.agentId,
          cwd: member.cwd,
          title: `${input.name} · 群会话`,
        });
      });
      insert(conversations, () =>
        store.groups.create(group, members, intentHash ? { intentHash, avatar: input.avatar } : undefined),
      );
    },
    bindLocal(value: Conversation, bind: () => void, existing?: boolean) {
      insert([freeze(value, existing)], bind);
    },
  };
}
