import type { RemotePaneOrigin } from "../conversation/remote-panes";
import type { DevicesClient } from "../devices/client";
import { beforeRemoteDispatch } from "../devices/source-scope";
import { randomId } from "../../random-id";
import { knownIntentRejection } from "../../store/intent-store";
import { workerPendingSource } from "./target";

const sent = new WeakMap<DevicesClient, Map<string, string>>();

export async function continueRemoteConfiguration(
  client: DevicesClient,
  origin: RemotePaneOrigin,
  executionId: string,
) {
  const { primaryInstanceId, ...target } = origin;
  if (client.sources.owner !== primaryInstanceId) throw beforeRemoteDispatch("原执行设备所属主 Server 已变化。");
  const unresolved = client
    .getSnapshot()
    .mutations[origin.hostId]?.find(
      (item) =>
        item.instanceId === target.instanceId &&
        item.target === executionId &&
        item.action === "continueConfiguration" &&
        (item.state === "sending" || item.state === "unknown"),
    );
  let requests = sent.get(client);
  if (!requests) {
    requests = new Map();
    sent.set(client, requests);
  }
  const key = JSON.stringify([workerPendingSource(primaryInstanceId, target.hostId, target.instanceId), executionId]);
  const requestId = requests.get(key) ?? unresolved?.requestId ?? randomId();
  requests.set(key, requestId);
  try {
    await client.mutation(
      target,
      () => client.bridge.continueRemoteConfigurationConflict({ ...target, executionId, requestId }),
      { requestId, action: "continueConfiguration" },
    );
    requests.delete(key);
  } catch (error) {
    if (knownIntentRejection(error)) requests.delete(key);
    throw error;
  }
}
