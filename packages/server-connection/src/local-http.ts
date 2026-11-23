import { lstatSync } from "node:fs";
import { request } from "node:http";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { privatePath } from "./browser-local-private.js";

/** Other users must be unable to replace the socket or any ancestor. */
export function validateLocalSocketDirectory(directory: string): void {
  privatePath(directory, "directory");
  const uid = process.getuid?.();
  for (let current = dirname(directory); ; current = dirname(current)) {
    const info = lstatSync(current);
    if (!info.isDirectory() || (info.uid !== 0 && info.uid !== uid) || (info.mode & 0o022 && !(info.mode & 0o1000)))
      throw Error("Private Server socket needs a protected parent directory");
    if (current === dirname(current)) return;
  }
}

export function validateLocalSocket(socketPath: string): void {
  const directory = dirname(socketPath);
  validateLocalSocketDirectory(dirname(directory));
  privatePath(directory, "directory");
  privatePath(socketPath, "socket");
}

export function requestLocalServer(
  socketPath: string,
  origin: string,
  path: string,
  method: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  body?: string,
): Promise<Response> {
  validateLocalSocket(socketPath);
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        method,
        path,
        headers: { ...headers, Host: new URL(origin).host },
        signal,
        agent: false,
      },
      (response) => {
        const status = response.statusCode!;
        if ([301, 302, 303, 307, 308].includes(status)) {
          response.destroy();
          reject(Error("Private Server returned a redirect"));
          return;
        }
        try {
          const payload = [204, 205, 304].includes(status)
            ? null
            : (Readable.toWeb(response, {
                strategy: { size: (chunk: Buffer) => chunk.length },
              }) as unknown as ReadableStream<Uint8Array>);
          if (!payload) response.resume();
          const responseHeaders = new Headers();
          for (const [key, values] of Object.entries(response.headersDistinct))
            for (const value of values ?? []) responseHeaders.append(key, value);
          resolve(new Response(payload, { status, headers: responseHeaders }));
        } catch (error) {
          response.destroy();
          reject(error);
        }
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}
