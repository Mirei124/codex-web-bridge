import { isBrowserCommand, browserCommandUrl, type BrowserCommand } from "@cwb/runtime-core";
export type { BrowserCommand } from "@cwb/runtime-core";

export class BrowserHostError extends Error {
  constructor(
    message: string,
    readonly outcome: "not-sent" | "unknown" = "not-sent",
  ) {
    super(message);
    this.name = "BrowserHostError";
  }
}

export function browserUrl(value: string): string {
  try {
    return browserCommandUrl(value);
  } catch (error) {
    throw new BrowserHostError(error instanceof Error ? error.message : "网页地址无效。");
  }
}

/** No selectors, raw JavaScript, extra CLI flags, upload or caller-selected paths. */
export function commandArgs(command: BrowserCommand): string[] {
  if (!isBrowserCommand(command)) throw new BrowserHostError("不支持此浏览器操作。");
  if (command.kind.startsWith("tabs_")) throw new BrowserHostError("标签操作不能传给网页驱动。");
  if (command.kind === "snapshot") return ["snapshot", "-i"];
  if (command.kind === "screenshot") return [];
  if (command.kind === "navigate") return ["open", browserUrl(command.url)];
  if (command.kind === "click" || command.kind === "fill") {
    if (!/^@e[1-9]\d{0,6}$/.test(command.ref)) throw new BrowserHostError("网页引用无效，请重新读取页面。");
    if (typeof command.snapshotId !== "string" || !/^[0-9a-f-]{36}$/.test(command.snapshotId))
      throw new BrowserHostError("网页读取凭据无效。");
    if (command.kind === "click") return ["click", command.ref];
    if (
      typeof command.text !== "string" ||
      command.text.length > 32768 ||
      command.text.includes("\0") ||
      command.text.startsWith("-")
    )
      throw new BrowserHostError("填写内容过长或无效。");
    return ["fill", command.ref, command.text];
  }
  if (command.kind === "press") {
    if (!["Enter", "Tab", "Escape", "Backspace", "ArrowDown", "ArrowUp"].includes(command.key))
      throw new BrowserHostError("不支持此按键。");
    return ["press", command.key];
  }
  if (command.kind !== "scroll") throw new BrowserHostError("不支持此浏览器操作。");
  if (
    !["up", "down"].includes(command.direction) ||
    !Number.isInteger(command.pixels) ||
    command.pixels < 1 ||
    command.pixels > 3000
  )
    throw new BrowserHostError("滚动参数无效。");
  return ["scroll", command.direction, String(command.pixels)];
}
