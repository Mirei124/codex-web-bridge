import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyManagementRounds(runtime, target, engine) {
  const host = runtime.nativeTransport.identity();
  const call = async (operation, input) =>
    (await runtime.nativeTransport.execute({ target: host, operation, input })).value;
  async function change(action) {
    const before = await call("managementState", target);
    const requestId = randomUUID();
    const input = {
      ...target,
      requestId,
      proof: before.proof,
      expectedRevision: before.revision,
      change: action,
      ...(engine === "claude" ? { acknowledgeRisk: true } : {}),
    };
    const accepted = await call("manage", input);
    assert.equal(accepted.state, "accepted", JSON.stringify(accepted));
    await runtime.nativeManagement.drained();
    const checked = await call("managementReceipt", { ...target, requestId });
    assert.equal(checked.state, "confirmed", JSON.stringify(checked));
    assert.deepEqual(await call("manage", input), checked);
    return call("managementState", target);
  }
  const title = "NS15 原生会话改名";
  assert.equal((await change({ type: "rename", title })).title, title);
  const archived = await change({ type: "archive" });
  assert.equal(archived.archived, true);
  assert.equal(archived.archiveScope, engine === "codex" ? "native" : "workbench");
  assert(!(await call("directory", {})).entries.some((entry) => entry.id === target.associationId));
  assert((await call("directory", { archived: true })).entries.some((entry) => entry.id === target.associationId));
  assert.equal((await runtime.nativeHistory.readAssociated(target)).session.archived, engine === "codex");
  assert.equal((await change({ type: "restore" })).archived, false);
  assert((await call("directory", {})).entries.some((entry) => entry.id === target.associationId));
}
