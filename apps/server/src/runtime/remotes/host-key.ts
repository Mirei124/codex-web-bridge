import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFile, chmod, readFile, rename, rm, writeFile } from "node:fs/promises";

export class HostKeyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function verifyHostKey(
  host: Record<string, unknown>,
  accept: boolean,
  requireConfirmation = false,
  options: { knownHostsPath: string; reviewChanged?: boolean },
): Promise<{ fingerprint: string }> {
  const supplied =
    typeof host.hostKeySha256 === "string" && /^SHA256:[A-Za-z0-9+/]{43}=?$/.test(host.hostKeySha256)
      ? host.hostKeySha256
      : undefined;
  if (supplied && !requireConfirmation) return { fingerprint: supplied };

  const hostname = requiredString(host, "hostname");
  const port = typeof host.port === "number" ? host.port : 22;
  const output = await scan(hostname, port);
  const candidates = output
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 3);
  const selected = candidates.find((parts) => parts[1] === "ssh-ed25519") ?? candidates[0];
  if (!selected)
    throw new HostKeyError("SSH_HOST_KEY_SCAN_FAILED", `unable to read SSH host key for ${hostname}:${port}`, true);

  const keyName = port === 22 ? hostname : `[${hostname}]:${port}`;
  const entry = `${keyName} ${selected[1]} ${selected[2]}`;
  const fingerprint = `SHA256:${createHash("sha256").update(Buffer.from(selected[2]!, "base64")).digest("base64").replace(/=+$/, "")}`;
  if (supplied && supplied !== fingerprint) {
    throw new HostKeyError(
      "HOST_KEY_CHANGED",
      `SSH host key does not match the confirmed fingerprint for ${hostname}:${port}`,
      false,
      { fingerprint },
    );
  }

  const knownHostsPath = options.knownHostsPath;
  let existing = "";
  try {
    existing = await readFile(knownHostsPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const known = existing.split("\n").find((line) => line.startsWith(`${keyName} `));
  if (known && known !== entry && (!options.reviewChanged || !accept || supplied !== fingerprint))
    throw new HostKeyError("HOST_KEY_CHANGED", `SSH host key changed for ${hostname}:${port}`, false, { fingerprint });
  if (!accept && (requireConfirmation || !known)) {
    throw new HostKeyError("HOST_KEY_UNKNOWN", `SSH host key requires confirmation for ${hostname}:${port}`, false, {
      fingerprint,
    });
  }
  if (known && known !== entry) {
    const temporary = knownHostsPath + "." + randomUUID();
    try {
      await writeFile(
        temporary,
        existing
          .split("\n")
          .map((line) => (line === known ? entry : line))
          .join("\n"),
        { flag: "wx", mode: 0o600 },
      );
      await rename(temporary, knownHostsPath);
    } finally {
      await rm(temporary, { force: true });
    }
  } else if (!known) {
    await appendFile(knownHostsPath, `${entry}\n`, { mode: 0o600 });
    await chmod(knownHostsPath, 0o600);
  }
  return { fingerprint };
}

function requiredString(value: Record<string, unknown>, name: string): string {
  const field = value[name];
  if (typeof field !== "string" || !field)
    throw new HostKeyError("INVALID_ARGUMENT", `${name} must be a non-empty string`, false);
  return field;
}

function scan(hostname: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("ssh-keyscan", ["-T", "5", "-p", String(port), hostname], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 && stdout.trim()
        ? resolve(stdout)
        : reject(
            new HostKeyError("SSH_HOST_KEY_SCAN_FAILED", `unable to read SSH host key for ${hostname}:${port}`, true),
          ),
    );
  });
}

/** Shared by both legacy and app-owned SSH consumers. */
export function opensshSha256ToHex(value: string): string {
  if (!value.startsWith("SHA256:")) throw new Error("host key fingerprint must use OpenSSH SHA256:base64 format");
  const encoded = value.slice(7);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("invalid OpenSSH host key fingerprint");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== 32) throw new Error("invalid SHA256 host key fingerprint length");
  return bytes.toString("hex");
}
