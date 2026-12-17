/** Owned by one execution device/runtime; Agent identity remains global to that device. */
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly cwd: string;
  readonly group?: string;
  readonly defaultAgentId?: string;
  readonly archived: boolean;
  readonly revision: number;
}
export interface CreateProjectInput {
  readonly requestId: string;
  readonly id: string;
  readonly name: string;
  readonly cwd: string;
  readonly group?: string;
  readonly defaultAgentId?: string;
}
export interface UpdateProjectInput {
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly name?: string;
  readonly cwd?: string;
  readonly group?: string | null;
  readonly defaultAgentId?: string | null;
  readonly archived?: boolean;
}
/** An applied receipt is a historical result, not the latest project revision. */
export interface ProjectMutation {
  readonly requestId: string;
  readonly projectId: string;
  readonly kind: "create" | "update";
  readonly requestHash: string;
  readonly state: "applied";
  readonly project: Project;
}
