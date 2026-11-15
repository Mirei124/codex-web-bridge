/** Carry only HTTP outcome classification, never raw native payloads, across IPC. */
export function operationStatus(error: unknown): number | undefined {
  const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined;
}
export function operationError(message: string, statusCode?: number): Error {
  const error = new Error(message);
  const status = operationStatus({ statusCode });
  return status ? Object.assign(error, { statusCode: status }) : error;
}
