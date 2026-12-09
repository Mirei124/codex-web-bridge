import type { GroupSteering, StoredSteering } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";

export type NativeGroupSteering = Omit<StoredSteering, "nativeThreadId" | "state" | "error">;
export const nativeGroupSteering = ({
  id,
  conversationId,
  executionId,
  attempt,
  nativeTurnId,
  input,
}: GroupSteering): NativeGroupSteering => ({ id, conversationId, executionId, attempt, nativeTurnId, input });

export function sameGroupSteering(intent: GroupSteering, receipt: StoredSteering) {
  return Object.entries(nativeGroupSteering(intent)).every(
    ([key, value]) => receipt[key as keyof NativeGroupSteering] === value,
  );
}

export function projectGroupSteering(
  store: RuntimeStorage,
  intent: GroupSteering,
  receipt: StoredSteering | undefined,
) {
  if (!receipt) return intent;
  if (!sameGroupSteering(intent, receipt))
    return store.groups.settleSteering({ ...intent, state: "unknown", error: "原群插话回执身份不匹配，请核对。" });
  if (receipt.state === "sending") return intent;
  return store.groups.settleSteering({ ...intent, state: receipt.state, error: receipt.error });
}
