export class RuntimeServiceError extends Error {
  constructor(
    message: string,
    readonly statusCode = 409,
  ) {
    super(message);
  }
}

/** Typed proof comes only from the local stop branch, never from a remote error's wording. */
export class RuntimeShutdownError extends AggregateError {
  constructor(
    errors: unknown[],
    readonly remoteOnly: boolean,
  ) {
    super(errors, "Could not confirm shutdown of all owned executions");
  }
}
