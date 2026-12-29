export {
  LocalClaudeAdapter,
  ClaudeNativeAuthenticationError,
  ClaudeNativePreferencesRejected,
} from "./local-claude.js";
export type {
  LocalClaudeOptions,
  ClaudeNativeOptions,
  ClaudePermissionResult,
  ClaudeRequestTarget,
  ClaudePendingRequest,
} from "./local-claude.js";
export type { ClaudeLaunchOptions } from "./environment.js";

export { resolveClaudeExecutable } from "./executable.js";

export { ClaudeNativeHistory, claudeNativeHistoryHome, readClaudeNativeDefaults } from "./native-history.js";

export type { ClaudeSkillCandidate } from "./native-commands.js";
