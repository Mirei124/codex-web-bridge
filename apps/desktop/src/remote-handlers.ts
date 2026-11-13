import type { RemoteDirectorySelection } from "@cwb/runtime-core";
import type { RuntimeHost } from "./runtime-host.js";
import {
  remoteHostId,
  remotePreviewInput,
  remoteConfirmInput,
  remoteConnectionInput,
  remoteLifecycleInput,
  remoteTargetInput,
  remoteMutationInput,
  remoteProjectTargetInput,
  remoteProjectMutationInput,
} from "./remote-policy.js";
/** Installed only through main's trusted top-frame IPC wrapper. Native capabilities never cross purposes. */
export function registerRemoteHandlers(
  handle: (channel: string, action: (value: unknown) => unknown) => void,
  host: RuntimeHost,
  chooseIdentity: () => Promise<string | undefined>,
  onDirectorySelected?: (selection: RemoteDirectorySelection) => void,
) {
  handle("workbench:remote-projects", (value) => host.remoteProjects(remoteProjectTargetInput(value, "list")));
  handle("workbench:remote-project", (value) => host.remoteProject(remoteProjectTargetInput(value, "project")));
  handle("workbench:remote-project-operation", (value) =>
    host.remoteProjectOperation(remoteProjectTargetInput(value, "operation")),
  );
  handle("workbench:create-remote-project", (value) =>
    host.createRemoteProject(remoteProjectMutationInput(value, "create")),
  );
  handle("workbench:update-remote-project", (value) =>
    host.updateRemoteProject(remoteProjectMutationInput(value, "update")),
  );
  const identities = new Set<string>(),
    previews = new Map<string, { fingerprint: string; expiresAt: number }>();
  handle("workbench:choose-ssh-identity-file", async () => {
    const path = await chooseIdentity();
    if (path) identities.add(path);
    return path;
  });
  handle("workbench:remote-hosts", () => host.remoteHosts());
  handle("workbench:preview-remote-host", async (value) => {
    const input = remotePreviewInput(value, identities),
      result = await host.previewRemoteHost(input);
    for (const [id, preview] of previews) if (preview.expiresAt < Date.now()) previews.delete(id);
    previews.set(result.previewId, { fingerprint: result.fingerprint, expiresAt: Date.parse(result.expiresAt) });
    return result;
  });
  handle("workbench:confirm-remote-host", (value) => {
    const input = remoteConfirmInput(value),
      preview = previews.get(input.previewId);
    if (!preview || preview.expiresAt <= Date.now() || preview.fingerprint !== input.fingerprint)
      throw Object.assign(new Error("请先在当前窗口预览并确认 SSH 主机指纹。"), { statusCode: 400 });
    return host.confirmRemoteHost(input);
  });
  handle("workbench:connect-remote-host", (value) => host.connectRemoteHost(remoteConnectionInput(value)));
  handle("workbench:disconnect-remote-host", (value) => host.disconnectRemoteHost(remoteHostId(value)));
  handle("workbench:remote-host-state", (value) => host.remoteHostState(remoteHostId(value)));
  handle("workbench:remote-host-operations", (value) => host.remoteHostOperations(remoteHostId(value)));
  handle("workbench:start-remote-host", (value) => host.startRemoteHost(remoteLifecycleInput(value)));
  handle("workbench:stop-remote-host", (value) => host.stopRemoteHost(remoteLifecycleInput(value, true)));
  handle("workbench:remote-snapshot", (value) => host.remoteSnapshot(remoteTargetInput(value, "snapshot")));
  handle("workbench:remote-directory-list", (value) =>
    host.remoteDirectoryList(remoteTargetInput(value, "directories")),
  );
  handle("workbench:select-remote-directory", async (value) => {
    const target = remoteTargetInput(value, "select"),
      selection = await host.selectRemoteDirectory(target);
    if (
      selection.hostId !== target.hostId ||
      selection.instanceId !== target.instanceId ||
      !Number.isFinite(Date.parse(selection.expiresAt))
    )
      throw Object.assign(new Error("远端目录选择回执不匹配。"), { statusCode: 502 });
    onDirectorySelected?.(selection);
    return selection;
  });
  handle("workbench:remote-engine-configurations", (value) =>
    host.remoteEngineConfigurations(remoteTargetInput(value, "profiles")),
  );
  handle("workbench:remote-agent-engine-configuration", (value) =>
    host.remoteAgentEngineConfiguration(remoteTargetInput(value, "binding")),
  );
  handle("workbench:remote-execution", (value) => host.remoteExecution(remoteTargetInput(value, "execution")));
  handle("workbench:remote-runtime-operations", (value) =>
    host.remoteRuntimeOperations(remoteTargetInput(value, "operations")),
  );
  handle("workbench:create-remote-engine-configuration", (value) =>
    host.createRemoteEngineConfiguration(remoteMutationInput(value, "profile")),
  );
  handle("workbench:create-remote-agent", (value) => host.createRemoteAgent(remoteMutationInput(value, "agent")));
  handle("workbench:select-remote-engine-configuration", (value) =>
    host.selectRemoteEngineConfiguration(remoteMutationInput(value, "binding")),
  );
  handle("workbench:create-remote-conversation", (value) =>
    host.createRemoteConversation(remoteMutationInput(value, "conversation")),
  );
  handle("workbench:change-remote-directory", (value) =>
    host.changeRemoteDirectory(remoteMutationInput(value, "directory")),
  );
  handle("workbench:send-remote-message", (value) => host.sendRemoteMessage(remoteMutationInput(value, "message")));
  handle("workbench:cancel-remote-execution", (value) =>
    host.cancelRemoteExecution(remoteMutationInput(value, "cancel")),
  );
  handle("workbench:reconcile-remote-execution", (value) =>
    host.reconcileRemoteExecution(remoteMutationInput(value, "reconcile")),
  );
  handle("workbench:steer-remote-message", (value) => host.steerRemoteMessage(remoteMutationInput(value, "steer")));
  handle("workbench:respond-remote", (value) => host.respondRemote(remoteMutationInput(value, "respond")));
}
