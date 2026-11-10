export interface QuitOperations {
  confirm(): Promise<boolean>;
  stop(): Promise<void>;
  exit(): void;
  failed(error: unknown): Promise<void>;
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
      await this.operations.failed(error);
      return;
    }
    this.operations.exit();
  }
}
