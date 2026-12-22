import { useRef, useState, type ReactNode } from "react";
import type { Conversation, ConversationProjectInput, Project } from "@cwb/runtime-core";
import { FormError } from "../../components/ui/status";
import { Button } from "../../components/ui/button";
import { DropdownMenuItem } from "../../components/ui/dropdown-menu";
import { errorMessage } from "../../client";
import { knownIntentRejection } from "../../store/intent-store";

export function ConversationProjectMenu({
  conversation,
  projects,
  ready,
  move,
  read,
  children,
}: {
  conversation: Conversation;
  projects: readonly Project[];
  ready: boolean;
  move(input: ConversationProjectInput): Promise<Conversation>;
  read(): Promise<Conversation | undefined>;
  children(items: ReactNode): ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const choices = projects.filter((project) => !project.archived && project.id !== conversation.projectId);
  const submit = async (projectId: string | null) => {
    if (!ready || lock.current || needsRead) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const expectedRevision = conversation.projectRevision ?? 0;
      const value = await move({ conversationId: conversation.id, expectedRevision, projectId });
      if (
        value.id !== conversation.id ||
        value.projectRevision !== expectedRevision + 1 ||
        (value.projectId ?? null) !== projectId
      )
        throw Error("项目归属回执与原会话不一致。");
    } catch (failure) {
      setNeedsRead(
        !knownIntentRejection(failure) ||
          (failure instanceof Error && "statusCode" in failure && failure.statusCode === 409),
      );
      setError(errorMessage(failure, "项目归属结果待核对。"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const check = async () => {
    if (!ready || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (!(await read())) throw Error("未能读取原会话的项目归属。");
      setError(undefined);
      setNeedsRead(false);
    } catch (failure) {
      setError(errorMessage(failure, "未能读取原会话的项目归属。"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <div>
      {children(
        <>
          {choices.map((project) => (
            <DropdownMenuItem
              key={project.id}
              disabled={!ready || busy || needsRead}
              onSelect={() => void submit(project.id)}
            >
              <span className="min-w-0 max-w-sm wrap-anywhere" title={project.name}>
                移入项目 · {project.name}
              </span>
            </DropdownMenuItem>
          ))}
          {conversation.projectId && (
            <DropdownMenuItem disabled={!ready || busy || needsRead} onSelect={() => void submit(null)}>
              移出项目
            </DropdownMenuItem>
          )}
        </>,
      )}
      {error && <FormError>{error}</FormError>}
      {needsRead && (
        <Button
          type="button"
          variant="outline"

          size="sm"
          disabled={!ready || busy}
          onClick={() => void check()}
        >
          核对会话项目归属
        </Button>
      )}
    </div>
  );
}
