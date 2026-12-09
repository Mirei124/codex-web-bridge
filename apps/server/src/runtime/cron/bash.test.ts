import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cronBashDefaults, type CronRun } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";

const cleaners: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleaners.splice(0).reverse()) await clean();
});

async function setup() {
  const cwd = await mkdtemp(join(tmpdir(), "cwb-bash-plan-"));
  const db = join(cwd, "runtime.sqlite");
  cleaners.push(() => rm(cwd, { recursive: true, force: true }));
  const starts = vi.fn(() => ({
    completion: Promise.resolve({ output: "fixture reply" }),
    cancel: async () => {},
  }));
  const open = () => {
    const store = new RuntimeStorage(db);
    const service = new RuntimeService({
      store,
      titleFactory: () => ({ completion: Promise.resolve({ cancelled: true }), cancel: async () => {} }),
      executable: process.execPath,
      agentDataDirectory: join(cwd, "agents"),
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: false,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start: starts,
        respondApproval: async () => {},
        respondUserInput: async () => {},
      }),
    });
    const token = "test-cron-bash-isolated-loopback-token";
    const api = buildRuntimeApi({ service, token });
    const close = async () => {
      await service.stopOwnedExecutions();
      await api.close();
      store.close();
    };
    cleaners.push(close);
    const post = (path: string, payload: object) =>
      api.inject({ method: "POST", url: path, payload, headers: { authorization: `Bearer ${token}` } });
    return {
      service,
      store,
      post,
      close: async () => {
        await close();
        cleaners.splice(cleaners.indexOf(close), 1);
      },
    };
  };
  const f = open();
  f.service.createAgent({ id: "agent", engine: "codex" });
  f.service.createConversation({ id: "chat", agentId: "agent", cwd });
  return { open, cwd, starts, ...f };
}

const path = "/cron/plans/plan";
const terminal = async (test: Awaited<ReturnType<typeof setup>>, state: CronRun["state"]) =>
  vi.waitFor(
    () => {
      const run = test.store.cronRuns("plan")[0];
      expect(run?.state).toBe(state);
      return run!;
    },
    { timeout: 6000 },
  );

