# Claude runtime checkpoint

A real, isolated TypeScript Agent SDK adapter, pinned to SDK `0.3.321` / Claude Code
`2.1.321`. The local server now registers Codex and Claude independently; the
desktop uses the same service through its narrow bridge. Missing engines remain visible
as unavailable without preventing the other engine or stored projections loading.

The adapter commits native session/user-message identity through awaited callbacks
before submitting a prompt. Each attempt owns one POSIX process group; completion
and cancellation wait for confirmed process-group exit. Failed shutdown holds the
execution open for an explicit stop retry. Missing terminal results remain unknown,
with no automatic replay. Waiting for native approval or input keeps the Agent slot.

Native settings sources and automatic Skill/plugin/MCP discovery are disabled. A fixed
built-in tool roster excludes native scheduling and extra Agent tools; the Skill tool
is available only with explicitly selected Skills. Native
permissions still decide which ordinary tools require a callback: safe commands can
be approved by the engine without `canUseTool`. The callback is not a universal
sandbox. Machine-managed policy is outside this application's control.

Explicit application-selected MCP stdio and Streamable HTTP servers are supported.
The prompt generator stays held until every selected server is connected; an empty
tool catalog is valid, while failed/unknown/missing connections prevent model input.
MCP credentials use a unique 0600 file under the Agent's private home instead of
SDK `--mcp-config` JSON arguments. That file is removed only after confirmed owned
process-group exit. Failed first initialization does not pin an empty native session.

Selected application Skills use generated minimal local plugin containers and the
SDK's explicit Skill allowlist. Before yielding input, `supportedCommands()` must
confirm each selected qualified command exists. Original registered directories
remain authoritative: the service refreshes stable per-Agent stages only at a new
execution's start and pins hashes across safe retries. Unsupported frontmatter
execution overrides, hooks, forked agents and loading-time dynamic commands are
rejected. New executions never fall back to an old stage after source failure.
This controls native discovery/invocation, not filesystem access by permitted
Read/Bash tools. Existing native conversation history is retained.

Frozen conversation instructions append to the `claude_code` system preset on
start and resume. Terminal text and pending display data redact the configured
provider credential; the service also protects selected MCP secret values. Native responses use the original in-memory tool parameters;
answers use host IDs (`q0`, `q1`, …), validate all questions and single/multiple
selections in a pure preflight before the durable response intent, then convert back
to the SDK's original-question string map. Duplicate question text is refused rather
than overwritten. Clear rejection and uncertain transport remain distinct. Output is delivered on a terminal result in this checkpoint.
Readonly native-history reconciliation and native steering are not implemented.
Windows process-tree cleanup is explicitly unsupported.

## Credential boundary

All checks use disposable loopback fixture keys. Claude's Bash tool was independently
observed to inherit `ANTHROPIC_API_KEY`. On 2026-11-11 the user explicitly chose native
direct connections and accepted this tool-environment boundary; no internal credential
gateway is introduced. Host DTOs, events and errors still redact known credentials.
OAuth, keyring and unauthenticated providers have not been verified and are rejected.
Static `ANTHROPIC_AUTH_TOKEN` Bearer authentication is supported as a distinct
`bearer` profile kind; it is never converted to an API key or OAuth. The native
loopback checks verify `Authorization: Bearer` with no `X-Api-Key`, and the inverse
for API-key profiles. Explicit model IDs may carry the native `[1m]` suffix. No user native configuration, credential files or external model
endpoint is used by these tests.

## Service boundary

`@cwb/server` supports `--claude /absolute/path` and `--codex /absolute/path`.
Explicit invalid paths fail before runtime data or token creation; absent optional
PATH discovery does not stop the other engine. `/engines` and snapshot metadata
report availability. API-key and static Bearer Claude profiles are accepted; Codex effort values
and no-auth settings are rejected for Claude. Model/provider changes freeze at the
next attempt start, with immutable configuration revisions across safe retries.

Native Claude pending methods remain `tool.approval` and `user.questions`, with
shared `kind`, `engine`, attempt, user-message UUID and tool-use ID metadata. Approval
`cancel` uses strict execution shutdown. Unknown results are never replayed; native
Claude history inspection is not implemented, so restart unknowns stay locked. All
current native acceptance is on Linux; macOS keychain isolation and Windows owned
process-tree support have not been accepted.

## Verification

```sh
pnpm --filter @cwb/claude-runtime test
pnpm --filter @cwb/claude-runtime build
CWB_CLAUDE_NATIVE_SMOKE=1 pnpm --filter @cwb/claude-runtime test
```

Default tests use the real SDK with a controlled JSONL child fixture, including
persistence errors, early cancellation, stale approval targets, failed shutdown and
a descendant holding stdio. The opt-in smoke resolves `claude` from absolute PATH
entries (or `CWB_CLAUDE_EXECUTABLE`) and runs it only against a temporary loopback
Messages fixture. It verifies same-ID history/cwd recovery, frozen instructions,
hostile fixture settings isolation and active-request interruption. It makes no
external model request and removes owned temporary data after confirmed cleanup.

Official sources:

- [TypeScript SDK](https://code.claude.com/docs/en/agent-sdk/typescript)
- [Settings isolation](https://code.claude.com/docs/en/agent-sdk/claude-code-features)
- [Native permission flow](https://code.claude.com/docs/en/agent-sdk/permissions)
- [SDK source and license](https://github.com/anthropics/claude-agent-sdk-typescript)

The upstream package and installed Claude Code retain their own licenses. No
upstream algorithm or native binary is copied into this repository.
