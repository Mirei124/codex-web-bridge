export type BrowserCommand =
  | { kind: "snapshot" }
  | { kind: "navigate"; url: string }
  | { kind: "click"; ref: string; snapshotId: string }
  | { kind: "fill"; ref: string; snapshotId: string; text: string }
  | { kind: "press"; key: "Enter" | "Tab" | "Escape" | "Backspace" | "ArrowDown" | "ArrowUp" }
  | { kind: "scroll"; direction: "up" | "down"; pixels: number }
  | { kind: "screenshot" };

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
  if (typeof value !== "string" || value.length > 8192) throw new BrowserHostError("网页地址无效。");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new BrowserHostError("仅支持无内嵌凭据的 HTTP/HTTPS 网页。");
  return url.href;
}

/** No selectors, raw JavaScript, extra CLI flags, upload or caller-selected paths. */
export function commandArgs(command: BrowserCommand): string[] {
  const keys: Record<BrowserCommand["kind"], string[]> = {
    snapshot: ["kind"],
    navigate: ["kind", "url"],
    click: ["kind", "ref", "snapshotId"],
    fill: ["kind", "ref", "snapshotId", "text"],
    press: ["kind", "key"],
    scroll: ["kind", "direction", "pixels"],
    screenshot: ["kind"],
  };
  if (!command || !keys[command.kind] || Object.keys(command).some((key) => !keys[command.kind].includes(key)))
    throw new BrowserHostError("不支持此浏览器操作。");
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
  if (
    !["up", "down"].includes(command.direction) ||
    !Number.isInteger(command.pixels) ||
    command.pixels < 1 ||
    command.pixels > 3000
  )
    throw new BrowserHostError("滚动参数无效。");
  return ["scroll", command.direction, String(command.pixels)];
}
