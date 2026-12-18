const disabledFeatures = [
  "shell_tool",
  "unified_exec",
  "apply_patch_freeform",
  "multi_agent",
  "code_mode",
  "image_generation",
  "apps",
  "goals",
  "view_image",
] as const;

/** Explicit launch isolation for native auxiliary sessions. */
export const codexTitleArguments = [
  "check_for_update_on_startup=false",
  "project_doc_max_bytes=0",
  ...disabledFeatures.map((key) => `features.${key}=false`),
  "tools.experimental_request_user_input.enabled=false",
  'web_search="disabled"',
]
  .flatMap((value) => ["-c", value])
  .concat(["app-server", "--listen", "stdio://"]);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Check the effective configuration, without tying eligibility to the binary version. */
export function isolatedTitleConfiguration(value: unknown): boolean {
  if (!record(value) || !record(value.config)) return false;
  const { config } = value;
  const features = config.features;
  const disabledOrAbsent = (value: unknown) => value === undefined || value === null || value === false;
  if (
    !record(features) ||
    features.shell_tool !== false ||
    config.project_doc_max_bytes !== 0 ||
    config.web_search !== "disabled"
  )
    return false;
  if (disabledFeatures.some((key) => !disabledOrAbsent(features[key]))) return false;
  if (config.tools !== undefined && config.tools !== null) {
    if (!record(config.tools) || !disabledOrAbsent(config.tools.web_search)) return false;
    const input = config.tools.experimental_request_user_input;
    if (input !== undefined && input !== null && (!record(input) || !disabledOrAbsent(input.enabled))) return false;
  }
  if (
    config.mcp_servers !== undefined &&
    (!record(config.mcp_servers) ||
      Object.values(config.mcp_servers).some((item) => !record(item) || item.enabled !== false))
  )
    return false;
  return true;
}

/** Some versions omit acknowledgement fields; any explicit downgrade is rejected. */
export function isolatedTitleThread(value: unknown): boolean {
  if (!record(value) || !record(value.thread)) return false;
  return (
    (value.thread.ephemeral === undefined || value.thread.ephemeral === true) &&
    (value.approvalPolicy === undefined || value.approvalPolicy === "never") &&
    (value.sandbox === undefined ||
      value.sandbox === "read-only" ||
      (record(value.sandbox) &&
        value.sandbox.type === "readOnly" &&
        (value.sandbox.networkAccess === undefined || value.sandbox.networkAccess === false)))
  );
}
