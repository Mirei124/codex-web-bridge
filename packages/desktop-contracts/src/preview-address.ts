export interface PreviewAddressInput {
  address: string;
  primaryInstanceId?: string;
}

export function previewAddressKind(address: string): "client" | "loopback" | "listener" | undefined {
  if (address.length > 8192 || /[\s\u0000-\u001f\u007f\\]/u.test(address) || !/^https?:\/\//i.test(address)) return;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return;
  }
  // Browser credential URLs can hide the real host and are not useful as previews.
  if (url.username || url.password) return;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (["0.0.0.0", "[::]", "[::ffff:0:0]", "*"].includes(host)) return "listener";
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    (host.startsWith("127.") && /^127\.\d+\.\d+\.\d+$/.test(host)) ||
    host === "[::1]" ||
    /^\[::(?:ffff:)?7f[0-9a-f]{2}:[0-9a-f]+\]$/.test(host)
  )
    return "loopback";
  return "client";
}
