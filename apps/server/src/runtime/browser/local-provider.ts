import type { BrowserHumanReturnInput, BrowserReturnDetails } from "@cwb/runtime-core";
import { mkdir, lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { createLocalBrowserEndpoint } from "@cwb/server-connection/browser-local";
import { IpcBrowserHost } from "./ipc-port.js";
import type { RuntimeService } from "../service.js";
import { RuntimeServiceError } from "../service-errors.js";
/** Local process authority only. Never mounted under the business HTTP API. */
export async function startLocalBrowserProvider(service: RuntimeService, dataDir: string) {
  if (service.connectionRole !== "primary")
    throw Error("Only an independent primary can publish local browser binding");
  const directory = resolve(dataDir, "browser-bindings");
  await mkdir(directory, { mode: 0o700 }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  const info = await lstat(directory);
  if (info.isSymbolicLink() || !info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
    throw Error("Browser binding directory must be an owned private directory");
  const hosts = new Set<IpcBrowserHost>();
  const endpoint = await createLocalBrowserEndpoint({
    runtimeInstanceId: service.instanceId,
    descriptorDirectory: directory,
    async bind(channel, context) {
      let host: IpcBrowserHost | undefined;
      try {
        host = await IpcBrowserHost.connect(channel, service.instanceId);
        if (!host || host.instanceId !== context.hostInstanceId || context.runtimeInstanceId !== service.instanceId)
          throw Error("Authenticated browser host identity does not match native IPC");
        context.assertCurrent();
        const providerGeneration = service.attachBrowserProvider(host);
        const source = host;
        hosts.add(source);
        channel.on("disconnect", () => {
          source.dispose();
          hosts.delete(source);
        });
        let detached = false;
        const current = () => {
          if (
            detached ||
            service.browsers.providers.generation !== providerGeneration ||
            service.browsers.providers.host?.instanceId !== source.instanceId
          )
            throw new RuntimeServiceError("原浏览器绑定已失效，不能将操作转移给新提供者。", 409);
        };
        return {
          providerGeneration,
          async manual(action, input) {
            current();
            if (!service.browsers.acceptsContinuations)
              throw new RuntimeServiceError("原浏览器宿主已撤权，不能执行人工操作。", 409);
            const agentId = input.agentId as string,
              state = service.browsers.snapshot(agentId).state;
            const stopped =
              state.stopProof?.hostInstanceId === state.hostInstanceId &&
              state.stopProof?.runtimeInstanceId === state.runtimeInstanceId;
            if (state.hostInstanceId && state.hostInstanceId !== source.instanceId && !stopped)
              throw new RuntimeServiceError("旧宿主尚无停止证明，新提供者不能核对或恢复该租约。", 409);
            switch (action) {
              case "human":
                if (input.action === "open")
                  return service.browsers.openHumanSession(
                    agentId,
                    input as unknown as { sessionId: string; expectedRevision: number },
                  );
                if (input.action === "close")
                  return service.browsers.closeHumanSession(
                    agentId,
                    input as unknown as {
                      sessionId: string;
                      requestId: string;
                      expectedRevision: number;
                      handoff?: boolean;
                    } & BrowserHumanReturnInput,
                  );
                return service.browsers.inspectHumanSession(agentId, input.sessionId as string);
              case "takeover":
                return service.browsers.takeOver(agentId, {
                  id: input.id as string,
                  expectedRevision: input.expectedRevision as number,
                  expectedLeaseId: input.expectedLeaseId as string,
                  cancelRequestId: input.cancelRequestId as string | undefined,
                });
              case "finish":
                return service.browsers.completeTakeover(agentId, input.takeoverId as string, {
                  requestId: input.requestId as string,
                  expectedRevision: input.expectedRevision as number,
                  details: input.details as BrowserReturnDetails | undefined,
                });
              case "review":
                return service.browsers.confirmReview(agentId, {
                  requestId: input.requestId as string,
                  fingerprint: input.fingerprint as string,
                });
              case "reconcile":
                return service.browsers.reconcile(agentId, input.operationId as string);
            }
          },
          async detach() {
            current();
            await service.detachBrowserProvider(source.instanceId);
            detached = true;
          },
        };
      } catch (error) {
        host?.dispose();
        throw error;
      }
    },
  });
  return {
    descriptorPath: endpoint.descriptorPath,
    seal: endpoint.seal,
    drain: endpoint.drain,
    async close() {
      await endpoint.close();
      for (const host of hosts) host.dispose();
      hosts.clear();
    },
  };
}
