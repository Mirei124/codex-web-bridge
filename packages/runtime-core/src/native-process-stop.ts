/** An EPERM race can be rechecked without sending another signal to a numeric process group. */
export async function confirmProcessGroupPermissionRace(
  error: unknown,
  childExited: () => boolean,
  groupAlive: () => boolean,
  timeoutMs: number,
): Promise<void> {
  if ((error as NodeJS.ErrnoException)?.code !== "EPERM") throw error;
  const deadline = Date.now() + Math.min(timeoutMs, 200);
  for (;;) {
    if (childExited()) {
      try {
        if (!groupAlive()) return;
        break;
      } catch (probeError) {
        if ((probeError as NodeJS.ErrnoException)?.code !== "EPERM") break;
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(remaining, 20)));
  }
  throw error;
}
