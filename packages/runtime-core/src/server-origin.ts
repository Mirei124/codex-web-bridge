/** Canonical business API origin; wildcard listeners are never connection targets. */
export function canonicalServerOrigin(value: string): string {
  if (typeof value !== "string" || !/^https?:\/\/[^/\\?#\s]+$/.test(value))
    throw new Error("Server address must be an HTTP or HTTPS origin without a path");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid Server origin");
  }
  if (
    !(url.hostname.startsWith("[")
      ? /^\[[0-9a-f:]+\]$/i.test(url.hostname)
      : url.hostname
          .replace(/\.$/, "")
          .split(".")
          .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) ||
    url.username ||
    url.password ||
    !url.hostname ||
    ["0.0.0.0", "[::]"].includes(url.hostname) ||
    url.port === "0"
  )
    throw new Error("Invalid Server origin");
  return url.origin;
}
