export type EngineProgram = "codex" | "claude";
export interface EngineProgramStatus {
  engine: EngineProgram;
  available: boolean;
  path?: string;
  version?: string;
  checkedAt?: string;
}
export interface EngineModelCheck {
  requestId: string;
  configurationId: string;
  revision: number;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "passed" | "failed" | "unknown";
  reason?: "auxiliary-isolation-refused";
}
export interface EngineDiagnostics {
  programs: EngineProgramStatus[];
  modelChecks: EngineModelCheck[];
}
export type EngineDiagnosticCommand =
  | { kind: "program"; engine: EngineProgram; path?: string }
  | { kind: "model"; configurationId: string; expectedRevision: number; requestId: string; confirmPaid: true };
export function validEngineDiagnosticCommand(value: unknown): value is EngineDiagnosticCommand {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const command = value as Record<string, unknown>;
  const fields = Object.keys(command).sort().join(",");
  if (command.kind === "program")
    return (
      ["codex", "claude"].includes(command.engine as string) &&
      (fields === "engine,kind" ||
        (fields === "engine,kind,path" &&
          typeof command.path === "string" &&
          command.path.startsWith("/") &&
          command.path.length <= 4096 &&
          !/[\0\r\n]/.test(command.path)))
    );
  const id = (raw: unknown) =>
    typeof raw === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(raw);
  return (
    command.kind === "model" &&
    fields === "configurationId,confirmPaid,expectedRevision,kind,requestId" &&
    command.confirmPaid === true &&
    id(command.configurationId) &&
    id(command.requestId) &&
    Number.isSafeInteger(command.expectedRevision) &&
    (command.expectedRevision as number) >= 1
  );
}
