export interface QuitOperations {
  confirm(): Promise<boolean>;
  stop(): Promise<void>;
  exit(): void;
  failed(error: unknown): Promise<void>;
  recover?(error: unknown): Promise<"exit" | "stay" | "unhandled">;
}
/** One in-flight explicit quit; rejection never changes close/minimize into successful exit. */
export class QuitController {
  private pending?: Promise<void>;
  constructor(private readonly operations: QuitOperations) {}
  request(): Promise<void> {
    return (this.pending ??= this.perform().finally(() => {
      this.pending = undefined;
    }));
  }
  private async perform(): Promise<void> {
    if (!(await this.operations.confirm())) return;
    try {
      await this.operations.stop();
    } catch (error) {
      try {
        const recovery = await this.operations.recover?.(error);
        if (recovery === "exit") {
          this.operations.exit();
          return;
        }
        if (recovery === "stay") return;
      } catch (recoveryError) {
        await this.operations.failed(recoveryError);
        return;
      }
      await this.operations.failed(error);
      return;
    }
    this.operations.exit();
  }
}
