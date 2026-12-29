import { getSessionMessages, listSessions, query, resolveSettings } from "@anthropic-ai/claude-agent-sdk";

const [action, executable, cwd, sessionId, message] = process.argv.slice(2);
const log = (value) => process.stdout.write(JSON.stringify(value) + "\n");
if (action === "read" || action === "branch-read") {
  const { effective, provenance, sources } = await resolveSettings({ cwd });
  log({
    settings: {
      model: effective.model,
      modelSource: provenance.model?.source,
      projectDenials: sources.find(({ source }) => source === "project")?.settings.permissions?.deny,
    },
    sessions: await listSessions({ dir: cwd, includeWorktrees: false }),
    messages: await getSessionMessages(sessionId, { dir: cwd }),
    ...(action === "branch-read" ? { defaultMessages: await getSessionMessages(sessionId) } : {}),
  });
} else if (action === "history") {
  const { ClaudeNativeHistory } = await import("@cwb/claude-runtime");
  const history = new ClaudeNativeHistory(process.env.CLAUDE_CONFIG_DIR);
  log({ listed: await history.list({ cwd, archived: false, limit: 10 }), preview: await history.read(sessionId, cwd) });
} else if (action === "resume" || action === "observe") {
  let authorize;
  const admitted = new Promise((resolve) => (authorize = resolve));
  const abortController = new AbortController();
  async function* prompt() {
    await admitted;
    if (action === "resume" && !abortController.signal.aborted)
      yield {
        type: "user",
        session_id: sessionId,
        parent_tool_use_id: null,
        message: { role: "user", content: message },
      };
  }
  const session = query({
    prompt: prompt(),
    options: {
      resume: sessionId,
      cwd,
      pathToClaudeCodeExecutable: executable,
      env: process.env,
      settingSources: ["user", "project", "local"],
      systemPrompt: { type: "preset", preset: "claude_code" },
      abortController,
    },
  });
  const events = (async () => {
    for await (const event of session) {
      if (event.type === "result" || (event.type === "system" && ["init", "startup_error"].includes(event.subtype)))
        log(event);
    }
  })();
  try {
    const initialized = await session.initializationResult();
    log({
      type: "initialized",
      commands: initialized.commands.map(({ name }) => name),
      account: {
        apiKeySource: initialized.account.apiKeySource,
        apiProvider: initialized.account.apiProvider,
        emailPresent: !!initialized.account.email,
        organizationPresent: !!initialized.account.organization,
      },
    });
    if (action === "resume") await session.setPermissionMode("plan");
    authorize();
    if (action === "resume") await events;
  } finally {
    authorize();
    session.close();
    await events;
  }
} else {
  throw Error("Unexpected isolated Claude SDK action");
}
