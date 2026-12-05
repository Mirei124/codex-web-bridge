import type { StoredExecution } from "@cwb/runtime-core";
export const executionLabels: Record<StoredExecution["status"], string> = {
  "configuration-blocked": "等待修正配置",
  queued: "等待执行",
  running: "正在执行",
  retrying: "正在重试",
  completed: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
  unknown: "需要核对",
  paused: "已暂停",
};
