import { buildTool, runBuild } from "./build-tools.mjs";

export async function auditMachO(file) {
  const architectures = runBuild(await buildTool("lipo"), ["-archs", file]).trim();
  if (architectures !== "arm64") throw Error("Expected a native arm64 Mach-O file");
  const libraries = runBuild(await buildTool("otool"), ["-L", file])
    .split("\n")
    .slice(1)
    .filter((line) => line.trim())
    .map((line) => line.trim().split(" (compatibility version")[0]);
  if (!libraries.length || libraries.some((library) => !/^\/(?:usr\/lib|System\/Library)\//.test(library)))
    throw Error("Mach-O file links a non-system library");
  return { architecture: architectures, libraries };
}

export async function adHocSign(file) {
  const codesign = await buildTool("codesign");
  runBuild(codesign, ["--force", "--sign", "-", file]);
  runBuild(codesign, ["--verify", "--strict", file]);
}
