import type { WorkbenchRoute } from "./routes";
/** Auxiliary editors belong to the conversation workspace, independent functions do not. */
export function isWorkspaceRoute(route: WorkbenchRoute) {
  return [
    "welcome",
    "conversation",
    "native-conversation",
    "directory-conversation",
    "project",
    "project-editor",
    "project-conversation",
    "create-conversation",
    "create-agent",
    "agent-configuration",
  ].includes(route.kind);
}
