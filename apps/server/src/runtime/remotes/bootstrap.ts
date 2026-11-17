import type { CommandStream, SshConnection } from "@cwb/remote-runtime";
import type { RemoteBootstrapResult } from "@cwb/runtime-core";
import { RemoteError } from "./types.js";
/** Fixed shell only: discover names without running candidate programs or reading startup/config files. */
export const bootstrapScript = `
set -f
prior_path=$PATH
[ "\${#prior_path}" -le 16384 ] || exit 1
PATH=
old_ifs=$IFS
IFS=:
count=0
for entry in $prior_path; do
  count=$((count + 1))
  [ "$count" -le 32 ] || break
  case "$entry" in /*) if [ "\${#entry}" -le 4096 ]; then if [ -z "$PATH" ]; then PATH="$entry"; else PATH="$PATH:$entry"; fi; fi;; esac
done
IFS=$old_ifs
if [ -n "$PATH" ]; then PATH="$PATH:"; fi
PATH="$PATH$HOME/.local/bin:$HOME/.local/share/pnpm:$HOME/.npm-global/bin:$HOME/.cargo/bin:$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin"
uname_program=/usr/bin/uname
[ -x "$uname_program" ] || uname_program=/bin/uname
export PATH
find_program() {
  found=$(command -v "$1" 2>/dev/null) || found=
  case "$found" in /*) if [ -f "$found" ] && [ -x "$found" ]; then printf '%s' "$found"; fi;; esac
}
printf 'CWB_PROBE_V1\\000%s\\000%s\\000%s\\000%s\\000%s\\000%s\\000%s\\000DONE\\000' "$("$uname_program" -s)" "$("$uname_program" -m)" "$HOME" "$(find_program node)" "$(find_program codex)" "$(find_program claude)" "$(find_program cwb-server)"
`;
export async function bootstrapProbe(ssh: SshConnection): Promise<RemoteBootstrapResult> {
  let stream: CommandStream | undefined,
    settled = false;
  const raw = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        stream?.close();
        ssh.destroyTransport();
        reject(error);
      } else resolve(Buffer.concat(chunks));
    };
    const timer = setTimeout(() => finish(new RemoteError("SSH 探测超时，请重新核对后再试。", 504)), 15_000);
    void ssh
      .connect()
      .then(() => ssh.stream("/bin/sh", ["-c", bootstrapScript]))
      .then(
        (value) => {
          stream = value;
          if (settled) {
            stream.close();
            return;
          }
          stream.on("data", (chunk: Buffer) => {
            size += chunk.byteLength;
            if (size > 32768) finish(new RemoteError("SSH 探测输出超限。", 502));
            else chunks.push(chunk);
          });
          stream.on("stderr", (chunk: Buffer) => {
            size += chunk.byteLength;
            if (size > 32768) finish(new RemoteError("SSH 探测输出超限。", 502));
          });
          stream.once("close", () => finish());
          stream.once("error", () => finish(new RemoteError("SSH 探测连接中断。", 502)));
        },
        () => finish(new RemoteError("SSH 认证或探测失败，请检查连接与本次凭据。", 502)),
      );
  });
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw new RemoteError("SSH 探测响应编码无效。", 502);
  }
  const fields = text.split("\0");
  if (
    fields.length !== 10 ||
    fields[0] !== "CWB_PROBE_V1" ||
    fields[8] !== "DONE" ||
    fields[9] !== "" ||
    fields.some((value) => value.length > 4096 || /[\r\n]/.test(value))
  )
    throw new RemoteError("SSH 探测响应格式无效。", 502);
  const [, platform, architecture, home, node, codex, claude, server] = fields as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const path = (value: string) => value.startsWith("/") && !/[\0\r\n]/.test(value);
  if (
    !/^[A-Za-z0-9_-]{1,64}$/.test(platform) ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(architecture) ||
    !path(home) ||
    [node, codex, claude, server].some((value) => value !== "" && !path(value))
  )
    throw new RemoteError("SSH 探测返回非绝对路径或无效平台。", 502);
  return {
    platform,
    architecture,
    home,
    supported: platform === "Linux" && architecture === "x86_64",
    programs: {
      ...(node ? { node } : {}),
      ...(codex ? { codex } : {}),
      ...(claude ? { claude } : {}),
      ...(server ? { server } : {}),
    },
  };
}
