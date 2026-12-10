import { useId, useState } from "react";
import type { Conversation } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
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
    <div className="path-reference-choice" role="group" aria-label={`${label}到会话`}>
      <p>{detail}</p>
      {candidates.length > 1 ? (
        <>
          <label htmlFor={id}>同设备目标会话</label>
          <select id={id} value={chosenId} onChange={(event) => setChosenId(event.target.value)}>
            <option value="">请选择会话</option>
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.title ?? candidate.id} · {candidate.cwd}
              </option>
            ))}
          </select>
        </>
      ) : chosen ? (
        <p>目标会话 · {chosen.title ?? chosen.id}</p>
      ) : (
        <p>此设备没有可用的普通会话。</p>
      )}
      {failed && <p role="alert">未能添加引用，请核对目标会话和草稿可用空间。</p>}
      <Button
        htmlType="button"
        size="small"
        disabled={!chosen}
        onClick={() => {
          if (chosen && add(chosen.id)) added(chosen);
          else setFailed(true);
        }}
      >
        {label}
      </Button>
      <Button htmlType="button" size="small" theme="borderless" type="tertiary" onClick={close}>
        取消
      </Button>
    </div>
  );
}
