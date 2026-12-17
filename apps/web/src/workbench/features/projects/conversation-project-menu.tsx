import { useRef, useState } from "react";
import type { Conversation, ConversationProjectInput, Project } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { FolderInput } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { errorMessage } from "../../client";
import { knownIntentRejection } from "../../store/intent-store";

export function ConversationProjectMenu({
  conversation,
  projects,
  ready,
  move,
  read,
}: {
  conversation: Conversation;
  projects: readonly Project[];
  ready: boolean;
  move(input: ConversationProjectInput): Promise<Conversation>;
  read(): Promise<Conversation | undefined>;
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
      <DropdownMenu modal={false}>
        {/* Radix positions the menu and restores focus through the trigger DOM node. */}
        <DropdownMenuTrigger asChild>
          <IconButton
            label="项目归属"
            icon={<FolderInput />}
            type="button"
            variant="ghost"
            size="sm"
            disabled={!ready || busy || needsRead || (!choices.length && !conversation.projectId)}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {choices.map((project) => (
            <DropdownMenuItem key={project.id} onSelect={() => void submit(project.id)}>
              移入项目 · {project.name}
            </DropdownMenuItem>
          ))}
          {conversation.projectId && <DropdownMenuItem onSelect={() => void submit(null)}>移出项目</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {error && <p role="alert">{error}</p>}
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
