import { it, expect } from "vitest";
import { engineSummaryReply, enginePreviewReply, engineReceiptReply } from "./engine-replies.js";
const id = "11111111-1111-4111-8111-111111111111",
  previewId = "22222222-2222-4222-8222-222222222222";
const summary = {
  id,
  revision: 1,
  engine: "codex",
  name: "profile",
  model: "model",
  authentication: "api-key",
  endpointOrigin: "https://api.example.test",
};
it("rebuilds public profile/preview/receipt DTOs and rejects full private endpoints or cross-target proofs", () => {
  const profile = engineSummaryReply({ ...summary, key: "private", baseUrl: "private", accountId: "private" });
  expect(JSON.stringify(profile)).not.toContain("private");
  expect(() => engineSummaryReply({ ...summary, endpointOrigin: "https://api.example.test/private/path" })).toThrow();
  const preview = enginePreviewReply({
    id: previewId,
    supported: true,
    model: "model",
    endpointOrigin: summary.endpointOrigin,
    authentication: "api-key",
    issues: [],
    exclusions: [],
    key: "private",
  });
  expect(JSON.stringify(preview)).not.toContain("private");
  expect(enginePreviewReply({ ...preview, authentication: "bearer", token: "private" })).toEqual({
    ...preview,
    authentication: "bearer",
  });
  expect(() =>
    enginePreviewReply({ ...preview, endpointOrigin: "https://user:secret@api.example.test?key=secret" }),
  ).toThrow();
  expect(engineSummaryReply({ ...summary, engine: "claude", authentication: "bearer", key: "private" })).toEqual({
    ...summary,
    engine: "claude",
    authentication: "bearer",
  });
  expect(
    engineReceiptReply(
      {
        previewId,
        engine: "codex",
        state: "confirmed",
        reference: { id, revision: 1 },
        configuration: { ...summary, key: "private" },
        token: "private",
      },
      "codex",
      previewId,
    ),
  ).toMatchObject({ state: "confirmed", reference: { id, revision: 1 } });
  expect(() =>
    engineReceiptReply(
      { previewId, engine: "codex", state: "confirmed", reference: { id, revision: 2 }, configuration: summary },
      "codex",
      previewId,
    ),
  ).toThrow();
  expect(() =>
    engineReceiptReply(
      { previewId, engine: "codex", state: "deleted", reference: { id, revision: 1 } },
      "codex",
      previewId,
      id,
    ),
  ).toThrow();
});
