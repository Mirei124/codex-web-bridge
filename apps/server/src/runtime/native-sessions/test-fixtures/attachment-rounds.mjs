import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Follow the same fixed dispatch and staging path as the desktop and dashboard.
export async function verifyAttachmentRounds(runtime, cwd, engine, requests) {
  const data =
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPUilrLgA0wYRUdtBIA8msBQRkkCsEAAAAASUVORK5CYII=";
  const call = async (operation, input) =>
    (await runtime.nativeTransport.execute({ operation, input, target: runtime.nativeTransport.identity() })).value;
  const { directoryId } = await call("selectDirectory", { path: cwd });
  const location = { engine, directoryId };
  async function round(operation, target, withImage) {
    const requestId = randomUUID();
    let imageIds;
    if (withImage) {
      const imageId = randomUUID();
      await call("uploadImage", {
        ...target,
        requestId,
        imageId,
        total: Buffer.from(data, "base64").length,
        offset: 0,
        data,
      });
      imageIds = [imageId];
    }
    const previous = requests.length;
    await call(operation, {
      ...target,
      requestId,
      input: withImage ? "" : "NS14_TEXT_ONLY",
      ...(imageIds ? { imageIds } : {}),
      ...(operation === "start" ? { projectId: null } : { acknowledgeRisk: true }),
    });
    await runtime.nativeExecution.drained();
    const receipt = await call("executionReceipt", {
      requestId,
      engine,
      ...(operation === "enqueue" ? { association: target } : {}),
    });
    assert.equal(receipt.state, "completed", JSON.stringify(receipt));
    assert.equal(requests.length, previous + 1);
    const body = requests.at(-1).body ?? requests.at(-1);
    const userMessages = (body.input ?? body.messages).filter(({ role }) => role === "user");
    const contents = userMessages.map(({ content }) =>
      Array.isArray(content) ? content : [{ type: "text", text: content }],
    );
    if (withImage) {
      const imageType = engine === "codex" ? "input_image" : "image";
      const image = contents.flat().filter(({ type }) => type === imageType);
      assert.equal(image.length, 1, JSON.stringify(contents.map((blocks) => blocks.map(({ type }) => type))));
      const turn = contents.find((blocks) => blocks.includes(image[0]));
      assert(!turn.some(({ text }) => typeof text === "string" && !text.trim()));
      assert(!JSON.stringify(turn).includes("CWB_SYNTHETIC_PRIVATE"));
      if (engine === "codex") {
        assert.equal(turn.length, 1);
        assert.equal(image[0].image_url, `data:image/png;base64,${data}`);
      } else assert.equal(image[0].source.data, data);
    } else {
      const turn = contents.findLast((blocks) => blocks.some(({ text }) => text === "NS14_TEXT_ONLY"));
      assert(turn);
      assert(!turn.some(({ type }) => type === "image" || type === "input_image"));
    }
    const { entries } = await call("associations", {});
    const association = entries.find((entry) => entry.id === receipt.associationId && entry.engine === engine);
    assert(association);
    const { environmentId, deviceId } = association;
    return { associationId: association.id, source: { engine, environmentId, deviceId } };
  }
  const text = await round("start", location, false);
  await round("enqueue", text, true);
  const image = await round("start", location, true);
  await round("enqueue", image, false);
}
