import { useId, useState } from "react";
import type { Conversation } from "@cwb/runtime-core";
import { NativeSelect } from "../../components/ui/native-select";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { Button } from "../../components/ui/button";
import type { PathReference } from "./paths";

export interface PathReferenceTargets {
  conversations: readonly Conversation[];
  add(conversationId: string, reference: PathReference): boolean;
}

export function TreeReferenceChoice({
  reference,
  targets,
  close,
  added,
}: {
  reference: PathReference;
  targets: PathReferenceTargets;
  close(): void;
  added(conversation: Conversation): void;
}) {
  return (
    <ConversationReferenceChoice
      label="添加路径引用"
      detail={`${reference.kind === "directory" ? "目录" : "文件"} · ${reference.path}`}
      candidates={targets.conversations}
      add={(id) => targets.add(id, reference)}
      close={close}
      added={added}
    />
  );
}

export function ConversationReferenceChoice({
  label,
  detail,
  candidates: conversations,
  add,
  close,
  added,
}: {
  label: string;
  detail: string;
  candidates: readonly Conversation[];
  add(conversationId: string): boolean;
  close(): void;
  added(conversation: Conversation): void;
}) {
  const id = useId();
  const [chosenId, setChosenId] = useState("");
  const [failed, setFailed] = useState(false);
  const candidates = conversations.filter((value) => !value.purpose);
  const chosen = candidates.length === 1 ? candidates[0] : candidates.find((value) => value.id === chosenId);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 py-2 wrap-anywhere" role="group" aria-label={`${label}到会话`}>
      <FieldDescription>{detail}</FieldDescription>
      {candidates.length > 1 ? (
        <>
          <Label htmlFor={id}>同设备目标会话</Label>
          <NativeSelect id={id} value={chosenId} onChange={(event) => setChosenId(event.target.value)}>
            <option value="">请选择会话</option>
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.title ?? candidate.id} · {candidate.cwd}
              </option>
            ))}
          </NativeSelect>
        </>
      ) : chosen ? (
        <FieldDescription>目标会话 · {chosen.title ?? chosen.id}</FieldDescription>
      ) : (
        <p>此设备没有可用的普通会话。</p>
      )}
      {failed && <FormError>未能添加引用，请核对目标会话和草稿可用空间。</FormError>}
      <Button
        type="button"
        size="sm"
        disabled={!chosen}
        onClick={() => {
          if (chosen && add(chosen.id)) added(chosen);
          else setFailed(true);
        }}
      >
        {label}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={close}>
        取消
      </Button>
    </div>
  );
}
