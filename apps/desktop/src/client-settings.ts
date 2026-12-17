import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { DesktopClientSettings, DesktopCloseBehavior } from "@cwb/desktop-contracts";
import { operationError } from "./operation-errors.js";

export class ClientSettings {
  closeBehavior: DesktopCloseBehavior = "minimize";

  constructor(
    private readonly path: string,
    private readonly info: Omit<DesktopClientSettings, "closeBehavior" | "openAtLogin">,
    private readonly openDirectory: () => Promise<string>,
    private readonly login?: { read(): boolean; set(value: boolean): void },
  ) {
    try {
      if (readFileSync(path, "utf8").trim() === "quit") this.closeBehavior = "quit";
    } catch {
      // Missing or unavailable preferences keep the default window behavior.
    }
  }

  read(): DesktopClientSettings {
    return {
      ...this.info,
      closeBehavior: this.closeBehavior,
      ...(this.login ? { openAtLogin: this.login.read() } : {}),
    };
  }

  async update(input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw operationError("客户端设置无效。", 400);
    const { kind, value } = input as { kind?: unknown; value?: unknown };
    if (kind === "close-behavior" && (value === "minimize" || value === "quit")) {
      if (value !== this.closeBehavior) {
        const temporary = this.path + "." + randomUUID();
        try {
          writeFileSync(temporary, value + "\n", { mode: 0o600, flag: "wx" });
          renameSync(temporary, this.path);
          this.closeBehavior = value;
        } finally {
          rmSync(temporary, { force: true });
        }
      }
    } else if (kind === "open-at-login" && typeof value === "boolean") {
      if (!this.login) throw operationError("当前桌面发行版本不支持登录时启动。", 409);
      this.login.set(value);
    } else if (kind === "open-data-directory" && value === undefined) {
      if (await this.openDirectory()) throw operationError("无法打开应用数据目录。", 409);
    } else throw operationError("客户端设置无效。", 400);
    return this.read();
  }
}
