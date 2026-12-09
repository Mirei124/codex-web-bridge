import type { StoredExecution } from "@cwb/runtime-core";
import type { QuickConversationClient } from "../quick-conversation/client";
import { absoluteReference } from "../path-references/paths";
import type { DraftImage } from "./draft";
import type { ComposerImageControls, ReadConversationImage } from "./view";

export function sourceImageControls(
  drafts: QuickConversationClient,
  instanceId: string,
  conversation: { id: string; cwd: string },
  read: ReadConversationImage | undefined,
  cancel: (execution: StoredExecution) => Promise<StoredExecution>,
): ComposerImageControls {
  const { id, cwd } = conversation;
  return {
    values: drafts.messageDraft(instanceId, id).images,
    add: (images) => drafts.addSourceImages(instanceId, id, images),
    remove: (index, asPath) => drafts.removeSourceImage(instanceId, id, index, asPath),
    move: (index, direction) => drafts.moveSourceImage(instanceId, id, index, direction),
    read,
    recover: async (execution) => {
      const original = drafts.messageDraft(instanceId, id);
      if (original.text || original.references.length || original.images.length || original.knowledgeReferences.length)
        throw Error("当前会话已有草稿，请先保存其内容并清空，再取回原图片消息。");
      const stopped = execution.status === "cancelled" ? execution : await cancel(execution);
      if (
        stopped.id !== execution.id ||
        stopped.conversationId !== id ||
        stopped.attempts !== 0 ||
        stopped.status !== "cancelled"
      )
        throw Error("无法确认原消息从未启动，请核对原执行。");
      const images: DraftImage[] = (execution.images ?? []).map((image) =>
        image.kind === "upload"
          ? { kind: "upload", id: image.id, uploaded: true, historyExecutionId: execution.id }
          : {
              kind: "workspace",
              path: image.path,
              reference: absoluteReference(
                { conversationId: id, root: cwd, cwd, scopeId: "" },
                { path: image.path, kind: "file" },
              ),
            },
      );
      if (
        !drafts.restoreSourceImages(
          instanceId,
          id,
          original.revision,
          execution.input,
          images,
          execution.knowledgeReferences,
        )
      )
        throw Error("草稿已有修改。原图片消息仍可从历史取回。");
    },
  };
}
