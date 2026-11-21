import { describe, expect, it } from "vitest";
import { enqueue, finishJob, initialState, type DemoState } from "./model";

const fresh = (): DemoState => structuredClone(initialState);
function job(id: string, agentId: string, conversationId: string) {
  return { id, agentId, conversationId, text: `message-${id}`, source: "会话" };
}
describe("demo Agent queue", () => {
  it("serializes the same Agent across contexts without merging conversation histories", () => {
    const before = fresh();
    let state = enqueue(before, job("a", "lin", "site-chat"));
    state = enqueue(state, job("b", "lin", "group"));
    state = enqueue(state, job("c", "chen", "design-chat"));
    expect(state.jobs.map((item) => item.status)).toEqual(["running", "queued", "running"]);
    state = finishJob(state, "a");
    expect(state.jobs.find((item) => item.id === "b")).toMatchObject({ status: "running", conversationId: "group" });
    expect(state.conversations).toEqual(before.conversations);
    expect(before.jobs).toEqual([]);
  });
  it("inserts ahead of waiting calls without interrupting the running call", () => {
    let state = enqueue(fresh(), job("a", "lin", "site-chat"));
    state = enqueue(state, job("b", "lin", "group"));
    state = enqueue(state, job("c", "lin", "site-chat"), true);
    state = finishJob(state, "a");
    expect(state.jobs.find((item) => item.id === "c")?.status).toBe("running");
    expect(state.jobs.find((item) => item.id === "b")?.status).toBe("queued");
  });
  it("cancels queued calls without starting a second call and advances after cancelling the active one", () => {
    let state = enqueue(fresh(), job("a", "lin", "site-chat"));
    state = enqueue(state, job("b", "lin", "group"));
    state = enqueue(state, job("c", "lin", "site-chat"));
    state = finishJob(state, "b", true);
    expect(state.jobs.map((item) => item.status)).toEqual(["running", "cancelled", "queued"]);
    state = finishJob(state, "a", true);
    expect(state.jobs.map((item) => item.status)).toEqual(["cancelled", "cancelled", "running"]);
    expect(finishJob(state, "a")).toBe(state);
  });
});
