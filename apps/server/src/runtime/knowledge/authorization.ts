import type { StoredExecution } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";

export function canWriteKnowledgeFromMessage(store: RuntimeStorage, execution: StoredExecution): boolean {
  // Older Cron dispatches went through the ordinary send path and may still carry humanMessage.
  return (
    execution.humanMessage === true &&
    !execution.origin &&
    !!execution.input.trim() &&
    !store.cronRunForExecution(execution.id)
  );
}
