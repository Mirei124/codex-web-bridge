import type { DesktopState, PrimarySourcePurpose, PrimarySourceListing } from "@cwb/desktop-contracts";
const purposes = [
  "server-package",
  "cwd",
  "skill",
  "codex-config",
  "claude-config",
  "codex-auth",
  "codex-mcp",
  "claude-mcp",
  "ssh-identity",
] as const;
const fail = (message = "执行设备来源参数无效。", statusCode = 400): never => {
  throw Object.assign(Error(message), { statusCode });
};
export function primarySourceInput(value: unknown, select: boolean) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some((k) => !(select ? ["purpose", "path"] : ["purpose", "path", "cursor"]).includes(k)) ||
    !purposes.includes(v.purpose as PrimarySourcePurpose)
  )
    fail();
  if (
    (select || v.path !== undefined) &&
    (typeof v.path !== "string" || !v.path.startsWith("/") || v.path.length > 4096 || /[\0\r\n]/.test(v.path))
  )
    fail();
  if (v.cursor !== undefined && (typeof v.cursor !== "string" || v.cursor.length > 8192)) fail();
  return v as { purpose: PrimarySourcePurpose; path?: string; cursor?: string };
}
/** Main-only authority, invalidated on any connection loss; never shared between purposes. */
export class PrimarySources {
  private generation = 0;
  constructor(
    private readonly state: () => DesktopState,
    private readonly request: (method: "GET" | "POST", path: string, body?: unknown) => Promise<unknown>,
    private readonly grants: Record<PrimarySourcePurpose, Set<string>>,
  ) {}
  invalidate() {
    this.generation++;
    for (const set of Object.values(this.grants)) set.clear();
  }
  capture() {
    return this.fence();
  }
  private fence() {
    const s = this.state(),
      generation = this.generation;
    if (s.status !== "ready" || !s.instanceId) fail("请先连接并核对主 Server。", 409);
    return () => {
      if (this.generation !== generation || this.state().status !== "ready" || this.state().instanceId !== s.instanceId)
        fail("来源选择所属连接已失效，请重新选择。", 409);
      return s.instanceId!;
    };
  }
  private route(purpose: PrimarySourcePurpose) {
    return purpose === "server-package"
      ? "/server-package-sources"
      : purpose === "cwd" || purpose === "skill"
        ? "/directories"
        : purpose === "ssh-identity"
          ? "/ssh-identity-sources"
          : "/engine-import-sources";
  }
  async list(value: unknown): Promise<PrimarySourceListing> {
    const input = primarySourceInput(value, false),
      check = this.fence(),
      query = new URLSearchParams();
    if (input.path !== undefined) query.set("path", input.path);
    if (input.cursor !== undefined) query.set("cursor", input.cursor);
    if (["codex-config", "claude-config", "codex-auth", "codex-mcp", "claude-mcp"].includes(input.purpose))
      query.set("kind", input.purpose);
    const data = await this.request("GET", `${this.route(input.purpose)}?${query}`);
    const instanceId = check();
    if (!data || typeof data !== "object") fail("Server 来源回执无效。", 502);
    const v = data as Record<string, unknown>;
    const path = (x: unknown): x is string =>
      typeof x === "string" && x.startsWith("/") && x.length <= 4096 && !/[\0\r\n]/.test(x);
    if (
      !path(v.path) ||
      (v.parent !== null && !path(v.parent)) ||
      !Array.isArray(v.entries) ||
      v.entries.length > 200 ||
      (input.purpose === "server-package" ||
      input.purpose === "cwd" ||
      input.purpose === "skill" ||
      input.purpose === "ssh-identity"
        ? v.instanceId !== instanceId
        : v.instanceId !== undefined && v.instanceId !== instanceId) ||
      (v.cursor !== undefined && (typeof v.cursor !== "string" || v.cursor.length > 8192))
    )
      fail("Server 来源回执无效。", 502);
    const directory = input.purpose === "server-package" || input.purpose === "cwd" || input.purpose === "skill";
    if (!directory && v.kind !== input.purpose) fail("Server 来源用途不匹配。", 502);
    const entries = (v.entries as unknown[]).map((entry) => {
      if (!entry || typeof entry !== "object") fail("Server 来源项目无效。", 502);
      const e = entry as Record<string, unknown>;
      if (
        typeof e.name !== "string" ||
        !e.name ||
        e.name.length > 4096 ||
        !path(e.path) ||
        (!directory && e.kind !== "file" && e.kind !== "directory")
      )
        fail("Server 来源项目无效。", 502);
      return {
        name: e.name as string,
        path: e.path as string,
        kind: directory ? ("directory" as const) : (e.kind as "directory" | "file"),
      };
    });
    return {
      instanceId,
      purpose: input.purpose,
      path: v.path as string,
      parent: v.parent as string | null,
      entries,
      ...(v.cursor ? { cursor: v.cursor as string } : {}),
    };
  }
  async select(value: unknown) {
    const input = primarySourceInput(value, true),
      check = this.fence();
    const engine = ["codex-config", "claude-config", "codex-auth", "codex-mcp", "claude-mcp"].includes(input.purpose);
    const data = await this.request("POST", `${this.route(input.purpose)}/select`, {
      path: input.path,
      ...(engine ? { kind: input.purpose } : {}),
    });
    const instanceId = check(),
      v = data as { path?: unknown; instanceId?: unknown; kind?: unknown };
    if (input.purpose !== "cwd" && input.purpose !== "skill" && v?.kind !== input.purpose)
      fail("Server 来源用途不匹配。", 502);
    if (
      !v ||
      typeof v.path !== "string" ||
      !v.path.startsWith("/") ||
      /[\0\r\n]/.test(v.path) ||
      v.path.length > 4096 ||
      (input.purpose === "server-package" ||
      input.purpose === "cwd" ||
      input.purpose === "skill" ||
      input.purpose === "ssh-identity"
        ? v.instanceId !== instanceId
        : v.instanceId !== undefined && v.instanceId !== instanceId)
    )
      fail("Server 来源回执无效。", 502);
    const grants = this.grants[input.purpose];
    if (grants.size >= 200) grants.delete(grants.values().next().value!);
    grants.add(v.path as string);
    return { instanceId, purpose: input.purpose, path: v.path as string };
  }
}
