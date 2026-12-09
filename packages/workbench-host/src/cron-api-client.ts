import type { DesktopBridge } from "@cwb/desktop-contracts";
import { GroupApiClient } from "./group-api-client.js";

export abstract class CronApiClient extends GroupApiClient {
  cronManualReceipt(
    input: Parameters<DesktopBridge["cronManualReceipt"]>[0],
  ): ReturnType<DesktopBridge["cronManualReceipt"]> {
    return this.call(
      "GET",
      `/cron/plans/${encodeURIComponent(input.id)}/manual-requests/${encodeURIComponent(input.requestId)}`,
    );
  }
  cronRunDetails(input: Parameters<DesktopBridge["cronRunDetails"]>[0]): ReturnType<DesktopBridge["cronRunDetails"]> {
    return this.call("GET", `/cron/runs/${encodeURIComponent(input.runId)}`);
  }
  cronSnapshot(): ReturnType<DesktopBridge["cronSnapshot"]> {
    return this.call("GET", "/cron/snapshot");
  }
  createCronPlan(input: Parameters<DesktopBridge["createCronPlan"]>[0]): ReturnType<DesktopBridge["createCronPlan"]> {
    return this.call("POST", "/cron/plans", {
      id: input.id,
      name: input.name,
      ...(input.localAt === undefined ? { expression: input.expression } : { localAt: input.localAt }),
      action: input.bash
        ? { type: "bash", payload: { conversationId: input.conversationId, ...input.bash } }
        : { type: "agent.message", payload: { conversationId: input.conversationId, input: input.input } },
    });
  }
  editCronPlan(input: Parameters<DesktopBridge["editCronPlan"]>[0]): ReturnType<DesktopBridge["editCronPlan"]> {
    const { id, ...body } = input;
    return this.call("POST", `/cron/plans/${encodeURIComponent(id)}/edit`, body);
  }
  enableCronPlan(input: Parameters<DesktopBridge["enableCronPlan"]>[0]): ReturnType<DesktopBridge["enableCronPlan"]> {
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/enabled`, { enabled: input.enabled });
  }
  runCronPlan(input: Parameters<DesktopBridge["runCronPlan"]>[0]): ReturnType<DesktopBridge["runCronPlan"]> {
    const { id, ...body } = input;
    return this.call("POST", `/cron/plans/${encodeURIComponent(id)}/run`, body);
  }
  stopCronBash(input: Parameters<DesktopBridge["stopCronBash"]>[0]): ReturnType<DesktopBridge["stopCronBash"]> {
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/stop-bash`, { runId: input.runId });
  }
  async cancelCronPending(input: Parameters<DesktopBridge["cancelCronPending"]>[0]): Promise<void> {
    await this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/cancel-pending`, { runId: input.runId });
  }
  async deleteCronPlan(id: string): Promise<void> {
    await this.call("DELETE", `/cron/plans/${encodeURIComponent(id)}`);
  }
  remoteCronRunDetails(
    input: Parameters<DesktopBridge["remoteCronRunDetails"]>[0],
  ): ReturnType<DesktopBridge["remoteCronRunDetails"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/runs/${encodeURIComponent(input.runId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteCronSnapshot(
    input: Parameters<DesktopBridge["remoteCronSnapshot"]>[0],
  ): ReturnType<DesktopBridge["remoteCronSnapshot"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/snapshot?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteCronManualReceipt(
    input: Parameters<DesktopBridge["remoteCronManualReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteCronManualReceipt"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/plans/${encodeURIComponent(input.planId)}/manual-requests/${encodeURIComponent(input.manualRequestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  createRemoteCronPlan(
    input: Parameters<DesktopBridge["createRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["createRemoteCronPlan"]> {
    const { hostId, plan, ...rest } = input;
    const { conversationId, input: message, bash, ...fields } = plan;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans`, {
      ...rest,
      plan: {
        ...fields,
        action: bash
          ? { type: "bash", payload: { conversationId, ...bash } }
          : { type: "agent.message", payload: { conversationId, input: message } },
      },
    });
  }
  updateRemoteCronPlan(
    input: Parameters<DesktopBridge["updateRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/edit`,
      body,
    );
  }
  enableRemoteCronPlan(
    input: Parameters<DesktopBridge["enableRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["enableRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/enabled`,
      body,
    );
  }
  runRemoteCronPlan(
    input: Parameters<DesktopBridge["runRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["runRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/run`,
      body,
    );
  }
  stopRemoteCronBash(
    input: Parameters<DesktopBridge["stopRemoteCronBash"]>[0],
  ): ReturnType<DesktopBridge["stopRemoteCronBash"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/stop-bash`,
      body,
    );
  }
  cancelRemoteCronPending(
    input: Parameters<DesktopBridge["cancelRemoteCronPending"]>[0],
  ): ReturnType<DesktopBridge["cancelRemoteCronPending"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/cancel-pending`,
      body,
    );
  }
  removeRemoteCronPlan(
    input: Parameters<DesktopBridge["removeRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/remove`,
      body,
    );
  }
}
