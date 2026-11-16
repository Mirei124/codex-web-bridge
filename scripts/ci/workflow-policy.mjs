import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(new URL("../../apps/server/package.json", import.meta.url)),
  { parseDocument } = require("yaml");
const pins = JSON.parse(await readFile(new URL("./actions.json", import.meta.url), "utf8"));
export function validateWorkflow(text) {
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length) throw Error("Invalid workflow YAML");
  const workflow = doc.toJS(),
    fail = (message) => {
      throw Error(message);
    };
  if (Object.keys(workflow.on ?? {}).join() !== "workflow_dispatch") fail("Only manual workflow_dispatch is allowed");
  if (workflow.on.workflow_dispatch && Object.keys(workflow.on.workflow_dispatch).length)
    fail("Manual input execution is not configured");
  if (JSON.stringify(workflow.permissions) !== JSON.stringify({ contents: "read" }))
    fail("Workflow permissions must remain contents:read only");
  if (workflow.concurrency?.["cancel-in-progress"] !== false) fail("Source checks must not be automatically cancelled");
  if (Object.keys(workflow.jobs ?? {}).join() !== "preflight") fail("Only one prerequisite job is configured");
  const job = workflow.jobs.preflight;
  if (job["runs-on"] !== "macos-15" || job["timeout-minutes"] !== 45)
    fail("Use the explicit macos-15 runner and timeout");
  if (workflow.env?.TMPDIR !== "/private/tmp" || workflow.env?.ELECTRON_SKIP_BINARY_DOWNLOAD !== "1")
    fail("Test environment and Electron source-only boundary changed");
  if (/\bsecrets\s*[.\[]/.test(text)) fail("Secrets are not required for this preflight");
  const actions = job.steps.filter((step) => step.uses);
  if (actions.length !== 3) fail("Unexpected workflow action");
  for (const step of actions) {
    const [repository, sha] = step.uses.split("@");
    if (!pins[repository] || pins[repository].sha !== sha || !/^[a-f0-9]{40}$/.test(sha))
      fail("Use reviewed full official action SHAs");
  }
  const checkout = actions.find((step) => step.uses.startsWith("actions/checkout@"));
  if (checkout?.with?.["persist-credentials"] !== false) fail("Checkout must not persist credentials");
  const setup = actions.find((step) => step.uses.startsWith("actions/setup-node@"));
  if (
    setup?.with?.["node-version"] !== "22.22.1" ||
    setup.with.architecture !== "arm64" ||
    setup.with["package-manager-cache"] !== false
  )
    fail("Node arm64/version/cache inputs changed");
  const upload = actions.find((step) => step.uses.startsWith("actions/upload-artifact@"));
  const paths = ["ci-report.json", "checks.log", "summary.md"]
    .map((name) => "${{ runner.temp }}/cwb-macos-arm64-preflight/" + name)
    .join("\n");
  if (
    upload?.if !== "always()" ||
    upload.with?.path?.trim() !== paths ||
    upload.with["retention-days"] !== 7 ||
    upload.with["include-hidden-files"] !== false ||
    !upload.with.name.startsWith("macos-arm64-source-preflight-")
  )
    fail("Upload only the three fixed diagnostics for seven days");
  for (const phase of ["prepare", "install", "checks", "finalize"])
    if (!job.steps.some((step) => step.run?.includes(`scripts/ci/macos-preflight.mjs ${phase} --report-dir`)))
      fail("Missing guarded preflight phase");
  return workflow;
}
export async function validateRepositoryWorkflow() {
  return validateWorkflow(
    await readFile(
      fileURLToPath(new URL("../../.github/workflows/macos-arm64-preflight.yml", import.meta.url)),
      "utf8",
    ),
  );
}
