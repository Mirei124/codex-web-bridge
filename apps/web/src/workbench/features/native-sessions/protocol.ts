import type { NativeSessionOutputs, NativeSessionRequest, Project } from "@cwb/runtime-core";
import type { NativeSessionsClient } from "../../native-sessions-client";

export async function nativeOutput<K extends keyof NativeSessionOutputs>(
  client: NativeSessionsClient,
  input: NativeSessionRequest<K>["input"],
  operation: K,
): Promise<NativeSessionOutputs[K]> {
  const target = client.identity();
  if (!target) throw Error("设备未连接，请先重新读取。");
  const result = await client.perform({ target, operation, input } as NativeSessionRequest);
  if ("operation" in result && result.operation === operation) return result.value as NativeSessionOutputs[K];
  if ("message" in result) throw Object.assign(Error(result.message), { nativeStatus: result.state });
  throw Error("收到的原生会话响应与本次读取不匹配。");
}

export function matchingNativeProject(projects: readonly Project[], cwd: string) {
  const matches = projects.filter((project) => !project.archived && project.cwd === cwd);
  return matches.length === 1 ? matches[0]!.id : "";
}
