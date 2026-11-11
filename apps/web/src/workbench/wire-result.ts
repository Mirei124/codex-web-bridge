import type { DesktopResult } from "@cwb/desktop-contracts";
/** Reconstruct failures in the renderer world, after copying only safe data across contextBridge. */
export async function unwrap<T>(promise: Promise<DesktopResult<T>>): Promise<T> {
  const result = await promise;
  if (result.ok) return result.value;
  const error = new Error(result.message);
  const status = result.statusCode;
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599)
    Object.assign(error, { statusCode: status });
  throw error;
}
