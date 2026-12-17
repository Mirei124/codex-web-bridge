/** Fail-closed policy for the independently verified native title-only path. */
export const codexTitleArguments = [
  "check_for_update_on_startup=false",
  "project_doc_max_bytes=0",
  "features.shell_tool=false",
  "features.unified_exec=false",
  "features.apply_patch_freeform=false",
  "features.multi_agent=false",
  "features.code_mode=false",
  "features.image_generation=false",
  "features.apps=false",
  "features.goals=false",
  "features.view_image=false",
  "tools.experimental_request_user_input.enabled=false",
  'web_search="disabled"',
]
  .flatMap((value) => ["-c", value])
  .concat(["app-server", "--listen", "stdio://"]);
export function supportsCodexTitleMode(userAgent: string | undefined): boolean {
  return typeof userAgent === "string" && /^cwb-title\/0\.(?:168|169|174)\.0(?:\s|$)/.test(userAgent);
}