describe.skipIf(process.platform === "win32")("Cron Bash through the main runtime", () => {
  it("honors fixed cwd and resumes a pending notice across reset without rerunning the command", async () => {
    const f = await setup();
    const action = {
      type: "bash",
      payload: {
        conversationId: "chat",
        ...cronBashDefaults,
        notify: "always",
        command: "printf 'run\\n' >> marker; pwd; printf finished",
      },
    };
    const plan = { id: "plan", expression: "0 9 * * *", name: "daily", action };
    expect(
      (await f.post("/cron/plans", { ...plan, action: { ...action, payload: { ...action.payload, cwd: "/tmp" } } }))
        .statusCode,
    ).toBe(400);
    expect((await f.post("/cron/plans", plan)).statusCode).toBe(201);
    expect((await f.post(path + "/enabled", { enabled: false })).statusCode).toBe(200);
    f.service.cron.start();
    expect((await f.post(path + "/run", { requestId: "manual" })).statusCode).toBe(409);
    expect((await f.post(path + "/run", { requestId: "manual", expectedRevision: 2 })).statusCode).toBe(409);
    expect((await f.post(path + "/run", { requestId: "manual", expectedRevision: "1" })).statusCode).toBe(400);
    const result = await f.post(path + "/run", { requestId: "manual", expectedRevision: 1 });
    expect(result.statusCode).toBe(200);
    const run = await terminal(f, "completed");
    expect(run.bash?.attempts).toMatchObject([{ state: "completed", exitCode: 0, output: `${f.cwd}\nfinished` }]);
    expect(f.starts).not.toHaveBeenCalled();
    f.service.cron.tick();
    const intent = f.store.cronRun(run.id)?.bash?.notification;
    expect(intent).toMatchObject({ state: "pending" });
    expect(f.store.execution(intent!.executionId)).toBeUndefined();
    expect(f.store.cronPlans()[0]?.enabled).toBe(false);
    await f.close();

    const restarted = f.open();
    configureFixtureAgent(restarted.service, "agent");
    restarted.service.cron.start();
    await vi.waitFor(() => {
      expect(restarted.store.execution(intent!.executionId)).toMatchObject({
        status: "completed",
        cronSource: { planId: "plan", runId: run.id, kind: "bash" },
        input: expect.stringContaining("退出码：0"),
      });
    });
    expect(restarted.store.execution(intent!.executionId)?.humanMessage).toBeUndefined();
    expect(restarted.store.cronRun(run.id)?.bash?.notification).toMatchObject({
      state: "accepted",
      executionId: intent!.executionId,
    });
    expect((await restarted.post(path + "/run", { requestId: "manual", expectedRevision: 1 })).json().id).toBe(run.id);
    expect(await readFile(join(f.cwd, "marker"), "utf8")).toBe("run\n");
    expect(restarted.store.cronRuns()).toHaveLength(1);
  });

  it.each(["stopped", "timeout"] as const)(
    "stops the child group and records %s without conflating the plan pause",
    async (reason) => {
      const f = await setup();
      const command =
        "trap 'wait; exit 0' TERM; sleep 60 & child=$!; printf '%s' \"$child\" > child-pid; wait \"$child\"";
      const plan = {
        id: "plan",
        localAt: "2031-12-09T11:00",
        name: "wait",
        action: {
          type: "bash",
          payload: {
            conversationId: "chat",
            ...cronBashDefaults,
            timeoutSeconds: reason === "timeout" ? 1 : 30,
            failure: "continue",
            command,
          },
        },
      };
      expect((await f.post("/cron/plans", plan)).statusCode).toBe(201);
      f.service.cron.start();
      const run = (await f.post(path + "/run", { requestId: "manual", expectedRevision: 1 })).json();
      const child = await vi.waitFor(async () => Number(await readFile(join(f.cwd, "child-pid"), "utf8")));
      expect(child).toBeGreaterThan(1);
      if (reason === "stopped") expect((await f.post(path + "/stop-bash", { runId: run.id })).statusCode).toBe(200);
      const stored = await terminal(f, reason === "stopped" ? "cancelled" : "failed");
      expect(stored.bash?.attempts).toMatchObject([{ state: reason }]);
      expect(() => process.kill(child, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      expect(f.store.cronPlans()[0]?.enabled).toBe(true);
      expect(stored.bash?.notification).toBeUndefined();
    },
  );

  it("retries only an explicit command failure, truncates results, and pauses after the final failure", async () => {
    const f = await setup();
    const command = "printf x >> attempts; printf '%020000d' 1; exit 7";
    expect(
      (
        await f.post("/cron/plans", {
          id: "plan",
          localAt: "2031-12-09T11:00",
          name: "check",
          action: {
            type: "bash",
            payload: { conversationId: "chat", ...cronBashDefaults, command, retries: 2, notify: "failure" },
          },
        })
      ).statusCode,
    ).toBe(201);
    f.service.cron.start();
    expect((await f.post(path + "/run", { requestId: "manual", expectedRevision: 1 })).statusCode).toBe(200);
    const run = await terminal(f, "failed");
    expect(await readFile(join(f.cwd, "attempts"), "utf8")).toBe("xxx");
    expect(
      run.bash?.attempts.map((attempt) => [attempt.state, attempt.exitCode, attempt.truncated, attempt.output?.length]),
    ).toEqual(Array.from({ length: 3 }, () => ["failed", 7, true, 16_000]));
    expect(run.bash?.notification?.state).toBe("pending");
    expect(f.store.cronPlans()[0]).toMatchObject({ enabled: false, pauseReason: "failed" });
  });

  it("keeps the persisted original attempt in review after interruption without starting the command", async () => {
    const f = await setup();
    const plan = {
      id: "plan",
      localAt: "2031-12-09T11:00",
      name: "interrupted",
      action: {
        type: "bash",
        payload: {
          conversationId: "chat",
          ...cronBashDefaults,
          retries: 3,
          notify: "always",
          command: "printf x >> rerun",
        },
      },
    };
    expect((await f.post("/cron/plans", plan)).statusCode).toBe(201);
    const run = (await f.post(path + "/run", { requestId: "manual", expectedRevision: 1 })).json() as CronRun;
    f.store.saveCronRun({
      ...run,
      state: "active",
      bash: { attempts: [{ state: "running", startedAt: run.createdAt }] },
    });
    await f.close();
    const restarted = f.open();
    restarted.service.cron.start();
    expect(restarted.store.cronRun(run.id)).toMatchObject({
      state: "unknown",
      bash: { attempts: [{ state: "unknown", startedAt: run.createdAt }] },
    });
    expect(restarted.store.cronRun(run.id)?.bash?.notification).toBeUndefined();
    await expect(readFile(join(f.cwd, "rerun"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(restarted.store.cronRuns()).toHaveLength(1);
  });

  it("defers an already queued, never-started notification during an orderly shutdown", async () => {
    const f = await setup();
    configureFixtureAgent(f.service, "agent");
    f.starts.mockImplementationOnce(() => {
      let finish!: (result: { output: string }) => void;
      const completion = new Promise<{ output: string }>((resolve) => {
        finish = resolve;
      });
      return { completion, cancel: async () => finish({ output: "cancelled fixture" }) };
    });
    f.service.submit({ id: "interactive", conversationId: "chat", input: "occupy agent" });
    await vi.waitFor(() => expect(f.starts).toHaveBeenCalledTimes(1));
    expect(
      (
        await f.post("/cron/plans", {
          id: "plan",
          localAt: "2031-12-09T11:00",
          name: "delivery",
          action: {
            type: "bash",
            payload: { conversationId: "chat", ...cronBashDefaults, notify: "always", command: "printf x >> marker" },
          },
        })
      ).statusCode,
    ).toBe(201);
    f.service.cron.start();
    expect((await f.post(path + "/run", { requestId: "manual", expectedRevision: 1 })).statusCode).toBe(200);
    const run = await terminal(f, "completed");
    f.service.cron.tick();
    const notificationId = f.store.cronRun(run.id)?.bash?.notification?.executionId;
    expect(notificationId).toBeDefined();
    expect(f.store.execution(notificationId!)).toMatchObject({ status: "queued", attempts: 0 });
    expect(f.starts).toHaveBeenCalledTimes(1);
    await f.close();
    const restarted = f.open();
    expect(restarted.store.cronRun(run.id)?.bash?.notification).toMatchObject({
      state: "pending",
      shutdownDeferred: true,
    });
    restarted.service.cron.start();
    await vi.waitFor(() => expect(restarted.store.execution(notificationId!)?.status).toBe("completed"));
    expect(restarted.store.cronRun(run.id)?.bash?.notification).toMatchObject({
      state: "accepted",
      executionId: notificationId,
    });
    expect(await readFile(join(f.cwd, "marker"), "utf8")).toBe("x");
    expect(restarted.store.cronRuns()).toHaveLength(1);
  });
});
