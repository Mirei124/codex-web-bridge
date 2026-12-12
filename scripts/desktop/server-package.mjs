import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedCopy } from "../sea/build-tools.mjs";
import { maxPackageNoticesBytes, maxServerManifestBytes, verifyManifestNotices } from "../sea/package-notices.mjs";

export async function copyServerPackageNotices(directory, work, target, reviewed) {
  const manifest = join(work, "server-manifest.json");
  const notices = join(work, "server-notices.txt");
  await checkedCopy(join(directory, "manifest.json"), manifest, {
    expectedSha256: reviewed.manifestSha256,
    maximum: maxServerManifestBytes,
  });
  const metadata = JSON.parse(await readFile(manifest, "utf8"));
  if (metadata.product !== "cwb-server" || metadata.target !== target || metadata.binarySha256 !== reviewed.sha256) {
    throw Error("Server package identity does not match the reviewed release");
  }
  if (metadata.formatVersion === 1) {
    await checkedCopy(join(directory, "THIRD_PARTY_NOTICES.txt"), notices, {
      expectedSha256: reviewed.noticesSha256,
      maximum: maxPackageNoticesBytes,
    });
  } else if (metadata.formatVersion === 2) {
    await writeFile(notices, verifyManifestNotices(metadata.thirdPartyNotices, reviewed.noticesSha256), {
      flag: "wx",
      mode: 0o600,
    });
  } else {
    throw Error("Unsupported Server package manifest version");
  }
  return { manifest, notices };
}
