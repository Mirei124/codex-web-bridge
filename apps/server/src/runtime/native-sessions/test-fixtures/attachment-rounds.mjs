import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Follow the same fixed dispatch and staging path as the desktop and dashboard.
const validPng =
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPUilrLgA0wYRUdtBIA8msBQRkkCsEAAAAASUVORK5CYII=";

export async function verifyAttachmentRounds(runtime, cwd, engine, requests) {
  const data = validPng;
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

export function pngCases() {
  const valid = Buffer.from(validPng, "base64");
  const dataStart = valid.indexOf("IDAT") + 4;
  assert(dataStart > 4);
  const length = valid.readUInt32BE(dataStart - 8);
  const badCrc = Buffer.from(valid);
  badCrc[dataStart + length] ^= 1;
  return {
    valid,
    truncated: valid.subarray(0, dataStart + Math.floor(length / 2)),
    badCrc,
  };
}

/** Exercise the two native send entrances against the same known PNG bytes. */
export async function inspectDamagedAttachmentRounds(runtime, cwd, engine, requests) {
  const call = async (operation, input) =>
    (await runtime.nativeTransport.execute({ operation, input, target: runtime.nativeTransport.identity() })).value;
  const { directoryId } = await call("selectDirectory", { path: cwd });
  const starting = { engine, directoryId };
  let linked;
  for (const [sample, bytes] of Object.entries(pngCases())) {
    for (const mode of ["image-only", "with-text"]) {
      const data = bytes.toString("base64");
      const requestId = randomUUID();
      const imageId = randomUUID();
      const target = mode === "image-only" ? starting : linked;
      assert(target);
      const association = "associationId" in target ? target : undefined;
      const before = requests.length;
      const upload = () => call("uploadImage", { ...target, requestId, imageId, total: bytes.length, offset: 0, data });
      const receipt = () => call("executionReceipt", { requestId, engine, ...(association ? { association } : {}) });
      if (sample !== "valid") {
        await assert.rejects(upload(), { statusCode: 415 });
        assert.equal(await receipt(), null);
        assert.equal(requests.length, before);
        process.stdout.write(
          JSON.stringify({ probe: "NS21", engine, sample, mode, upload: 415, modelRequests: 0 }) + "\n",
        );
        continue;
      }

      assert.deepEqual(await upload(), { accepted: true });
      await call(association ? "enqueue" : "start", {
        ...target,
        requestId,
        ...(association ? { acknowledgeRisk: true } : { projectId: null }),
        input: association ? "NS21_IMAGE_WITH_TEXT" : "",
        imageIds: [imageId],
      });
      await runtime.nativeExecution.drained();
      const finished = await receipt();
      assert.equal(finished?.state, "completed", JSON.stringify(finished));
      assert.equal(requests.length, before + 1);
      const recorded = requests.at(-1).body ?? requests.at(-1);
      const turn = (recorded.input ?? recorded.messages).findLast(
        ({ role, content }) =>
          role === "user" &&
          Array.isArray(content) &&
          content.some(({ type }) => type === "input_image" || type === "image"),
      );
      const images = turn?.content.filter(({ type }) => type === "input_image" || type === "image");
      assert.equal(images?.length, 1);
      assert.equal(
        engine === "codex" ? images[0].image_url : images[0].source.data,
        engine === "codex" ? `data:image/png;base64,${data}` : data,
      );
      assert.equal(
        turn.content.some(({ text }) => text === "NS21_IMAGE_WITH_TEXT"),
        !!association,
      );
      if (!association) {
        const { entries } = await call("associations", {});
        const match = entries.find(({ id }) => id === finished.associationId);
        assert(match);
        const { id, deviceId, environmentId } = match;
        linked = { associationId: id, source: { engine, deviceId, environmentId } };
      }
      const history = await call("history", linked);
      assert(history.cache?.turns.at(-1)?.items.some(({ kind, hasImage }) => kind === "user" && hasImage));
      assert(!JSON.stringify(history).includes(data));
      assert(!JSON.stringify(history).includes("embeddedImages"));
      const version = history.cache.version;
      const manifest = await call("historyImages", { ...linked, version });
      const position = manifest.entries.find(({ turn }) => turn === history.cache.turns.length - 1);
      assert(position);
      assert.equal(position.count, 1);
      const image = await call("historyImage", {
        ...linked,
        version,
        turn: position.turn,
        item: position.item,
        image: 0,
      });
      assert.equal(image.mimeType, "image/png");
      assert.equal(image.data, data);
      assert.equal(requests.length, before + 1);

      process.stdout.write(
        JSON.stringify({ probe: "NS21", engine, sample, mode, upload: "accepted", modelRequests: 1 }) + "\n",
      );
    }
  }
}
