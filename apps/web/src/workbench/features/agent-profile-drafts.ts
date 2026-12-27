import type { Agent, AgentProfileUpdate } from "@cwb/runtime-core";

export const agentSettingsKey = (scope: string, agentId: string) => JSON.stringify([scope, agentId]);

export function profileFromAgent(agent: Agent): AgentProfileUpdate {
  return {
    name: agent.name ?? agent.id,
    avatar: agent.avatar ?? null,
    expectedRevision: agent.profileRevision ?? 0,
  };
}

export interface AgentProfileDraft {
  baseline: AgentProfileUpdate;
  draft: AgentProfileUpdate;
  busy: boolean;
  error?: string;
}

export function profileChanged(record: AgentProfileDraft) {
  return record.draft.name.trim() !== record.baseline.name || record.draft.avatar !== record.baseline.avatar;
}

export function observedProfile(record: AgentProfileDraft | undefined, agent: Agent): AgentProfileDraft {
  const baseline = profileFromAgent(agent);
  if (
    !record ||
    (!record.busy && !profileChanged(record) && baseline.expectedRevision > record.baseline.expectedRevision)
  )
    return { baseline, draft: baseline, busy: false };
  return record;
}

/** Owned by a workbench client; keys include the service identity and Agent. */
export class AgentProfileDrafts {
  private records = new Map<string, AgentProfileDraft>();
  private saving = new Set<string>();
  private listeners = new Set<() => void>();
  get = (key: string) => this.records.get(key);
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  isSaving(key: string) {
    return this.saving.has(key);
  }
  startSaving(key: string) {
    if (this.saving.has(key)) return false;
    this.saving.add(key);
    this.publish();
    return true;
  }
  finishSaving(key: string) {
    this.saving.delete(key);
    this.publish();
  }
  set(key: string, record: AgentProfileDraft) {
    this.records.set(key, record);
    this.publish();
  }
  private publish() {
    for (const listener of this.listeners) listener();
  }
}
