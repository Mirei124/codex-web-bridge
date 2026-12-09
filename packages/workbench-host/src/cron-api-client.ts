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
  cronSnapshot(): ReturnType<DesktopBridge["cronSnapshot"]> {
    return this.call("GET", "/cron/snapshot");
  }
  createCronPlan(input: Parameters<DesktopBridge["createCronPlan"]>[0]): ReturnType<DesktopBridge["createCronPlan"]> {
    return this.call("POST", "/cron/plans", {
      id: input.id,
      name: input.name,
      ...(input.localAt === undefined ? { expression: input.expression } : { localAt: input.localAt }),
      action: { type: "agent.message", payload: { conversationId: input.conversationId, input: input.input } },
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
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/run`, { requestId: input.requestId });
  }
  async cancelCronPending(input: Parameters<DesktopBridge["cancelCronPending"]>[0]): Promise<void> {
    await this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/cancel-pending`, { runId: input.runId });
  }
  async deleteCronPlan(id: string): Promise<void> {
    await this.call("DELETE", `/cron/plans/${encodeURIComponent(id)}`);
  }
}
