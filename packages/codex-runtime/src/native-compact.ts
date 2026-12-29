import { CodexRpcError, type CodexClient, type RpcNotification } from "@cwb/codex-client";

export type CodexCompactResult = { state: "completed" | "failed" | "unknown" | "cancelled"; nativeTurnId?: string };

export async function compactCodexThread(
  client: CodexClient,
  threadId: string,
  signal: AbortSignal,
): Promise<CodexCompactResult> {
  if (signal.aborted) return { state: "cancelled" };
  let resolve!: (value: CodexCompactResult) => void;
  const completion = new Promise<CodexCompactResult>((answer) => (resolve = answer));
  let nativeTurnId: string | undefined;
  let sawCompaction = false;
  const abort = () => resolve({ state: "unknown", nativeTurnId });
  const notice = ({ method, params }: RpcNotification) => {
    if (!params || typeof params !== "object" || Array.isArray(params) || params.threadId !== threadId) return;
    const turn = params.turn;
    if (
      method === "turn/started" &&
      turn &&
      typeof turn === "object" &&
      !Array.isArray(turn) &&
      typeof turn.id === "string"
    )
      nativeTurnId ??= turn.id;
    else if (
      method === "item/completed" &&
      params.turnId === nativeTurnId &&
      params.item &&
      typeof params.item === "object" &&
      !Array.isArray(params.item) &&
      params.item.type === "contextCompaction"
    )
      sawCompaction = true;
    else if (
      method === "turn/completed" &&
      nativeTurnId &&
      turn &&
      typeof turn === "object" &&
      !Array.isArray(turn) &&
      turn.id === nativeTurnId
    ) {
      const state =
        turn.status === "completed" && sawCompaction
          ? "completed"
          : turn.status === "failed"
            ? "failed"
            : turn.status === "interrupted"
              ? "cancelled"
              : "unknown";
      resolve({ state, nativeTurnId });
    }
  };
  client.on("notification", notice);
  client.once("transportClose", abort);
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 60000);
  try {
    // Return promptly on service shutdown or disconnection, even before an acknowledgement.
    return await Promise.race([
      completion,
      client.request("thread/compact/start", { threadId }).then(
        () => completion,
        (error: unknown) => ({ state: error instanceof CodexRpcError ? "failed" : "unknown" }) as const,
      ),
    ]);
  } finally {
    clearTimeout(timer);
    client.off("notification", notice);
    client.off("transportClose", abort);
    signal.removeEventListener("abort", abort);
  }
}
