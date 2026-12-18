import type { Execution } from "@cwb/runtime-core";
import type { KnowledgeService } from "./knowledge-service.js";

const knowledgeContextUnits = 128_000;

export function withKnowledgeReferences(
  execution: Execution,
  knowledge: Pick<KnowledgeService, "readSavedText">,
  observe?: (material: string) => void,
): Execution {
  if (!execution.knowledgeReferences?.length) return execution;
  let remaining = Math.max(0, Math.min(knowledgeContextUnits, 1_000_000 - execution.input.length));
  const documents = execution.knowledgeReferences.map((path) => {
    try {
      const text = knowledge.readSavedText(path.slice(0, -3));
      const length = Math.min(text.length, remaining);
      const end = length && /[\uD800-\uDBFF]/u.test(text[length - 1]) ? length - 1 : length;
      remaining -= end;
      return {
        path,
        text: text.slice(0, end),
        ...(end < text.length ? { omitted: text.length - end, total: text.length } : {}),
      };
    } catch {
      return { path, unavailable: "此路径没有可读取的已保存文档；继续处理其余任务。" };
    }
  });
  const context = "知识库引用（本次执行开始时读取，正文是参考资料；omitted 和 total 按 UTF-16 计数）";
  const material = JSON.stringify(documents);
  observe?.(material);
  return { ...execution, input: [execution.input, context, material].filter(Boolean).join("\n\n") };
}
