import type { CreateProjectInput, Project, ProjectMutation, UpdateProjectInput } from "@cwb/runtime-core";
export interface ProjectDesktopBridge {
  projects(): Promise<Project[]>;
  project(id: string): Promise<Project>;
  projectOperation(requestId: string): Promise<ProjectMutation>;
  createProject(input: CreateProjectInput): Promise<ProjectMutation>;
  updateProject(input: UpdateProjectInput & { id: string }): Promise<ProjectMutation>;
}
