import type { ConversationImageData, ConversationImageUpload } from "@cwb/runtime-core";
import type { RemoteTarget } from "./remotes.js";

export interface ConversationImageUploadTarget extends ConversationImageUpload {
  remote?: RemoteTarget;
}

export interface ConversationImageHistoryTarget {
  conversationId: string;
  executionId: string;
  id: string;
  remote?: RemoteTarget;
}

export interface ConversationImageBridge {
  uploadConversationImage(input: ConversationImageUploadTarget): Promise<{ id: string }>;
  conversationImage(input: ConversationImageHistoryTarget): Promise<ConversationImageData>;
}
