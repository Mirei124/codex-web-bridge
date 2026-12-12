import { createHash } from "node:crypto";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const maxServerManifestBytes = 4_194_304;
export const maxPackageNoticesBytes = 64_000_000;

export function manifestNotices(bytes) {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  return { encoding: "utf-8", sha256: hash(bytes), text };
}

export function verifyManifestNotices(value, expectedSha256) {
  if (value?.encoding !== "utf-8" || typeof value.text !== "string") throw Error("Missing UTF-8 package notices");
  const bytes = Buffer.from(value.text, "utf8");
  if (
    !bytes.length ||
    bytes.length > maxPackageNoticesBytes ||
    bytes.toString("utf8") !== value.text ||
    hash(bytes) !== value.sha256 ||
    (expectedSha256 !== undefined && value.sha256 !== expectedSha256)
  ) {
    throw Error("Package notice declarations do not match the expected digest");
  }
  return bytes;
}
