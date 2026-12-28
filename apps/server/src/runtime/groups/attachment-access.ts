import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GroupAttachmentSource, GroupDelivery, GroupMember, GroupPathReference } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { contextHash } from "./context.js";
import { streamAttachmentBytes, type AttachmentFrame } from "./attachment-files.js";

export interface GroupAttachmentAccess {
  readonly executionId: string;
  readonly attempt: number;
  readonly contextHash: string;
  readonly attachmentIds: readonly string[];
}

export function groupAttachmentDenied() {
  return new RuntimeServiceError("该附件不属于当前有效群投递，或原件暂不可用。", 409);
}

export function groupAttachmentAccess(store: RuntimeStorage, request: GroupAttachmentAccess) {
  const ledger = store.groups;
  const delivery = ledger.deliveryForExecution(request.executionId);
  const member =
    delivery &&
    ledger.memberBinding(
      delivery.memberId,
      delivery.conversationId ?? ledger.member(delivery.memberId)?.conversationId ?? "",
    );
  if (
    !delivery ||
    !member ||
    member.departedAt ||
    delivery.groupId !== member.groupId ||
    !["user-mention", "assistant-router"].includes(delivery.source ?? "user-mention") ||
    delivery.continuation ||
    !["active", "dispatching"].includes(delivery.state) ||
    ledger.member(member.id)?.conversationId !== member.conversationId ||
    !delivery.toolContext ||
    contextHash(delivery.toolContext) !== request.contextHash
  )
    throw groupAttachmentDenied();
  const allowed = store.groupImages.sources(delivery.groupId, delivery.triggerMessageId);
  const sources = request.attachmentIds.map((id) => allowed.find((source) => source.id === id));
  if (
    sources.some((source) => !source) ||
    request.attachmentIds.some((id) => !delivery.toolContext?.attachmentIds?.includes(id))
  )
    throw groupAttachmentDenied();
  return { delivery, member, sources: sources as GroupAttachmentSource[] };
}

export class GroupAttachmentAccessService {
  constructor(
    private readonly options: {
      store: RuntimeStorage;
      knowledge(documentKey: string): string;
      workspace(groupId: string, reference: GroupPathReference): AsyncIterable<AttachmentFrame>;
      localWorkspace(groupId: string, reference: GroupPathReference): string | undefined;
    },
  ) {}

  localPaths(root: string, request: GroupAttachmentAccess) {
    const { delivery, sources } = groupAttachmentAccess(this.options.store, request);
    const parent = join(root, request.executionId);
    let directory: string | undefined;
    const result: { id: string; path: string }[] = [];
    for (const source of sources) {
      try {
        if (source.kind === "workspace") {
          const path = this.options.localWorkspace(delivery.groupId, source.reference);
          if (path) result.push({ id: source.id, path });
        } else {
          const { name, bytes } = this.data(delivery, source);
          if (!directory) {
            mkdirSync(parent, { recursive: true, mode: 0o700 });
            directory = mkdtempSync(join(parent, "local-"));
          }
          const folder = join(directory, source.id);
          mkdirSync(folder, { mode: 0o700 });
          const path = join(folder, name);
          try {
            writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
            result.push({ id: source.id, path });
          } catch {
            rmSync(folder, { recursive: true, force: true });
          }
        }
      } catch {
        // The remaining attachments are independent; the tool can retry this source explicitly.
      }
    }
    return result;
  }

  frames(delivery: GroupDelivery, source: GroupAttachmentSource): AsyncIterable<AttachmentFrame> {
    if (source.kind === "workspace") return this.options.workspace(delivery.groupId, source.reference);
    const { name, bytes } = this.data(delivery, source);
    return streamAttachmentBytes(name, bytes);
  }

  private data(delivery: GroupDelivery, source: Exclude<GroupAttachmentSource, { kind: "workspace" }>) {
    if (source.kind === "knowledge")
      return { name: "知识库文档.md", bytes: Buffer.from(this.options.knowledge(source.documentKey)) };
    const image = this.options.store.groupImages.read({
      groupId: delivery.groupId,
      messageId: delivery.triggerMessageId,
      imageId: source.imageId,
    });
    if (!image) throw groupAttachmentDenied();
    const extension = image.mimeType === "image/jpeg" ? "jpg" : image.mimeType.slice(6);
    return { name: `图片.${extension}`, bytes: image.original };
  }
}
