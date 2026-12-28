import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NotificationTarget } from "./events";

/** Only a Worker conversation with the coordinator's exact binding inherits its mute. */
export async function allowedGroupCompletions(
  bridge: Pick<DesktopBridge, "groupSidebar" | "groupSnapshot">,
  targets: readonly NotificationTarget[],
) {
  const sidebar = await bridge.groupSidebar().catch(() => undefined);
  if (!sidebar) return [];
  const muted = new Map(sidebar.map(({ group, preferences }) => [group.id, preferences.muted]));
  const snapshots = new Map<string, ReturnType<DesktopBridge["groupSnapshot"]>>();
  return (
    await Promise.all(
      targets.map(async (target) => {
        const group = target.groupCompletion;
        if (!group) return target;
        const worker = group.worker;
        if (!worker) return muted.get(group.groupId) === false ? target : undefined;
        if (muted.get(group.groupId) !== true) return target;

        let read = snapshots.get(group.groupId);
        if (!read) {
          read = bridge.groupSnapshot(group.groupId);
          snapshots.set(group.groupId, read);
        }
        const snapshot = await read.catch(() => undefined);
        if (!snapshot || snapshot.group.id !== group.groupId) return undefined;
        const binding = [...snapshot.members, ...(snapshot.formerMembers ?? [])].find(
          (member) =>
            member.groupId === group.groupId &&
            member.id === group.memberId &&
            member.agentId === group.agentId &&
            member.conversationId === target.conversationId &&
            member.remote?.hostId === worker.hostId,
        );
        const attribution = !binding
          ? "other"
          : binding.remote?.instanceId === worker.instanceId
            ? "owned"
            : "unverified";
        // A matching member whose new instance is still being reconciled is also unsafe to notify.
        return attribution === "other" ? target : undefined;
      }),
    )
  ).filter((target): target is NotificationTarget => !!target);
}
