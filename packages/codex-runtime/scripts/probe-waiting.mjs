import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
if (process.env.CWB_CODEX_WAIT_PROBE !== "1")
  throw new Error(
    "Set CWB_CODEX_WAIT_PROBE=1 to run an installed Codex with a temporary local fixture provider; no external model is called.",
  );
const scenario = process.argv[2] ?? "input";
if (!["input", "input-default", "approval"].includes(scenario))
  throw new Error("Expected input, input-default or approval scenario");
const isInput = scenario !== "approval";
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const { CodexClient } = await import(pathToFileURL(join(repo, "packages/codex-client/dist/index.js")));
const { StdioCodexTransport, resolveCodexExecutable } = await import(
  pathToFileURL(join(repo, "packages/codex-runtime/dist/index.js"))
);
const executable = await resolveCodexExecutable();
const version = execFileSync(executable, ["--version"], {
  encoding: "utf8",
  timeout: 5000,
  stdio: ["ignore", "pipe", "ignore"],
}).trim();
if (version !== "codex-cli 0.166.0")
  throw new Error(`This capability probe is pinned to codex-cli 0.166.0; found ${version}`);
const directory = await mkdtemp(join(tmpdir(), "cwb-wait-native-"));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const deferred = () => {
  let resolve;
  const promise = new Promise((ok) => (resolve = ok));
  return { promise, resolve };
};
const wait = async (promise, ms = 15000) => {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, fail) => (timer = setTimeout(() => fail(new Error("probe timed out")), ms))),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
const frame = (value) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`;
const created = (id) => ({ type: "response.created", response: { id } });
const completed = (id) => ({
  type: "response.completed",
  response: {
    id,
    usage: {
      input_tokens: 0,
      input_tokens_details: null,
      output_tokens: 0,
      output_tokens_details: null,
      total_tokens: 0,
    },
  },
});
const fn = (call_id, name, args) => ({
  type: "response.output_item.done",
  item: { type: "function_call", call_id, name, arguments: JSON.stringify(args) },
});
const message = (text) => ({
  type: "response.output_item.done",
  item: { type: "message", role: "assistant", id: "message", content: [{ type: "output_text", text }] },
});
let requestCount = 0,
  streamEnded = false,
  firstRequestKeys = [];
const server = createServer(async (request, response) => {
  if (!request.url.includes("/responses")) {
    response.writeHead(404);
    response.end();
    return;
  }
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = JSON.parse(raw);
  firstRequestKeys = body.tools?.map((tool) => tool.name) ?? [];
  requestCount++;
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const id = `resp-${requestCount}`;
  response.write(frame(created(id)));
  if (requestCount === 1) {
    if (isInput)
      response.write(
        frame(
          fn("question", "request_user_input", {
            questions: [
              {
                id: "q",
                header: "Confirm",
                question: "Continue?",
                options: [
                  { label: "Yes", description: "Continue" },
                  { label: "No", description: "Stop" },
                ],
              },
            ],
          }),
        ),
      );
    else {
      response.write(
        frame(fn("parallel", "exec_command", { cmd: "sleep 2; printf CWB_PARALLEL", yield_time_ms: 5000 })),
      );
      response.write(
        frame(
          fn("approval", "exec_command", {
            cmd: "printf CWB_APPROVAL",
            sandbox_permissions: "require_escalated",
            justification: "Controlled local capability probe",
          }),
        ),
      );
    }
    await sleep(1500);
    streamEnded = true;
    response.end(frame(completed(id)));
  } else {
    response.write(frame(message("CWB_WAIT_DONE")));
    response.end(frame(completed(id)));
  }
});
let transport, client;
try {
  await mkdir(join(directory, "home"));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  const alias = "cwb_wait_probe";
  transport = new StdioCodexTransport("/usr/bin/env", directory, [
    `CODEX_HOME=${join(directory, "home")}`,
    executable,
    "-c",
    "check_for_update_on_startup=false",
    "-c",
    `model_provider="${alias}"`,
    "-c",
    `model_providers.${alias}={name="Local owned test provider",base_url="http://127.0.0.1:${port}/v1",wire_api="responses",requires_openai_auth=false}`,
    ...(scenario === "input-default" ? ["-c", "features.default_mode_request_user_input=true"] : []),
    "app-server",
    "--listen",
    "stdio://",
  ]);
  client = new CodexClient({ url: "stdio://", transportFactory: () => transport, requestTimeoutMs: 15000 });
  const pending = deferred(),
    done = deferred(),
    events = [];
  client.on("request", (rpc) =>
    pending.resolve({
      rpc,
      streamEndedAtRequest: streamEnded,
      parallelCompletedAtRequest: events.some(
        (event) => event.method === "item/completed" && event.params?.item?.id === "parallel",
      ),
    }),
  );
  client.on("notification", (rpc) => {
    events.push(rpc);
    if (rpc.method === "turn/completed") done.resolve(rpc.params);
  });
  await client.connect();
  const started = await client.request("thread/start", {
    cwd: directory,
    model: "mock-model",
    approvalPolicy: "on-request",
    sandbox: "workspace-write",
    ephemeral: true,
  });
  await client.request("turn/start", {
    threadId: started.thread.id,
    input: [{ type: "text", text: "Controlled local waiting probe.", text_elements: [] }],
    ...(scenario === "input"
      ? {
          collaborationMode: {
            mode: "plan",
            settings: { model: "mock-model", reasoningEffort: null, developerInstructions: null },
          },
        }
      : { model: "mock-model" }),
  });
  const observed = await wait(pending.promise);
  await sleep(3000);
  const beforeAnswer = requestCount;
  if (isInput) {
    if (observed.rpc.method !== "item/tool/requestUserInput") throw new Error("Unexpected user input request");
    client.respondToUserInput(observed.rpc.id, { q: ["Yes"] });
  } else {
    if (observed.rpc.method !== "item/commandExecution/requestApproval") throw new Error("Unexpected approval request");
    client.respondToApproval(observed.rpc.id, "decline");
  }
  const finished = await wait(done.promise);
  const evidence = {
    version: version.replace("codex-cli ", ""),
    provider: "owned-loopback-fixture-no-external-model",
    scenario,
    toolAdvertised: firstRequestKeys.includes(isInput ? "request_user_input" : "exec_command"),
    ...(scenario === "approval"
      ? {
          parallelCompletedAtRequest: observed.parallelCompletedAtRequest,
          parallelCompletedBeforeAnswer: events.some(
            (event) => event.method === "item/completed" && event.params?.item?.id === "parallel",
          ),
        }
      : {}),
    isBlocking: observed.rpc.params.isBlocking,
    autoResolutionMs: observed.rpc.params.autoResolutionMs ?? null,
    pendingArrivedBeforeResponseStreamEnded: !observed.streamEndedAtRequest,
    requestCountBeforeAnswer: beforeAnswer,
    requestCountAfterAnswer: requestCount,
    turnStatus: finished.turn.status,
  };
  if (
    evidence.requestCountBeforeAnswer !== 1 ||
    evidence.requestCountAfterAnswer !== 2 ||
    evidence.turnStatus !== "completed" ||
    !evidence.pendingArrivedBeforeResponseStreamEnded
  )
    throw new Error(`Unexpected waiting evidence: ${JSON.stringify(evidence)}`);
  if (scenario === "approval" && (evidence.parallelCompletedAtRequest || !evidence.parallelCompletedBeforeAnswer))
    throw new Error("Did not observe overlapping parallel tool");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  client?.close();
  const cleanup = await Promise.allSettled([transport?.stop(), new Promise((ok) => server.close(ok))]);
  const failure = cleanup.find((item) => item.status === "rejected");
  if (failure)
    throw new Error("Probe cleanup could not confirm all owned resources stopped", { cause: failure.reason });
  await rm(directory, { recursive: true, force: true });
}
